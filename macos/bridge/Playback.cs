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
    sealed record ListenCount(int Count,long Timestamp,string Label);
    readonly Dictionary<string,ListenCount> plays=new();
    readonly List<TrackItem> recent = [];
    void Record(TrackItem track) {
        static bool Same(TrackItem left, TrackItem right) => left.Source == right.Source && left.Source switch {
            MusicSource.QQ when left.ExternalId.Length>0 => left.ExternalId == right.ExternalId,
            MusicSource.Local => left.LocalFilePath == right.LocalFilePath && left.CueFrame==right.CueFrame,
            _ => left.Id == right.Id
        };
        var id=Key(track);
        if(!plays.ContainsKey(id) && plays.Count>=10000)plays.Remove(plays.MinBy(x=>x.Value.Timestamp).Key);
        plays[id]=new(Math.Min(100000000,plays.GetValueOrDefault(id)?.Count??0)+1,
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),qualities.GetValueOrDefault(id,""));
        if(recent.Count>0 && Same(recent[0],track)) return;
        recent.RemoveAll(s => Same(s,track));
        recent.Insert(0, track);
        if(recent.Count>100) recent.RemoveRange(100,recent.Count-100);
        Event("recentChanged", null);
    }
    readonly HashSet<string> hearts = [];
    readonly float[] fft = new float[128];
    readonly string path = Path.Combine(AppPaths.DataDirectory, "queue.json");
    CancellationTokenSource loading = new();
    double resume;
    readonly int[] qualityVersion = new int[2];
    bool resolving, spectrum;
    long lastUpdate;
    int progressInterval = 25;
    readonly HashSet<string> matchingOutputs = new();
    readonly Dictionary<string,double> volumes = new();
    bool rememberVolume, switchingOutput;
    // The updater and the replacement process share a random, single-use
    // receipt. No playback state or account data is passed on the command line.
    internal Guid? UpgradeExit { get; set; }
    record Receipt(Guid Nonce, int Route, DateTimeOffset At);
    Receipt? pendingUpgrade;
    record Snapshot(List<TrackItem> Queue, string? Current, double Position, double Volume,
        PlayMode Mode, bool Exclusive, AudioQuality[] Quality, string[] LocalHearts, List<TrackItem>? Recent = null, string? Device = null,
        string[]? MatchingOutputs = null, bool RememberVolume = false, Dictionary<string,double>? Volumes = null, Dictionary<string,BassOutput.Tone>? Profiles = null, int Crossfade = 0, Dictionary<string,ListenCount>? Plays=null, Receipt? Upgrade=null);
    static string Key(TrackItem t) => $"{(int)t.Source}-{t.Id}";
    static string? CurrentKey(TrackItem? t) => t == null ? null : Key(t);

    object Song(TrackItem t)
    {
        var key = Key(t);
        tracks[key] = t;
        plays.TryGetValue(key,out var info);
        return new { key, plays=info?.Count??0,lastPlayed=info?.Timestamp??0,quality=info?.Label,
            cue=t.CueFrame>=0, t.Source, t.IsImported, t.Name, t.Artists, t.ArtistList, t.Album, t.DurationMs, t.Fee,
            cover = t.IsLocal ? "pure-art://cover/" + key : t.CoverUrl,
            liked = hearts.Contains(key), format = t.IsLocal ? Path.GetExtension(t.LocalFilePath).TrimStart('.').ToUpperInvariant() : "" };
    }
    object[] Songs(IEnumerable<TrackItem> input) => input.DistinctBy(Key).Select(Song).ToArray();
    TrackItem SongFor(string key) => tracks[key];
    double Position => resume > 0 && !player.IsCurrentTrackLoaded ? resume : player.ReadProgressPosition().TotalSeconds;
    void Save(Receipt? upgrade = null)
    {
        try
        {
            if (rememberVolume && !switchingOutput) volumes[player.OutputDeviceId]=player.Volume;
            var state = new Snapshot(player.Queue.ToList(), CurrentKey(player.CurrentTrack), Position,
                player.Volume, player.Mode, player.ExclusiveRequested, preference, hearts.Where(k => k.StartsWith("2-")).ToArray(),recent,player.OutputDeviceId,matchingOutputs.ToArray(),rememberVolume,volumes,player.Profiles,player.CrossfadeSeconds,plays,upgrade);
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
        if(loopKey!=null && loopKey!=CurrentKey(t))CancelLoop();
        if((t==null && stopWhen is "song" or "queue") || (stopWhen=="queue" && player.Mode!=PlayMode.Sequential))CancelStop();
        return new { tools=ToolsState(), track = t == null ? null : Song(t), playing = player.IsPlaying, resolving,
            route = player.IsPlaying && !player.ExclusiveRequested && player.OutputDeviceId.Length == 0 ? BassOutput.Resolve("") : 0,
            volume = player.Volume, mode = (int)player.Mode, preferences = preference, position = Position,
            duration = player.IsCurrentTrackLoaded ? player.Duration.TotalSeconds : (t?.DurationMs ?? 0) / 1000d,
            rememberVolume, matchRate=matchingOutputs.Contains(player.OutputDeviceId),
            exclusive = player.ExclusiveRequested, active = player.ExclusiveActive, device = player.OutputDeviceId, output = player.OutputDescription,
            quality = t == null ? "" : qualities.GetValueOrDefault(Key(t), "") };
    }
    public Core()
    {
        matcher = new(qq, net, Path.Combine(AppPaths.DataDirectory, "Lyrics")) { OriginalQQ = SharedLyrics };
        try
        {
            if (File.Exists(path) && JsonSerializer.Deserialize<Snapshot>(File.ReadAllText(path), Json) is { } saved)
            {
                if (saved.Quality is [var a, var b]) { preference[0] = a; preference[1] = b; }
                hearts.UnionWith(saved.LocalHearts);
                if(saved.Recent != null) recent.AddRange(saved.Recent.Take(100));
                player.Volume = saved.Volume;
                player.Mode = saved.Mode;
                player.RestoreOutputPreference(saved.Exclusive,saved.Device);
                if(saved.Plays!=null)foreach(var pair in saved.Plays.Take(10000))if(pair.Value!=null)plays[pair.Key]=pair.Value;
                if(saved.Profiles!=null)
                    foreach(var (id,tone) in saved.Profiles)
                        if(tone?.Gains is {Length:10} && tone.Gains.All(n=>n is >= -12 and <=12))player.Profiles[id]=tone;
                player.CrossfadeSeconds=Math.Clamp(saved.Crossfade,0,12);
                rememberVolume=saved.RememberVolume;
                if(saved.Volumes!=null)foreach(var pair in saved.Volumes.Where(v=>v.Value is >=0 and <=1))volumes[pair.Key]=pair.Value;
                if(saved.MatchingOutputs!=null)matchingOutputs.UnionWith(saved.MatchingOutputs.Where(id=>id?.Length==64));
                player.MatchRate=matchingOutputs.Contains(player.OutputDeviceId);
                if (saved.Queue.FirstOrDefault(t => Key(t) == saved.Current) is { } current)
                {
                    player.SetQueueAndSelect(saved.Queue, current);
                    resume = RestoreProgress(saved);
                    Songs(saved.Queue);
                    if (saved.Upgrade != null)
                    {
                        pendingUpgrade = saved.Upgrade;
                        Save(); // consume on first startup, including rollback or ordinary launch
                    }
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
        player.PreventFade=()=>pointA!=null || switchingOutput;
        player.StopBoundary=AtStopBoundary;
        player.StopAtEnd=StopAtEnd;
        player.ListeningTick += TickTools;
        player.ListeningTick += ObserveListening;
        player.ListeningInterrupted += _listening.Interrupt;
        player.TrackFinished += OnTrackFinished;
        player.GaplessTrackAdvanced += t => {
            StartListening(t, preloaded is { } ready && ready.Key == Key(t) && ready.Version == revision ? ready.Target : null);
            preloaded = null;
            Record(t); Changed(); Save(); };
        player.OutputFallback += text => {
            player.MatchRate=matchingOutputs.Contains(player.OutputDeviceId);
            Notice(text); Changed(); Save();
        };
        player.PlaybackError += Notice;
        player.StreamReconnectRequested += (t, pos) => { net.InvalidateSongUrl(t.Id); _ = Play(t, pos.TotalSeconds); };
        player.PositionUpdated += (pos, dur) =>
        {
            long now = Environment.TickCount64;
            // Throttle UI messages only. Playback, listening history and gapless
            // prefetch continue to run on the original player clock.
            if (background && now - lastCheckpoint >= 30000 && !resolving && !player.IsFadingOut)
            {
                lastCheckpoint = now;
                Checkpoint(pos.TotalSeconds);
            }
            if (progressInterval < 0)
            {
                if (now - lastUpdate >= 5000)
                {
                    lastUpdate = now;
                    Event("checkpoint", new { position = pos.TotalSeconds });
                }
                return;
            }
            if (now - lastUpdate < progressInterval) return;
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
    async Task<(string Url, bool File, string Label, ListenTarget? Listener)> Resolve(TrackItem t, CancellationToken ct, bool match = true)
    {
        if (t.IsLocal)
        {
            if (!File.Exists(t.LocalFilePath)) throw new UserError("找不到原文件，请检查磁盘或重新导入");
            string ext = Path.GetExtension(t.LocalFilePath).TrimStart('.').ToUpperInvariant();
            string file = ext == "NCM" ? await ncm.GetPlayableFileAsync(t.LocalFilePath, ct) : t.LocalFilePath;
            return (file, true, ext, null);
        }
        return await ResolveOnline(t, ct, match);
    }
    int revision;
    async Task Prefetch(TrackItem t)
    {
        int requested = revision;
        try
        {
            var next = await Resolve(t, loading.Token);
            if (AtStopBoundary() || requested != revision || CurrentKey(player.PeekNextTrack()) != Key(t)) return;
            qualities[Key(t)] = next.Label;
            preloaded = (Key(t), next.Listener, requested);
            // The file worker has an eight-second deadline. Preserve time
            // for direct streaming and the configured crossfade after a seek.
            var prepare = background && saver && !next.File && !t.IsLocal &&
                player.Duration.TotalSeconds - Position - player.CrossfadeSeconds > 10
                ? BackgroundAudioBuffer.Prepare(next.Url, net) : null;
            player.PreloadNextUrl(t, next.Url, next.File, () => requested == Volatile.Read(ref revision), prepare);
        }
        catch { /* a normal playback request will retry */ }
    }
    void Cancel()
    {
        ++revision;
        preloaded = null;
        _listening.Interrupt();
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
                StartListening(t, next.Listener);
                qualities[Key(t)] = next.Label;
                if (!switching) Record(t);
                if (next.Label.Contains(" · 补全")) Notice("智能音源补全 · " + next.Label.Split(" · ")[0] + "播放");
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
            case "state": return new { state = State(), queue = Songs(player.Queue), hearts, outputRoute = BassOutput.Resolve("") };
            case "smartLibrary":
                var indexed=await library.LoadTaggedAsync(default);
                return Songs(recent.Concat(indexed).Concat(player.Queue));
            case "recent": recentRequest?.Cancel(); return Songs(recent);
            case "cancelRecent": recentRequest?.Cancel(); return true;
            case "skinCodec": return SkinCodec(a.Text);
            case "cloudRecent": return await CloudRecent(a.Source);
            case "reporting":
                if (a.Source is not (0 or 1)) return false;
                if (!a.Flag) CancelListening((MusicSource)a.Source);
                return reports[a.Source] = a.Flag;
            case "fade": player.PauseFadeMs=Math.Clamp((int)a.Value,0,1000); return true;
            case "smartSource":
                if (smartSource != a.Flag) { smartSource = a.Flag; InvalidateSources(); }
                return smartSource;
            case "chorus": return await Chorus(a.Key);
            case "select":
                var t = SongFor(a.Key);
                if (a.Keys.Length > 0)
                {
                    if (!a.Keys.Contains(a.Key)) return false;
                    var replacement = a.Keys.Distinct().Select(SongFor).ToArray();
                    resume = 0;
                    if(a.Flag) player.Mode = PlayMode.Shuffle;
                    originPlaylist.Clear();
                    if (lists.TryGetValue(a.From, out var owner) && owner.Id > 0)
                        foreach (var item in replacement.Where(x => x.Source == owner.Source))
                            originPlaylist[Key(item)] = owner.Id;
                    player.SetQueueAndSelect(replacement, t);
                }
                else if (!player.SelectQueuedTrack(t)) return false;
                return await Play(t);
            case "resumeUpgrade":
                var receipt = pendingUpgrade;
                pendingUpgrade = null;
                if (receipt == null || !Guid.TryParseExact(a.Text,"D",out var nonce) || receipt.Nonce != nonce ||
                    (DateTimeOffset.UtcNow - receipt.At).TotalSeconds is < 0 or > 180 ||
                    current == null || Key(current) != a.Key || player.IsCurrentTrackLoaded || resolving ||
                    receipt.Route <= 0 || BassOutput.Resolve(player.OutputDeviceId) != receipt.Route) return false;
                return await Play(current, resume);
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
            case "crossfade":
                if(a.Value is <0 or >12 || a.Value!=Math.Truncate(a.Value)) throw new UserError("淡化时长须为 0 到 12 秒的整数");
                player.CrossfadeSeconds=(int)a.Value;
                Save(); return player.CrossfadeSeconds;
            case "tone":return new { crossfade=player.CrossfadeSeconds, device=player.OutputDeviceId,tone=player.CurrentTone };
            case "setTone":
                if(switchingOutput || a.Key!=player.OutputDeviceId)throw new UserError("设备已切换，请重新打开均衡器");
                if(a.Keys.Length!=10 || a.Keys.Any(s=>!int.TryParse(s,out var n) || n is < -12 or >12))
                    throw new UserError("各频段须在 -12 到 12 dB 之间");
                player.SetTone(new(a.Flag,a.Value==1,a.Keys.Select(int.Parse).ToArray()));
                Save();return player.CurrentTone;
            case "playTools":return PlayTools(a);
            case "audioDetails":
                return await Task.Run(player.InspectOutput);
            case "rememberVolume":
                rememberVolume=a.Flag;
                if(!rememberVolume)volumes.Clear();
                Save();Changed();return rememberVolume;
            case "matchRate":
                string target=player.OutputDeviceId;
                if(switchingOutput || target!=a.Key || target.Length==0)throw new UserError("请先选择指定输出设备");
                if(a.Flag && BassOutput.PTTransport(BassOutput.Resolve(target)) is not (1 or 2 or 3))
                    throw new UserError("当前设备使用系统采样率。可选择内置、USB 或雷雳输出");
                if(a.Flag)matchingOutputs.Add(target);else matchingOutputs.Remove(target);
                player.MatchRate=a.Flag;
                Save();Changed();return a.Flag;
            case "outputDevices":
                var outputs = await Task.Run(BassOutput.ListDevices);
                return new { selected = player.OutputDeviceId, devices = outputs.Select(d=>new { d.Id,d.Name }) };
            case "setOutput":
                if (a.Key.Length != 0 && (a.Key.Length != 64 || !a.Key.All(Uri.IsHexDigit)))
                    throw new UserError("请从列表选择输出设备");
                if(switchingOutput)throw new UserError("正在切换音频输出");
                if(player.OutputDeviceId==a.Key)return player.OutputDeviceId;
                switchingOutput=true;
                string failure;
                var oldVolume=player.Volume;
                if(rememberVolume)volumes[player.OutputDeviceId]=oldVolume;
                player.MatchRate=matchingOutputs.Contains(a.Key);
                try
                {
                    await player.FadeBeforeDeviceChange();
                    failure = await Task.Run(() => player.SetOutputDevice(a.Key, out var message) ? "" : message);
                }
                finally
                {
                    // Apply the remembered gain only after the new endpoint opens.
                    // Preserve mute or a manual volume adjustment during the change.
                    var level=player.Volume;
                    if (player.OutputDeviceId==a.Key && rememberVolume && level>0 && level==oldVolume)
                        level=volumes.GetValueOrDefault(a.Key,Math.Min(0.25,level));
                    player.FinishDeviceChange(level);
                    player.MatchRate=matchingOutputs.Contains(player.OutputDeviceId);
                    switchingOutput=false;
                }
                Save();
                Changed();
                if (failure.Length > 0) throw new UserError(failure);
                return player.OutputDeviceId;
            case "exclusive":
                if (!player.SetExclusive(a.Flag, out var error)) { Changed(); throw new UserError(error); }
                Save();
                break;
            case "backgroundTrim": return TrimBackground();
            case "spectrum":
                background = a.Value is < 0 or 100;
                saver = a.Saver;
                progressInterval = a.Value switch { < 0 => -1, 100 => 100, 200 => 200, _ => 25 };
                spectrum = a.Flag && progressInterval == 25;
                if (progressInterval > 0 && player.IsCurrentTrackLoaded)
                {
                    lastUpdate = Environment.TickCount64;
                    Event("time", new { position = Position, duration = player.Duration.TotalSeconds, peak = 0 });
                }
                return true;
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
                if (current != null && a.Keys.Contains(Key(current))) { SubmitListening(_listening.Finish()); Cancel(); resume = 0; }
                player.RemoveQueuedTracks(player.Queue.Where(t => a.Keys.Contains(Key(t))).ToArray());
                if (wasPlaying && current != player.CurrentTrack && player.CurrentTrack != null) return await Play(player.CurrentTrack);
                break;
            case "clear": SubmitListening(_listening.Finish()); originPlaylist.Clear(); Cancel(); resume = 0; player.ClearQueue(); break;
            default: throw new UserError("未知操作");
        }
        Changed();
        return true;
    }
    public void Dispose()
    {
        CancelStop();
        // Read the real endpoint and position at exit, after all queued commands.
        var playing = !resolving && !switchingOutput && player.IsPlaying && player.PlayWhenReady &&
                      !player.IsFadingOut && player.IsCurrentTrackLoaded;
        Save(playing && UpgradeExit is Guid nonce ? new Receipt(nonce,player.PlaybackRoute,DateTimeOffset.UtcNow) : null);
        Cancel();
        chorusLookup?.Cancel();
        FlushListeningOnExit();
        player.Dispose();
        ncm.Dispose();
        net.Dispose();
        qq.Dispose();
    }
}
