using CloudLitePlayer.Models;
using CloudLitePlayer.Services;
using QRCoder;

internal sealed partial class Core
{
    readonly FreeListenReminder freeReminder = new();
    NeteaseListenProbe? probe;
    CancellationTokenSource? probeStop;
    TaskCompletionSource? wake;
    string? freeText, autoOwner;
    bool fullTrack, prompt;
    bool ConfirmedNow => fullTrack && probe is { IsCurrent: true } t && !freeReminder.Clock.HasExpired(t.Now);
    bool Eligible(TrackItem t) => CanInspect(t) && t.Fee == 1 &&
                                  t.DurationMs is >= 45000 and <= 86400000;
    void ResetFree()
    {
        CloseComparison();
        probeStop?.Cancel(); probeStop = null;
        wake = null; probe = null; autoOwner = null; freeText = null;
        freeReminder.Reset(); fullTrack = prompt = false;
        Event("freeListening", null);
    }
    object? FreeStatus()
    {
        if (!FreeEnabled || probe is not { IsCurrent: true } test || !Eligible(test.Track)) return null;
        if (fullTrack && !ConfirmedNow) return null;
        var left = settings.ShowFreeListenCountdown ? freeReminder.Clock.SecondsLeft(test.Now) : null;
        return new
        {
            key = Key(test.Track),
            text = freeText,
            prompt,
            confirmed = fullTrack,
            seconds = left,
            global = settings.NeteaseFreeListenScope == FreeListenScope.Global
        };
    }
    void WakeProbe()
    {
        if (probe is not { IsCurrent: true } test || !Eligible(test.Track)) return;
        if (!ConfirmedNow && fullTrack)
        {
            fullTrack = false; autoOwner = null;
            if (autoTransfer) transfer?.Cancel();
            Event("freeListening", null);
        }
        if (probeStop == null && (player.CurrentTrack is { } track && test.ForTrack(track) || prompt)) ObserveFree(test.Track);
        else wake?.TrySetResult();
    }
    void ObserveFree(TrackItem t, bool manual = false)
    {
        if (!Eligible(t)) return;
        if (probeStop != null && probe?.ForTrack(t) == true && !manual) { WakeProbe(); return; }
        probeStop?.Cancel();
        probe = new(net, t);
        fullTrack = prompt = false;
        freeText = manual ? "正在核对网易云原曲…" : null;
        Event("freeListening", FreeStatus());
        _ = RunProbe(probe, manual);
    }
    async Task RunProbe(NeteaseListenProbe test, bool manual)
    {
        using var request = probeStop = new CancellationTokenSource();
        var ct = request.Token;
        var start = test.Now;
        int attempt = 0, failures = 0;
        bool Current() => !ct.IsCancellationRequested && probe == test && FreeListenReminder.Eligible(test) && FreeEnabled;
        try
        {
            while (Current())
            {
                var observation = await test.CheckAsync(ct);
                if (!Current()) break;
                var decision = freeReminder.Observe(test, observation, manual);
                if (decision.Text != null) freeText = decision.Text;
                if (decision.Prompt) prompt = true;
                if (decision.Playable)
                {
                    fullTrack = true; prompt = false;
                    var owner = SnapshotOwner();
                    if (owner != "guest" && autoOwner != owner && transfer == null &&
                        (settings.FreeSnapshotAuto || (settings.NeteaseAutoOfflineCache && settings.SongCacheLimitMb > 0)))
                    {
                        autoOwner = owner;
                        _ = Transfer(new[] { test.Track }.Concat(player.Queue).Concat(recent).ToArray(), "auto", true);
                    }
                    if (decision.Recovered) Notice("网易云已确认完整原曲，可以重新播放");
                }
                else if (decision.Recheck || observation.Access is QqAccess.Expired or QqAccess.RightsRestricted ||
                    freeReminder.Clock.HasExpired(test.Now))
                {
                    if (autoTransfer) transfer?.Cancel();
                    fullTrack = false; autoOwner = null;
                    if (observation.Access == QqAccess.Expired) prompt = false;
                }
                if (!decision.Playable) test.DiscardPlayback();
                Event("freeListening", FreeStatus());
                failures = observation.Access is QqAccess.Network or QqAccess.Unknown or QqAccess.Unverified ? failures + 1 : 0;
                int delay = FreeListenReminder.NextDelaySeconds(attempt++, test.Now - start, decision.Recheck, fullTrack,
                    observation.FreeTimeReading > 0 && freeReminder.Clock.SecondsLeft(test.Now) == null, failures);
                if (delay == 0) return;
                if (freeReminder.Clock.SecondsLeft(test.Now) is { } remaining)
                    delay = Math.Min(delay, Math.Max(1, remaining));
                wake = new(TaskCreationOptions.RunContinuationsAsynchronously);
                await Task.WhenAny(Task.Delay(TimeSpan.FromSeconds(delay), ct), wake.Task);
                manual = false;
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) { if (Current()) { freeText = ReadFallback.Explain(ex); Event("freeListening", FreeStatus()); } }
        finally
        {
            if (probeStop == request) { probeStop = null; wake = null; if (!Current()) Event("freeListening", null); }
        }
    }
    bool replaying;
    async Task<bool> ReplayOriginal(string key)
    {
        if (replaying) return false;
        if (!ConfirmedNow || probe is not { IsCurrent: true } test || Key(test.Track) != key || !Eligible(test.Track))
            throw new UserError("请先重新核对原曲权限");
        var track = test.Track;
        var stamp = revision;
        replaying = true;
        try
        {
            var link = test.TakePlayback(track);
            if (link == null)
            {
                // Never replay a stale address or let an unrelated song change while we recheck.
                var fresh = new NeteaseListenProbe(net, track);
                var observation = await fresh.CheckAsync(loading.Token);
                if (observation.Access == QqAccess.DurationMatches) link = fresh.TakePlayback(track);
            }
            if (revision != stamp || test != probe || !test.IsCurrent || !ConfirmedNow || !Eligible(track)) return false;
            if (link == null) { ObserveFree(track, true); throw new UserError("本次没有取得完整原曲，正在更新授权状态"); }
            return await PlayChecked(track, link);
        }
        catch (OperationCanceledException) { return false; }
        finally { replaying = false; }
    }
    async Task<bool> PlayChecked(TrackItem track, Uri link)
    {
        if (!player.SelectQueuedTrack(track))
        {
            player.InsertNext(track);
            if (!player.SelectQueuedTrack(track)) return false;
        }
        var media = OnlineMedia(track, new(link.AbsoluteUri, AudioQuality.Standard), Capture(track), false);
        return await Play(track, ready: media);
    }
    byte[] ListeningCode() => SongCode(probe);
    byte[] SongCode(NeteaseListenProbe? recording)
    {
        if (!FreeEnabled || recording is not { IsCurrent: true, SongPage: { } link }) throw new UserError("请先核对网易云原曲");
        using var data = QRCodeGenerator.GenerateQrCode(link, QRCodeGenerator.ECCLevel.M);
        using var png = new PngByteQRCode(data);
        return png.GetGraphic(7);
    }

    async Task Transfer(TrackItem[] songs, string mode, bool automatic)
    {
        using var task = transfer = new CancellationTokenSource();
        var ct = task.Token;
        autoTransfer = automatic;
        var generation = mediaGeneration;
        var owners = CacheOwners();
        var snapshotOwner = SnapshotOwner();
        var session = net.SessionRevision;
        var qqSession = qq.LoginGeneration;
        bool Current() => generation == Volatile.Read(ref mediaGeneration) && !ct.IsCancellationRequested &&
                       session == net.SessionRevision && qqSession == qq.LoginGeneration;
        bool SnapCurrent() => Current() && FreeEnabled && SnapshotOwner() == snapshotOwner && (!automatic || ConfirmedNow);
        bool download = mode == "download", onlySnapshots = mode == "snapshots";
        var limit = settings.SongCacheLimitMb;
        bool doSnapshots = !download && snapshots?.IsAvailable == true && FreeEnabled && snapshotOwner != "guest" &&
            (!automatic || settings.FreeSnapshotAuto);
        bool ordinary = !onlySnapshots && (download || (limit > 0 && (!automatic || settings.NeteaseAutoOfflineCache)));
        string result = "";
        void Progress(string text)
        {
            if (transfer != task || ct.IsCancellationRequested) return;
            transferStatus = text; Event("transfer", new { busy = true, text });
        }
        Progress(download ? "正在检查下载权限" : "正在检查缓存权限");
        try
        {
            await fileGate.WaitAsync(ct);
            try
            {
                long room = 0;
                if (ordinary && !download) room = ((long)limit << 20) - (await Task.Run(() => songFiles.Prune(limit), ct)).Bytes;
                if (ordinary)
                {
                    var batch = new SongCacheBatch(songs.Where(t => !automatic || t.Source == MusicSource.Netease));
                    async Task<SongCacheResult> SaveSong(TrackItem song, CancellationToken token)
                    {
                        if (!Current() || song.OfflineOnly) return SongCacheResult.Unavailable;
                        var owner = owners.For(song.Source);
                        if (!download && await Task.Run(() => songFiles.FindAsync(song, token, owner), token) != null)
                            return SongCacheResult.Existing;
                        bool isQq = song.Source == MusicSource.QQ;
                        var asset = isQq ? await qq.GetPublicSongFileAsync(song, token) : await net.GetPublicSongFileAsync(song, token);
                        if (asset == null || !Current()) return SongCacheResult.Unavailable;
                        if (!download && (asset.Bytes > room || !songFiles.RoomForCache(asset.Bytes))) return SongCacheResult.Full;
                        Task<HttpResponseMessage> Fetch(Uri uri, CancellationToken cancel) => isQq ?
                            BackgroundAudioBuffer.OpenQqAsync(uri, cancel) : net.OpenAudioResponseAsync(uri, cancel);
                        var progress = new Progress<int>(percent =>
                        {
                            if (percent % 5 == 0) Progress($"{(download ? "下载" : "缓存")} {batch.Completed + 1}/{batch.Total} · {percent}%");
                        });
                        var saved = await Task.Run(() => songFiles.SaveAsync(song, asset, !download, settings.DownloadFolder, limit,
                            Fetch, Current, progress, token, owner, pruneAfterSave: false), token);
                        if (!saved.Existed) room -= asset.Bytes;
                        return saved.Existed ? SongCacheResult.Existing : SongCacheResult.Added;
                    }
                    await batch.ProcessAsync(SaveSong, _ => Progress($"正在核对第 {batch.Completed + 1}/{batch.Total} 首"), ct);
                    result = download ? batch.Added > 0 ? "下载完成，可在下载目录中查看" : batch.Existing > 0 ? "下载目录中已有此文件" :
                        batch.Failed > 0 ? "下载失败，请检查网络和文件夹权限" : "平台未授予本曲独立下载权限" : batch.Summary(false);
                }
                if (doSnapshots && snapshots is { IsAvailable: true } store && SnapCurrent())
                {
                    var seen = new HashSet<string>();
                    int added = 0, existing = 0, failed = 0, unavailable = 0, full = 0;
                    var reasons = new Dictionary<string, int>();
                    await Task.Run(() => store.PruneAsync(settings.FreeSnapshotLimitMb, ct), ct);
                    async Task Batch(IEnumerable<TrackItem> rows)
                    {
                        foreach (var t in rows)
                        {
                            if (!SnapCurrent()) throw new OperationCanceledException(ct);
                            if (t.OfflineOnly || !ListenProbe.CanCheck(t) || t.DurationMs is < 45000 or > 86400000 || !seen.Add(Key(t))) continue;
                            Progress($"网易云快照 · 已检查 {seen.Count - 1} 首 · 新增 {added} 首");
                            try
                            {
                                if (await store.FindAsync(t, snapshotOwner, ct) != null) { existing++; continue; }
                                string reason = "平台未返回完整原曲";
                                var asset = await net.GetFreeSnapshotAssetAsync(t, ct, r => reason = r);
                                if (asset == null) { unavailable++; reasons[reason] = reasons.GetValueOrDefault(reason) + 1; continue; }
                                var saved = await Task.Run(() => store.SaveAsync(t, snapshotOwner, asset, net.OpenAudioResponseAsync,
                                    SnapCurrent, null, ct, settings.FreeSnapshotLimitMb), ct);
                                if (saved.Status == FreeSnapshotSaveStatus.Added) added++;
                                else if (saved.Status == FreeSnapshotSaveStatus.Existing) existing++;
                                else full++;
                            }
                            catch (OperationCanceledException) when (!SnapCurrent()) { throw; }
                            catch (Exception) { failed++; }
                        }
                    }
                    await Batch(songs);
                    if ((automatic || onlySnapshots) && SnapCurrent())
                    {
                        foreach (var list in await net.GetUserPlaylistsAsync(net.CurrentUser.UserId, ct))
                        {
                            if (!SnapCurrent()) break;
                            if (list.Id <= 0) continue;
                            try { await Batch(await net.GetPlaylistTracksAsync(list.Id, ct)); }
                            catch (OperationCanceledException) when (!SnapCurrent()) { throw; }
                            catch (Exception) { failed++; }
                        }
                    }
                    if (seen.Count > 0 || onlySnapshots)
                    {
                        var info = $"网易云快照 · 新增 {added} · 已有 {existing} · 未获完整原曲 {unavailable}";
                        if (reasons.Count > 0) info += "（" + string.Join("、", reasons.Take(3).Select(p => $"{p.Key} {p.Value}")) + "）";
                        if (full > 0) info += $" · 空间不足 {full}";
                        if (failed > 0) info += $" · 失败 {failed}";
                        result = (result.Length > 0 ? result + "\n" : "") + info;
                    }
                }
            }
            finally { fileGate.Release(); }
        }
        catch (OperationCanceledException) { result = "已停止，已完成的文件仍保留"; if (automatic) autoOwner = null; }
        catch (Exception e) { result = Message(e); if (automatic) autoOwner = null; }
        finally
        {
            if (transfer == task)
            {
                transfer = null; transferStatus = null; autoTransfer = false;
                lastTransfer = result == "" ? "没有符合条件的歌曲" : result;
                Event("transfer", new { busy = false, text = lastTransfer, automatic });
                Event("offlineChanged", null);
            }
        }
    }
}
