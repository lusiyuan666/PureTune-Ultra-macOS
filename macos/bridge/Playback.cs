using CloudLitePlayer.Models;
using CloudLitePlayer.Services;
using System.Text.Json;

internal sealed partial class Core
{
    readonly NeteaseApiClient net = MacNetwork.Client();
    readonly QQMusicApiClient qq = new();
    readonly AudioPlayerService player = new() { PauseFadeMs = 160 };
    readonly LocalMusicLibraryService library = new();
    readonly NcmAudioService ncm = new();
    readonly LocalLyricsMatcher matcher;
    readonly Dictionary<string, TrackItem> tracks = new();
    readonly Dictionary<string, string> qualities = new();
    readonly AudioQuality[] preference = [AudioQuality.ExHigh, AudioQuality.ExHigh];
    readonly List<TrackItem> recent = [];
    void Record(TrackItem track) {
        recent.RemoveAll(s => Key(s)==Key(track));
        recent.Insert(0, track);
        if(recent.Count>100) recent.RemoveRange(100,recent.Count-100);
    }
    readonly HashSet<string> hearts = [];
    readonly float[] fft = new float[128];
    readonly string path = Path.Combine(AppPaths.DataDirectory, "queue.json");
    CancellationTokenSource loading = new();
    double resume;
    readonly int[] qualityVersion = new int[2];
    bool resolving, spectrum;
    long lastUpdate;
    record Snapshot(List<TrackItem> Queue, string? Current, double Position, double Volume,
        PlayMode Mode, bool Exclusive, AudioQuality[] Quality, string[] LocalHearts, List<TrackItem>? Recent = null);
    static string Key(TrackItem t) => $"{(int)t.Source}-{t.Id}";
    static string? CurrentKey(TrackItem? t) => t == null ? null : Key(t);

