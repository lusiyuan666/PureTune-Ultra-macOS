using System.Diagnostics;
using System.Text;
using CloudLitePlayer.Models;
using CloudLitePlayer.Services;

internal sealed partial class Core
{
    // State transitions and the playback timer all run on the dispatcher. Background
    // workers receive immutable events, never a pointer to the current UI selection.
    private readonly ListeningSession _listening = new();
    readonly bool[] reports = [false, false];
    (string Key, ListenTarget? Target, int Version)? preloaded;
    readonly Dictionary<string,long> originPlaylist = new();
    CancellationTokenSource? recentRequest;
    internal static string? LibraryScope(MusicSource source, string account)
    {
        if (source is not (MusicSource.Netease or MusicSource.QQ) || string.IsNullOrWhiteSpace(account)) return null;
        var identity = System.Text.Encoding.UTF8.GetBytes($"{source}:{account}");
        return Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(identity).AsSpan(0, 16));
    }

    async Task<object> CloudRecent(int index)
    {
        if (index is not (0 or 1)) throw new UserError("未知平台");
        recentRequest?.Cancel();
        var source = (MusicSource)index;
        using var request = recentRequest = new CancellationTokenSource(TimeSpan.FromSeconds(18));
        try
        {
            if (source==MusicSource.Netease && !net.CurrentUser.IsLoggedIn)
                await net.RefreshUserProfileAsync(request.Token);
            request.Token.ThrowIfCancellationRequested();
            long Revision() => source==MusicSource.QQ ? qq.LoginGeneration : net.SessionRevision;
            var revision = Revision();
            var user = Account(source);
            if (user == "") return new { logged = false };
            var scope = LibraryScope(source,user)!;
            List<TrackItem> history;
            try
            {
                history = source == MusicSource.QQ ? await qq.GetRecentSongsAsync(request.Token)
                    : await net.GetRecentSongsAsync(request.Token);
            }
            catch(Exception error) when (error is HttpRequestException or System.Text.Json.JsonException or InvalidDataException or TaskCanceledException)
            {
                if (recentRequest!=request || revision!=Revision() || Account(source)!=user) throw new OperationCanceledException();
                return new { logged=true, fallback=true, synced=settings.RecentSync.GetValueOrDefault(scope), songs=Songs(recent) };
            }
            request.Token.ThrowIfCancellationRequested();
            if (revision != Revision() || Account(source) != user) throw new UserError("账号已变化，请刷新");
            settings.RecentSync[scope] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            try { settings.Save(); } catch(IOException) {}
            return new { logged = true, synced=settings.RecentSync[scope], songs = Songs(history) };
        }
        catch (UnauthorizedAccessException) { return new { logged = false }; }
        finally { if (recentRequest == request) recentRequest = null; }
    }

    static string SkinCodec(string text)
    {
        try { return Encoding.UTF8.GetString(AppearanceFile.Encode(AppearanceFile.Decode(Encoding.UTF8.GetBytes(text)))); }
        catch { throw new UserError("无法读取搭配，请选择有效的 PureTune 皮肤文件"); }
    }
    private CancellationTokenSource _qqReports = new();
    private CancellationTokenSource _neteaseReports = new();
    private Task _listeningTail = Task.CompletedTask;

    private void CancelListening(MusicSource source)
    {
        if (_listening.IsProvider(source)) _listening.Finish(discard: true);
        ref var pending = ref (source == MusicSource.QQ ? ref _qqReports : ref _neteaseReports);
        var old = pending;
        pending = new();
        old.Cancel();
        old.Dispose();
    }

    private bool ReportsEnabled(MusicSource source) => (int)source is 0 or 1 && reports[(int)source];

    private ListenTarget? Capture(TrackItem t) => t.Source switch {
        MusicSource.Netease => net.CaptureListenTarget(t.Id),
        MusicSource.QQ => qq.CaptureListenTarget(t.Id, t.ExternalId),
        _ => null
    };
    private void StartListening(TrackItem track, ListenTarget? listener)
    {
        var actual = listener is { } target && ReportsEnabled(target.Source) ? listener : null;
        SubmitListening(_listening.Start(track.Source, track.Id, actual, originPlaylist.GetValueOrDefault(Key(track)),
            DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
    }

    private void ObserveListening(TrackItem track, TimeSpan position)
    {
        _listening.Observe(track.Source, track.Id, position, Stopwatch.GetElapsedTime(0).Ticks);
        if (_listening.TakeStart() is { } start) SubmitListening(start);
    }

    private void OnTrackFinished(TrackItem track, int _)
    {
        if (_listening.IsSelected(track.Source, track.Id)) SubmitListening(_listening.Finish());
    }

    private void SubmitListening(ListeningReport? value)
    {
        if (value is not { } report || !ReportsEnabled(report.Target.Source)) return;
        bool isQq = report.Target.Source == MusicSource.QQ;
        var token = (isQq ? _qqReports : _neteaseReports).Token;
        var previous = _listeningTail;
        _listeningTail = Task.Run(async () =>
        {
            try
            {
                // Preserve start/end ordering. Never retry an ambiguous acknowledgement.
                await previous.ConfigureAwait(false);
                if (token.IsCancellationRequested) return;
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                timeout.CancelAfter(TimeSpan.FromSeconds(8));
                var sent = isQq ? await qq.ReportListeningAsync(report, timeout.Token).ConfigureAwait(false)
                              : await net.ReportListeningAsync(report, timeout.Token).ConfigureAwait(false);
                if (!sent && !token.IsCancellationRequested)
                    DiagnosticLogger.Warn("History", $"{report.Target.Source}: listening event not acknowledged");
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { }
            catch (Exception e)
            {
                // Never log request URLs, identifiers or session data.
                DiagnosticLogger.Warn("History", $"{report.Target.Source}: {e.GetType().Name}");
            }
        });
    }

    private void FlushListeningOnExit()
    {
        SubmitListening(_listening.Finish());
        try { _listeningTail.Wait(TimeSpan.FromMilliseconds(800)); }
        catch (AggregateException) { }
        _qqReports.Cancel();
        _neteaseReports.Cancel();
        _qqReports.Dispose();
        _neteaseReports.Dispose();
    }
}
