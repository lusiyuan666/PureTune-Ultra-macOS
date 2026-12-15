using CloudLitePlayer.Models;
using CloudLitePlayer.Services;

internal sealed partial class Core
{
    // Only the native picker supplies a path. The renderer gets counts, display names
    // and a single-use ticket for exactly the changes reviewed by the user.
    sealed record Restore(string Ticket, TaskCompletionSource<bool> Choice,
        Task<CrossPlaylistStore.ImportResult> Result);
    Restore? preview;
    int backupEpoch;

    (PlaylistBackupScope Scope, Func<bool> Current) BackupScope()
    {
        var accounts = new[] { MusicSource.Netease, MusicSource.QQ }.ToDictionary(s => s, Account);
        var known = owners.Where(pair => pair.Value.User == accounts[pair.Value.Platform] &&
                lists.TryGetValue(pair.Key, out var p) && p.IsMine && p.Id == pair.Value.Playlist)
            .DistinctBy(pair => pair.Value).ToDictionary(pair => pair.Value, pair => lists[pair.Key].Name);
        long q = qq.LoginGeneration, n = net.SessionRevision;
        int epoch = Volatile.Read(ref backupEpoch);
        bool Current() => epoch == Volatile.Read(ref backupEpoch) && q == qq.LoginGeneration && n == net.SessionRevision &&
            accounts.All(kv => Account(kv.Key) == kv.Value);
        return (new PlaylistBackupScope(accounts, known), Current);
    }

    async Task<object> ExportLists(string path, bool overwrite)
    {
        var (scope, current) = BackupScope();
        try { return await overlays.ExportAsync(path, scope, current, overwrite); }
        catch (InvalidDataException) { throw new UserError("本机记录异常，未生成备份"); }
    }

    async Task<object> PreviewLists(string path)
    {
        var (scope, current) = BackupScope();
        if (scope.Known.Count == 0) throw new UserError("请先登录并加载对应平台的自有歌单");
        preview?.Choice.TrySetResult(false);
        preview = null;
        var choice = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var ready = new TaskCompletionSource<CrossPlaylistStore.ImportPreview>(TaskCreationOptions.RunContinuationsAsynchronously);
        var task = overlays.ImportAsync(path, scope, current, review => {
            ready.SetResult(review);
            return choice.Task;
        });
        CrossPlaylistStore.ImportPreview data;
        try
        {
            await Task.WhenAny(task, ready.Task);
            data = ready.Task.IsCompleted ? await ready.Task : (await task).Preview;
        }
        catch (Exception e) when (e is InvalidDataException or System.Text.Json.JsonException or FormatException)
        { throw new UserError("备份文件格式、版本或数据无效，未修改歌单"); }
        if (!current()) { choice.TrySetResult(false); throw new UserError("账号已变化，请重新预览"); }
        var ticket = "";
        if (data.Changes > 0)
        {
            ticket = Guid.NewGuid().ToString("N");
            preview = new(ticket, choice, task);
            _ = Expire(ticket);
        }
        return new { ticket, data.Songs, data.Orders, data.Duplicates, data.Conflicts, data.SkippedFiles, data.Unmatched,
            lists = data.Lists.Select(l => new { source = l.Owner.Platform, l.Name, l.Added, l.Duplicates,
                l.KeepOrder, l.RestoreOrder, l.LocalFiles }) };
    }
    async Task Expire(string ticket)
    {
        await Task.Delay(TimeSpan.FromMinutes(10));
        if (preview?.Ticket != ticket) return;
        preview.Choice.TrySetResult(false);
        preview = null;
    }
    async Task<object> RestoreLists(string ticket, bool apply)
    {
        var pending = preview;
        if (pending == null || pending.Ticket != ticket) throw new UserError("预览已失效，请重新选择备份");
        preview = null;
        if (apply && !await editing.WaitAsync(0))
        {
            pending.Choice.TrySetResult(false);
            throw new UserError("歌单正在更改，请稍后重新预览");
        }
        try
        {
            pending.Choice.TrySetResult(apply);
            var result = await pending.Result;
            var counts = new Dictionary<string, int>();
            if (result.Applied)
            {
                foreach (var list in result.Preview.Lists.Where(l => l.Changed))
                {
                    var rows = await overlays.LoadAsync(list.Owner);
                    foreach (var (key, owner) in owners.Where(pair => pair.Value == list.Owner))
                    {
                        opened.Remove(key);
                        counts[key] = lists[key].ImportedCount = rows.Length;
                    }
                }
            }
            return new { result.Applied, counts };
        }
        catch (CrossPlaylistStore.RecoveryException) { throw new UserError("回滚未完成，请保留 CrossPlatform 目录中的 .restore- 恢复副本"); }
        catch (Exception e) when (e is InvalidOperationException or OperationCanceledException or InvalidDataException)
        { throw new UserError("账号、备份或歌单已经变化，请重新预览"); }
        finally { if (apply) editing.Release(); }
    }
}