    object Song(TrackItem t)
    {
        var key = Key(t);
        tracks[key] = t;
        return new { key, t.Source, t.Name, t.Artists, t.ArtistList, t.Album, t.DurationMs, t.Fee,
            cover = t.IsLocal ? "pure-art://cover/" + key : t.CoverUrl,
            liked = hearts.Contains(key), format = t.IsLocal ? Path.GetExtension(t.LocalFilePath).TrimStart('.').ToUpperInvariant() : "" };
    }
    object[] Songs(IEnumerable<TrackItem> input) => input.DistinctBy(Key).Select(Song).ToArray();
    TrackItem SongFor(string key) => tracks[key];
    double Position => resume > 0 && !player.IsCurrentTrackLoaded ? resume : player.ReadProgressPosition().TotalSeconds;
    void Save()
    {
        try
        {
            var state = new Snapshot(player.Queue.ToList(), CurrentKey(player.CurrentTrack), Position,
                player.Volume, player.Mode, player.ExclusiveRequested, preference, hearts.Where(k => k.StartsWith("2-")).ToArray(),recent);
            File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(state, Json));
            File.Move(path + ".tmp", path, true);
        }
        catch (Exception e) { DiagnosticLogger.Warn("Save", e.GetType().Name); }
    }
    void Changed() => Event("state", State());
    void QueueChanged() { Event("queue", Songs(player.Queue)); Changed(); Save(); }
    object State()
    {
        var t = player.CurrentTrack;
        return new { track = t == null ? null : Song(t), playing = player.IsPlaying, resolving,
            volume = player.Volume, mode = (int)player.Mode, preferences = preference, position = Position,
            duration = player.IsCurrentTrackLoaded ? player.Duration.TotalSeconds : (t?.DurationMs ?? 0) / 1000d,
            exclusive = player.ExclusiveRequested, active = player.ExclusiveActive, output = player.OutputDescription,
            quality = t == null ? "" : qualities.GetValueOrDefault(Key(t), "") };
    }
    public Core()
    {
        matcher = new(qq, net, Path.Combine(AppPaths.DataDirectory, "Lyrics"));
        try
        {
            if (File.Exists(path) && JsonSerializer.Deserialize<Snapshot>(File.ReadAllText(path), Json) is { } saved)
            {
                if (saved.Quality is [var a, var b]) { preference[0] = a; preference[1] = b; }
                hearts.UnionWith(saved.LocalHearts);
                if(saved.Recent != null) recent.AddRange(saved.Recent.Take(100));
                player.Volume = saved.Volume;
                player.Mode = saved.Mode;
                player.RestoreOutputPreference(saved.Exclusive);
                if (saved.Queue.FirstOrDefault(t => Key(t) == saved.Current) is { } current)
                {
                    player.SetQueueAndSelect(saved.Queue, current);
                    resume = saved.Position;
                    Songs(saved.Queue);
                }
            }
        }
        catch { DiagnosticLogger.Warn("Restore", "Queue unavailable"); }
        player.QueueChanged += QueueChanged;
        player.TrackChanged += _ => Changed();
        player.PlayStateChanged += playing =>
        {
            Changed();
            if (!playing && player.ExclusiveRequested) _ = RefreshAfterFade();
        };
        player.RequestPlayTrack += t => _ = Play(t);
        player.RequestNextPrefetch += t => _ = Prefetch(t);
        player.GaplessTrackAdvanced += t => { Record(t); Changed(); Save(); };
        player.OutputFallback += text => { Notice(text); Changed(); };
        player.PlaybackError += Notice;
        player.StreamReconnectRequested += (t, pos) => { net.InvalidateSongUrl(t.Id); _ = Play(t, pos.TotalSeconds); };
        player.PositionUpdated += (pos, dur) =>
        {
            long now = Environment.TickCount64;
            if (now - lastUpdate < 85) return;
            lastUpdate = now;
            bool measured = spectrum && player.TryGetSpectrum(fft);
            double peak = measured ? Math.Min(1,fft[1]*4) : 0;
            Event("time", new { position = pos.TotalSeconds, duration = dur.TotalSeconds, peak,
                bands = measured ? fft[2..26] : null });
        };
    }
    async Task RefreshAfterFade()
    {
        await Task.Delay(player.PauseFadeMs + 160);
        if (!player.IsPlaying) Changed();
    }
    async Task<(string Url, bool File, string Label)> Resolve(TrackItem t, CancellationToken ct, bool match = true)
    {
        if (t.IsLocal)
        {
            if (!File.Exists(t.LocalFilePath)) throw new UserError("找不到原文件，请检查磁盘或重新导入");
            string ext = Path.GetExtension(t.LocalFilePath).TrimStart('.').ToUpperInvariant();
            string file = ext == "NCM" ? await ncm.GetPlayableFileAsync(t.LocalFilePath, ct) : t.LocalFilePath;
            return (file, true, ext);
        }
        var quality = preference[(int)t.Source];
        if (t.Source == MusicSource.QQ)
        {
            var (url, actual, error) = await qq.GetSongUrlAsync(t.ExternalId, quality, t.MediaMid, ct);
            if (!string.IsNullOrEmpty(url) && PlaybackPreparation.IsQqCdnUrl(url))
                return (url, false, actual?.ToBadgeText(t.Source) ?? "QQ 音乐");
            if (match && !string.IsNullOrWhiteSpace(t.Name))
            {
                // Only an independently playable, same-recording result is eligible.
                var candidates = await net.SearchSongsAsync($"{t.Name} {t.PrimaryArtistName}".Trim(), 8, ct);
                foreach (var alternative in candidates.Select(song => (song, score: LocalLyricsMatcher.Score(t, song)))
                    .Where(pair => pair.score >= 0).OrderByDescending(pair => pair.score).Take(3))
                {
                    var found = await net.GetSongUrlAsync(alternative.song.Id, preference[0], ct);
                    if (!string.IsNullOrWhiteSpace(found.Url))
                        return (found.Url, false, "网易云 · " + (AudioQualityExtensions.FromApiLevel(found.Level)?.ToBadgeText() ?? "匹配版本"));
                }
            }
            throw new UserError(error ?? "未能获取播放地址，请检查 QQ 音乐登录状态和播放权限");
        }
        var (address, level, _) = await net.GetSongUrlAsync(t.Id, quality, ct);
        if (string.IsNullOrEmpty(address)) throw new UserError("暂无可用音源，请检查网易云登录状态和播放权限");
        return (address, false, AudioQualityExtensions.FromApiLevel(level)?.ToBadgeText() ?? "网易云音乐");
    }
    int revision;
    async Task Prefetch(TrackItem t)
    {
        int requested = revision;
        try
        {
            var next = await Resolve(t, loading.Token);
            if (requested != revision || CurrentKey(player.PeekNextTrack()) != Key(t)) return;
            qualities[Key(t)] = next.Label;
            player.PreloadNextUrl(t, next.Url, next.File, () => requested == Volatile.Read(ref revision));
        }
        catch { /* a normal playback request will retry */ }
    }
    void Cancel()
    {
        ++revision;
        loading.Cancel();
        loading.Dispose();
        loading = new();
        resolving = false;
    }
    async Task<bool> Play(TrackItem t, double start = 0, bool switching = false)
    {
        Cancel();
        var ct = loading.Token;
        if (!switching) player.StopImmediatelyForSwitch();
        resolving = true;
        resume = start;
        Changed();
        try
        {
            var next = await Resolve(t, ct);
            ct.ThrowIfCancellationRequested();
            var pos = TimeSpan.FromSeconds(switching ? Position : start);
            async Task<bool> Attach(string url, bool file) => switching
                ? await player.SwitchQualityKeepingPositionAsync(t, url, pos, player.PlayWhenReady, file, cancellationToken: ct)
                : await player.PlayUrlAsync(t, url, file, cancellationToken: ct, startPosition: pos > TimeSpan.Zero ? pos : null);
            resume = 0;
            bool ok = await Attach(next.Url, next.File);
            ct.ThrowIfCancellationRequested();
            if (!ok && !next.File)
            {
                string? file = PlaybackPreparation.IsQqCdnUrl(next.Url)
                    ? await qq.DownloadAudioToTempFileAsync(next.Url, t.Id, ct)
                    : await net.DownloadAudioToTempFileAsync(next.Url, t.Id, ct);
                ct.ThrowIfCancellationRequested();
                if (file != null) ok = await Attach(file, true);
            }
            ct.ThrowIfCancellationRequested();
            if (ok)
            {
                if (!switching) Record(t);
                qualities[Key(t)] = next.Label;
                if (next.Label.StartsWith("网易云 ·")) Notice("当前为网易云音乐匹配版本");
            }
            else Notice("音频无法播放，请检查文件格式、权限和输出设备");
            return ok;
        }
        catch (Exception e) { if (!ct.IsCancellationRequested) Notice(Message(e)); return false; }
        finally { if (!ct.IsCancellationRequested) { resolving = false; Changed(); Save(); } }
    }
    async Task<object?> Playback(string op, Options a)
    {
        var current = player.CurrentTrack;
        switch (op)
        {
            case "state": return new { state = State(), queue = Songs(player.Queue), hearts };
            case "recent": return Songs(recent);
            case "fade": player.PauseFadeMs=Math.Clamp((int)a.Value,0,1000); return true;
            case "chorus":
                var entry=SongFor(a.Key);
                if (entry.Source != MusicSource.Netease || entry.Id<=0) return null;
                var chorus=await net.GetSongChorusAsync(entry.Id);
                return chorus is { } part ? new {start=part.StartMs/1000d,end=part.EndMs/1000d} : null;
            case "select":
                var t = SongFor(a.Key);
                if (a.Keys.Length > 0)
                {
                    if (!a.Keys.Contains(a.Key)) return false;
                    var replacement = a.Keys.Distinct().Select(SongFor).ToArray();
                    resume = 0;
                    if(a.Flag) player.Mode = PlayMode.Shuffle;
                    player.SetQueueAndSelect(replacement, t);
                }
                else if (!player.SelectQueuedTrack(t)) return false;
                return await Play(t);
            case "toggle":
                if (resolving) { Cancel(); player.StopImmediatelyForSwitch(); break; }
                if (current == null) return false;
                if (!player.IsCurrentTrackLoaded) return await Play(current, resume);
                player.TogglePlayPause();
                break;
            case "previous": case "next":
                var next = op == "previous" ? player.GetPreviousTrack() : player.GetNextTrack(true);
                return next != null && await Play(next);
            case "seek":
                if (current == null) return false;
                if (player.IsCurrentTrackLoaded) player.Seek(TimeSpan.FromSeconds(Math.Max(0, a.Value)));
                else resume = Math.Max(0, a.Value);
                break;
            case "volume": player.Volume = a.Value; break;
            case "mode": player.Mode = (PlayMode)(((int)player.Mode + 1) % 3); break;
            case "exclusive":
                if (!player.SetExclusive(a.Flag, out var error)) { Changed(); throw new UserError(error); }
                Save();
                break;
            case "spectrum": spectrum = a.Flag; return true;
            case "quality":
                if (a.Source is < 0 or > 1 || a.Value is < 0 or > 6) return false;
                var order = ++qualityVersion[a.Source];
                var old = preference[a.Source];
                preference[a.Source] = (AudioQuality)a.Value;
                player.InvalidatePreload();
                if (current != null && (int)current.Source == a.Source && (player.IsCurrentTrackLoaded || resolving))
                {
                    if (!await Play(current, switching: player.IsCurrentTrackLoaded) && order == qualityVersion[a.Source])
                        preference[a.Source] = old;
                }
                break;
            case "append": return player.InsertMany(a.Keys.Select(SongFor), a.Key == "" ? null : player.Queue.First(t => Key(t) == a.Key));
            case "soon":
                if (!player.InsertNext(SongFor(a.Key))) return await Play(SongFor(a.Key));
                break;
            case "move": return player.MoveQueuedTrack(player.Queue.First(t => Key(t) == a.Key), (int)a.Value);
            case "remove":
                bool wasPlaying = player.IsPlaying || resolving;
                if (current != null && a.Keys.Contains(Key(current))) { Cancel(); resume = 0; }
                player.RemoveQueuedTracks(player.Queue.Where(t => a.Keys.Contains(Key(t))).ToArray());
                if (wasPlaying && current != player.CurrentTrack && player.CurrentTrack != null) return await Play(player.CurrentTrack);
                break;
            case "clear": Cancel(); resume = 0; player.ClearQueue(); break;
            default: throw new UserError("未知操作");
        }
        Changed();
        return true;
    }
    public void Dispose()
    {
        Save();
        Cancel();
        player.Dispose();
        ncm.Dispose();
        net.Dispose();
        qq.Dispose();
    }
}
