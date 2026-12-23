using CloudLitePlayer.Models;
using CloudLitePlayer.Services;

internal sealed partial class Core
{
    CancellationTokenSource? cloudRequest, loginRequest, heartbeat;
    IAsyncEnumerator<NeteaseApiClient.CloudPage>? cloudPages;
    bool pageBusy;
    string? pageSession;
    void CancelCloud()
    {
        cloudRequest?.Cancel();
        cloudRequest?.Dispose(); cloudRequest = null;
        if (!pageBusy && cloudPages != null) _ = cloudPages.DisposeAsync();
        cloudPages = null; pageSession = null; pageBusy = false;
    }
    async Task<object> CloudPage(Options a)
    {
        if (a.Key == "")
        {
            CancelCloud();
            if (await EnsureAccount(MusicSource.Netease) == "") throw new UserError("请先登录网易云音乐");
            cloudRequest = new(); pageSession = Guid.NewGuid().ToString("N");
            cloudPages = net.CloudPagesAsync(cloudRequest.Token).GetAsyncEnumerator();
        }
        else if (a.Key != pageSession) throw new UserError("云盘已变化，请重新打开");
        if (pageBusy || cloudPages == null) throw new UserError("请等待当前云盘页加载完成");
        var pages = cloudPages;
        pageBusy = true;
        bool complete = false;
        try
        {
            if (!await pages.MoveNextAsync() || pages != cloudPages) throw new OperationCanceledException();
            var result = pages.Current;
            complete = !result.More;
            return new { songs = Songs(result.Tracks), result.Total, result.Used, result.Max, result.Skipped, result.More, token = pageSession };
        }
        catch { complete = true; throw; }
        finally
        {
            if (complete || cloudPages != pages) await pages.DisposeAsync();
            if (cloudPages == pages)
            {
                pageBusy = false;
                if (complete) { cloudPages = null; CancelCloud(); }
            }
        }
    }

    void CancelLogin()
    {
        loginRequest?.Cancel(); loginRequest?.Dispose(); loginRequest = null; qrKey = null;
    }
    internal static long HeartbeatListId(IEnumerable<PlaylistItem> lists) =>
        lists.FirstOrDefault(p => p.Source == MusicSource.Netease && p.Id > 0 && Likes(p))?.Id ?? 0;
    internal static async Task<(long Playlist, long Seed, List<TrackItem> Songs, string? Error)> RequestHeartbeatAsync(
        NeteaseApiClient api, TrackItem? current, Func<bool> active, CancellationToken ct)
    {
        long account = api.CurrentUser.UserId, revision = api.SessionRevision;
        if (account <= 0) return (0, 0, [], "请先登录网易云，已保留当前队列");
        void EnsureCurrent()
        {
            ct.ThrowIfCancellationRequested();
            if (!active() || account != api.CurrentUser.UserId || revision != api.SessionRevision)
                throw new OperationCanceledException(ct);
        }

        EnsureCurrent();
        var lists = await api.GetUserPlaylistsAsync(account, ct);
        EnsureCurrent();
        long playlist = HeartbeatListId(lists);
        if (playlist <= 0) return (0, 0, [], "未找到网易云红心歌单，已保留当前队列");
        long seed = current is { Source: MusicSource.Netease, Id: > 0, CloudSongId: 0 }
            ? current.Id : (await api.GetLikedSongIdsAsync(account, ct))?.FirstOrDefault(id => id > 0) ?? -1;
        EnsureCurrent();
        if (seed < 0) return (0, 0, [], "读取网易云喜欢列表失败，已保留当前队列");
        if (seed == 0) return (0, 0, [], "请先在网易云喜欢一首歌，已保留当前队列");
        var tracks = await api.GetHeartbeatListAsync(seed, playlist, ct: ct);
        EnsureCurrent();
        return (playlist, seed, tracks, null);
    }

    async Task<object> Heartbeat()
    {
        heartbeat?.Cancel();
        using var pending = heartbeat = new CancellationTokenSource(TimeSpan.FromSeconds(25));
        var selected = player.CurrentTrack;
        var version = queueRevision;
        bool Current() => heartbeat == pending && version == queueRevision && player.CurrentTrack == selected;
        try
        {
            var result = await RequestHeartbeatAsync(net, selected, Current, pending.Token);
            if (!Current()) throw new OperationCanceledException();
            if (result.Error != null) throw new UserError(result.Error);
            return Songs(result.Songs);
        }
        finally { if (heartbeat == pending) heartbeat = null; }
    }
}
