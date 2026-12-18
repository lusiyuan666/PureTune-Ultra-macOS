using CloudLitePlayer.Models;

internal sealed partial class Core
{
    string stopWhen = "";
    DateTimeOffset? stopAt;
    CancellationTokenSource? stopTimer;
    string? loopKey;
    double? pointA, pointB;
    object ToolsState() => new { stopWhen, deadline = stopAt?.ToUnixTimeMilliseconds(), pointA, pointB };
    void CancelStop()
    {
        stopTimer?.Cancel();
        stopTimer?.Dispose();
        stopTimer = null;
        stopWhen = "";
        stopAt = null;
    }
    void CancelLoop()
    {
        pointA = pointB = null;
        loopKey = null;
    }
    bool AtStopBoundary() => stopWhen == "song" || (stopWhen == "queue" && player.RemainingCount == 0);
    bool StopAtEnd()
    {
        if (!AtStopBoundary()) return false;
        CancelStop();
        CancelLoop();
        resume=0;
        Notice("定时播放已结束");
        Changed();Save();
        return true;
    }
    void TickTools(TrackItem track, TimeSpan pos)
    {
        if (loopKey!=Key(track)) return;
        if (pointB is double b && pointA is double a && pos.TotalSeconds>=b)
            player.Seek(TimeSpan.FromSeconds(a));
    }
    void CheckDeadline()
    {
        if (stopAt==null || DateTimeOffset.UtcNow < stopAt.Value) return;
        CancelStop();
        if (resolving) { Cancel();player.StopImmediatelyForSwitch(); }
        else if (player.IsPlaying) player.TogglePlayPause();
        Notice("睡眠定时已结束"); Changed();Save();
    }
    async Task SleepUntil(DateTimeOffset end, CancellationToken ct)
    {
        try
        {
            while (!ct.IsCancellationRequested && (end-DateTimeOffset.UtcNow).TotalMilliseconds>0)
                await Task.Delay((int)Math.Clamp((end-DateTimeOffset.UtcNow).TotalMilliseconds,1,60000),ct);
            if(!ct.IsCancellationRequested)CheckDeadline();
        }
        catch(OperationCanceledException){}
    }
    object PlayTools(Options a)
    {
        switch(a.Text)
        {
            case "wake": CheckDeadline();return ToolsState();
            case "cancel": CancelStop();break;
            case "timer":
                if(a.Value is <1 or >86400) throw new UserError("定时范围为 1 秒到 24 小时");
                CancelStop();
                stopWhen="timer";
                stopAt=DateTimeOffset.UtcNow.AddSeconds(a.Value);
                stopTimer=new();
                _=SleepUntil(stopAt.Value,stopTimer.Token);
                break;
            case "song": case "queue":
                if(player.CurrentTrack==null)throw new UserError("请先选择歌曲");
                if(a.Text=="queue" && player.Mode!=PlayMode.Sequential)throw new UserError("请先切换到顺序播放");
                CancelLoop();CancelStop();
                stopWhen=a.Text;
                player.InvalidatePreload();
                break;
            case "clear": CancelLoop();break;
            case "a": case "b":
                if(!player.IsCurrentTrackLoaded || player.CurrentTrack is not {} track || Key(track)!=a.Key)
                    throw new UserError("请先播放要循环的歌曲");
                var t=Position;
                if (a.Text=="a")
                {
                    if(player.Duration.TotalSeconds-t<0.6)throw new UserError("请在歌曲结束前设置起点");
                    if(stopWhen is "song" or "queue")CancelStop();
                    loopKey=a.Key;
                    pointA=t;pointB=null;
                }
                else
                {
                    if(loopKey!=a.Key || pointA is not double start || t-start<0.5)
                        throw new UserError("请先设置 A 点，两个点至少相隔半秒");
                    if(player.Duration.TotalSeconds-t<0.15) throw new UserError("请将 B 点设在曲尾之前");
                    pointB=t;
                    player.Seek(TimeSpan.FromSeconds(start));
                }
                break;
            default: throw new UserError("无效播放工具");
        }
        Changed();
        return ToolsState();
    }
}
