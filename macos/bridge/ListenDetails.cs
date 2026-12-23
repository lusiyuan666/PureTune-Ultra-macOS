using CloudLitePlayer.Models;
using CloudLitePlayer.Services;

internal sealed partial class Core
{
    // An explicit comparison is independent of playback and of automatic grants.
    // Only a user-initiated play consumes the checked address, at most once.
    sealed class Comparison(Guid token, NeteaseListenProbe probe)
    {
        internal readonly Guid Token = token;
        internal readonly NeteaseListenProbe Probe = probe;
        internal readonly ReturnCheck Recheck = new();
        internal ListenSample? First, Last;
        internal bool CanSchedule => (Last ?? First)?.Access is QqAccess.Denied or QqAccess.Short or QqAccess.Preview;
        internal CancellationTokenSource? Reading;
    }

    Comparison? comparison;
    bool CanInspect(TrackItem t) => FreeEnabled && !t.OfflineOnly && ListenProbe.CanCheck(t);
    void CloseComparison()
    {
        var old = comparison;
        comparison = null;
        if (old == null) return;
        old.Recheck.Clear();
        old.Reading?.Cancel();
        old.Probe.DiscardPlayback();
        Event("comparisonClosed", old.Token.ToString());
    }

    // Non-VIP songs may be inspected on demand. A successful probe of a public
    // song is never evidence of a grant and must never start an automatic transfer.
    async Task<bool> InspectOnce(TrackItem track)
    {
        var test = new NeteaseListenProbe(net, track);
        var result = await test.CheckAsync(CancellationToken.None);
        test.DiscardPlayback();
        if (!test.IsCurrent || !CanInspect(track)) return false;
        Notice("网易云 · " + result.Summary);
        return true;
    }

    async Task<object?> CompareRecording(Options a)
    {
        if (!Guid.TryParseExact(a.From, "D", out var token)) throw new UserError("请重新打开原曲核对");
        if (a.Text == "close")
        {
            if (comparison?.Token == token) CloseComparison();
            return true;
        }
        if (a.Text == "open")
        {
            var t = SongFor(a.Key);
            if (!CanInspect(t)) throw new UserError("当前账号或歌曲无法核对网易云原曲");
            CloseComparison();
            comparison = new(token, new(net, t));
        }

        if (comparison is not { } session || session.Token != token || Key(session.Probe.Track) != a.Key)
            throw new UserError("本次核对已结束");
        var test = session.Probe;
        var track = test.Track;
        bool Current() => comparison == session && test.IsCurrent && CanInspect(track);
        if (!Current())
        {
            CloseComparison();
            throw new UserError("账号或曲目已变，请重新打开");
        }
        var recheck = session.Recheck;
        bool read = false;
        switch (a.Text)
        {
            case "copy": return test.Report(session.First, session.Last);
            case "code": return SongCode(test);
            case "play":
                if (session.Reading != null || (session.Last ?? session.First)?.Access != QqAccess.DurationMatches)
                    throw new UserError("请重新核对原曲后播放");
                if (!test.HasFreshPlayback) read = true;
                break;
            case "open":
            case "again":
                recheck.Clear();
                read = true;
                break;
            case "cancel": recheck.Clear(); break;
            case "leave": recheck.Leave(); return true;
            case "return":
            case "timer":
                if (recheck.Armed && recheck.Timed == (a.Text == "timer") &&
                    (a.Text != "timer" || recheck.SecondsLeft(test.Now) == 0))
                    read = recheck.Take(test.Now, a.Text == "return");
                break;
            case "focus":
            case "later":
                if (session.Reading == null && session.CanSchedule)
                    recheck.Arm(test.Now, a.Text == "later");
                break;
            default: throw new UserError("未知核对操作");
        }
        var playbackRevision = revision;
        if (read && session.Reading == null)
        {
            using var request = session.Reading = new CancellationTokenSource();
            try
            {
                var sample = await test.CheckAsync(request.Token);
                if (!Current()) return null;
                if (session.First == null) session.First = sample;
                else session.Last = sample;
            }
            catch (OperationCanceledException) when (request.IsCancellationRequested) { return null; }
            finally { session.Reading = null; }
        }
        if (!session.CanSchedule) recheck.Clear();
        if (a.Text == "play" && playbackRevision == revision && Current() && test.TakePlayback(track) is { } link)
        {
            CloseComparison();
            return await PlayChecked(track, link);
        }
        return new
        {
            canSchedule = session.CanSchedule,
            first = session.First?.Summary,
            last = session.Last?.Summary,
            note = session.First is { } before ? test.Explain(before, session.Last) : null,
            canPlay = test.HasFreshPlayback,
            armed = recheck.Armed ? recheck.Timed ? "later" : "focus" : "",
            seconds = recheck.SecondsLeft(test.Now)
        };
    }
}
