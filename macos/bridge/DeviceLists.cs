using CloudLitePlayer.Models;
using CloudLitePlayer.Services;

internal sealed partial class Core
{
    readonly DevicePlaylistStore deviceStore = new(Path.Combine(AppPaths.DataDirectory, "device-playlists.json"));
    DeviceBook? deviceBook;
    sealed record DevicePreview(string Token, DeviceBook Prior, DeviceBook Merged, int Skipped, long Session, long Account);
    DevicePreview? devicePreview;
    static string DeviceKey(DeviceList p) => "device/" + p.Key.ToString("N");
    static string ValidName(string text)
    {
        var name = TextLimits.Prefix(text.Trim(), 40).Trim();
        if (name.Length == 0 || name.Any(char.IsControl)) throw new UserError("请输入有效的歌单名称");
        return name;
    }

    async Task<object> DeviceCommand(string op, Options a)
    {
        await editing.WaitAsync();
        try
        {
            if (op == "deviceLists" || deviceBook == null) deviceBook = await deviceStore.Load();
            var before = deviceBook;
            var lists = before.Lists.ToList();
            var list = lists.Find(p => DeviceKey(p) == a.Key);
            var user = net.CurrentUser.UserId;
            var session = net.SessionRevision;
            bool Visible(SavedTrackSnapshot row) => row.CloudOwnerId == 0 || row.CloudOwnerId == user;
            object Info(DeviceList p) => new
            {
                key = DeviceKey(p),
                p.Name,
                device = true,
                bound = true,
                edit = true,
                source = 2,
                cover = p.Songs.FirstOrDefault(r => Visible(r) && r.Source != MusicSource.Local && r.CoverUrl.Length > 0)?.CoverUrl,
                trackCount = p.Songs.Count(Visible)
            };
            if (op == "deviceLists") return lists.Select(Info).ToArray();
            if (op == "deviceExport")
            {
                await DevicePlaylistStore.Export(a.Text, before);
                return new { count = lists.Count, songs = lists.Sum(p => p.Songs.Count) };
            }
            if (op == "devicePreview")
            {
                devicePreview = null;
                var local = await library.LoadAsync();
                var (incoming, skipped) = await DevicePlaylistStore.Preview(a.Text, local, user);
                if (session != net.SessionRevision || user != net.CurrentUser.UserId) throw new UserError("账号已变化，请重新预览");
                var merged = DevicePlaylistStore.Merge(before, incoming);
                var token = Guid.NewGuid().ToString("N");
                var added = merged.Lists.Sum(p => p.Songs.Count) - lists.Sum(p => p.Songs.Count);
                devicePreview = new(token, before, merged, skipped, session, user);
                return new
                {
                    token,
                    count = merged.Lists.Count - lists.Count,
                    added,
                    skipped,
                    duplicates = incoming.Lists.Sum(p => p.Songs.Count) - added,
                    names = incoming.Lists.Select(p => p.Name).Take(12)
                };
            }
            if (op == "deviceRestore")
            {
                var preview = devicePreview; devicePreview = null;
                if (!a.Flag) return false;
                if (preview == null || preview.Token != a.Key || preview.Prior != before || preview.Session != session || preview.Account != user)
                    throw new UserError("歌单或账号已变化，请重新预览");
                await deviceStore.Save(before, preview.Merged);
                deviceBook = preview.Merged;
                return new { count = deviceBook.Lists.Count, songs = deviceBook.Lists.Sum(p => p.Songs.Count), preview.Skipped };
            }
            if (op == "deviceOpen")
            {
                if (list == null) throw new UserError("未找到此本机歌单");
                var local = (await library.LoadAsync()).ToDictionary(Key);
                var songs = new List<TrackItem>();
                var absent = new HashSet<string>();
                int hidden = 0;
                foreach (var row in list.Songs)
                {
                    if (!Visible(row)) { hidden++; continue; }
                    var song = row.ToTrackItem();
                    if (song.IsLocal)
                    {
                        if (local.TryGetValue(Key(song), out var known)) song = known;
                        else absent.Add(Key(song));
                    }
                    songs.Add(song);
                }
                var unavailable = await Task.Run(() => songs.Where(s => s.IsLocal && !File.Exists(s.LocalFilePath)).Select(Key).ToArray());
                absent.UnionWith(unavailable);
                if (session != net.SessionRevision || user != net.CurrentUser.UserId) throw new UserError("账号已变化，请重新打开歌单");
                return new { songs = Songs(songs), absent = absent.Count, missingKeys = absent.ToArray(), hidden, list = Info(list) };
            }
            if (op != "deviceEdit") throw new UserError("未知的本机歌单操作");
            var rows = a.Keys.Distinct().ToArray();
            int addedCount = 0;
            var key = a.Key;
            if (a.From is "create" or "rename")
            {
                var name = ValidName(a.Text);
                if (lists.Any(p => p != list && string.Equals(name, p.Name, StringComparison.OrdinalIgnoreCase)))
                    throw new UserError("已经有同名的本机歌单");
                if (a.From == "create")
                {
                    list = new DeviceList(Guid.NewGuid(), name, []);
                    lists.Add(list); key = DeviceKey(list);
                }
                else if (list != null) lists[lists.IndexOf(list)] = list with { Name = name };
            }
            if (list == null) throw new UserError("歌单已变化，请重新打开");
            if (a.From == "delete") lists.Remove(list);
            else if (a.From is "add" or "create")
            {
                var input = rows.Select(SongFor).ToList();
                if (input.Any(t => t.CloudOwnerId > 0 && t.CloudOwnerId != user)) throw new UserError("请先登录云盘所属账号");
                var changed = DevicePlaylistStore.Append(list, input);
                addedCount = changed.Songs.Count - list.Songs.Count;
                lists[lists.IndexOf(list)] = changed;
            }
            else if (a.From is "remove" or "move")
            {
                var songs = list.Songs.ToList();
                if (a.From == "remove")
                {
                    var remove = rows.ToHashSet();
                    songs.RemoveAll(row => Visible(row) && remove.Contains(Key(row.ToTrackItem())));
                }
                else
                {
                    var indices = Enumerable.Range(0, songs.Count).Where(i => Visible(songs[i])).ToArray();
                    var visible = indices.Select(i => songs[i]).ToList();
                    int old = visible.FindIndex(t => Key(t.ToTrackItem()) == a.Text);
                    if (old < 0 || a.Value < 0 || a.Value >= visible.Count || a.Value != Math.Truncate(a.Value) ||
                        !a.Keys.SequenceEqual(visible.Select(row => Key(row.ToTrackItem()))))
                        throw new UserError("列表顺序已变化，请重新打开后拖动");
                    var item = visible[old]; visible.RemoveAt(old); visible.Insert((int)a.Value, item);
                    for (int i = 0; i < indices.Length; i++) songs[indices[i]] = visible[i];
                }
                lists[lists.IndexOf(list)] = list with { Songs = songs };
            }
            else if (a.From != "rename") throw new UserError("未知的本机歌单操作");
            var after = new DeviceBook(1, lists);
            await deviceStore.Save(before, after); deviceBook = after; devicePreview = null;
            return new { key, added = addedCount, duplicates = rows.Length - addedCount };
        }
        catch (Exception ex) when (ex is IOException or InvalidDataException or System.Text.Json.JsonException)
        {
            deviceBook = null; devicePreview = null;
            throw new UserError("歌单文件已变化、不可读或目标已存在。原文件已保留，请刷新并重试");
        }
        finally { editing.Release(); }
    }
}
