using CloudLitePlayer.Models;
using CloudLitePlayer.Services;

internal sealed partial class Core
{
    readonly CrossPlaylistStore overlays = new(Path.Combine(AppPaths.DataDirectory, "CrossPlatform"));
    readonly Dictionary<string, PlaylistOwner> owners = [];
    readonly Dictionary<string, string[]> opened = [];
    readonly Dictionary<MusicSource, Task<PlaylistItem[]>> fetching = [];
    readonly SemaphoreSlim editing = new(1);
    readonly HashSet<(MusicSource, string)> likesLoaded = [];
    string Account(MusicSource source) => source switch {
        MusicSource.QQ when !qq.NeedsLogin => qq.AccountId,
        MusicSource.Netease when net.CurrentUser.IsLoggedIn && net.CurrentUser.UserId > 0 => net.CurrentUser.UserId.ToString(),
        _ => ""
    };
    async Task<string> EnsureAccount(MusicSource source)
    {
        if (source == MusicSource.Netease && !net.CurrentUser.IsLoggedIn)
            await net.RefreshUserProfileAsync();
        return Account(source);
    }
    void ResetAccount(MusicSource source)
    {
        versionLookup?.Cancel();
        nativePages.ClearMemory();
        CancelListening(source);
        MediaAccountChanged(source);
        ++likeRevision[(int)source];
        if(source==MusicSource.Netease){ CancelCloud();heartbeat?.Cancel(); devicePreview=null; }
        recentRequest?.Cancel();
        Interlocked.Increment(ref backupEpoch);
        fetching.Remove(source);
        likesLoaded.RemoveWhere(x => x.Item1 == source);
        hearts.RemoveWhere(k => k.StartsWith((int)source + "-"));
        foreach (var key in lists.Where(p => p.Value.Source == source).Select(p => p.Key).ToArray())
        {
            owners.Remove(key);
            opened.Remove(key);
            lists.Remove(key);
        }
        InvalidateSources();
        if (source == MusicSource.Netease) Changed();
    }
    async Task<PlaylistItem[]> FetchOwned(MusicSource source, string user)
    {
        var result = source == MusicSource.QQ ? await qq.GetUserPlaylistsAsync()
            : await net.GetUserPlaylistsAsync(long.Parse(user));
        if (user != Account(source)) throw new UserError("账号已变化，请重新打开歌单");
        var saved = result.Where(p => p.Source == source).DistinctBy(p => p.Id).ToArray();
        foreach (var p in saved.Where(p => p.IsMine && p.Id != 0))
        {
            var owner = new PlaylistOwner(source, user, p.Id);
            try { p.ImportedCount = (await overlays.LoadAsync(owner)).Length; }
            catch (Exception) { /* Report damaged data when the affected list is opened. */ }
        }
        return saved;
    }
    async Task<object[]> Mine(MusicSource source)
    {
        var user = await EnsureAccount(source);
        if (user == "") return [];
        if (!fetching.TryGetValue(source, out var task)) fetching[source] = task = FetchOwned(source, user);
        try
        {
            var result = await task;
            if (user != Account(source) || (fetching.TryGetValue(source, out var current) && current != task))
                throw new UserError("账号已变化，请重试");
            return Lists(result, user);
        }
        finally { if (fetching.GetValueOrDefault(source) == task) fetching.Remove(source); }
    }
    PlaylistOwner Bound(string key)
    {
        if (!owners.TryGetValue(key, out var owner) || owner.User != Account(owner.Platform) ||
            !lists.TryGetValue(key, out var p) || !p.IsMine || owner.Platform != p.Source || owner.Playlist != p.Id)
            throw new UserError("账号或歌单已变化，请刷新后重试");
        return owner;
    }
    async Task<object> OpenList(string key, bool restore)
    {
        var p = lists[key];
        var owner = Bound(key);
        var likeStamp = likeRevision[(int)p.Source];
        long session = Session(p.Source);
        void Verify()
        {
            if (Bound(key) != owner || session != Session(p.Source))
                throw new UserError("账号已变化，请重新打开歌单");
        }
        if (restore && !await editing.WaitAsync(0)) throw new UserError("请等待歌单操作完成");
        try
        {
            bool complete = true;
            var cloud = restore || Likes(p) ? await ReadList(p, true) :
                p.Source == MusicSource.QQ ? await qq.GetPlaylistSongsAsync(p.ExternalId, p.ExternalKind, previewComplete: value => complete = value) :
                p.ExternalKind == 0 ? await net.BrowseOwnedAsync(p.Id, value => complete = value) : await ReadList(p);
            Verify();
            if (restore && (cloud.Any(t => t.Source != p.Source || t.Id == 0) ||
                cloud.DistinctBy(Key).Count() != cloud.Count)) throw new UserError("平台歌单不完整，保留原排序");
            CrossPlaylistStore.Snapshot snapshot;
            try { snapshot = await overlays.LoadSnapshotAsync(owner); }
            catch (Exception) when (!restore)
            {
                Notice("本机跨平台记录读取失败，仅显示平台歌曲，已停用排序");
                opened.Remove(key);
                return new { songs = Songs(cloud), blocked = true };
            }
            Verify();
            if (restore && snapshot.NativeOrder.Length > 0)
            {
                await overlays.OrderAsync(owner, snapshot.Rows, [], p.Name);
                snapshot = snapshot with { NativeOrder = [] };
            }
            Verify();
            var native = CrossPlaylistStore.ApplyNativeOrder(cloud, snapshot.NativeOrder);
            var all = ImportedTrack.Merge(native, snapshot.Rows);
            p.ImportedCount = snapshot.Rows.Length;
            if (Likes(p))
            {
                if (likeRevision[(int)p.Source] != likeStamp) throw new UserError("喜欢列表已变化，请刷新");
                SetLikes(p.Source, owner.User, cloud);
            }
            if (!complete)
            {
                opened.Remove(key);
                if (cloud.Count == 0) throw new UserError("平台暂未返回完整歌单，已保留上次记录");
                Notice("部分歌曲暂时无法获取，本次仅显示可用曲目，已停用歌单编辑");
                return new { songs = Songs(all), blocked = true, imported = p.ImportedCount };
            }
            opened[key] = all.Select(Key).ToArray();
            if (p.Source == MusicSource.QQ || Likes(p) || p.ExternalKind == 0)
                _ = nativePages.Store(p.Source, owner.User, p.Id, cloud);
            return new { songs = Songs(all), localOrder = snapshot.NativeOrder.Length > 0, imported = p.ImportedCount };
        }
        finally { if (restore) editing.Release(); }
    }
    void SetLikes(MusicSource source, string user, List<TrackItem> songs)
    {
        if (user == "" || user != Account(source)) throw new UserError("账号已变化");
        hearts.RemoveWhere(k => k.StartsWith((int)source + "-"));
        hearts.UnionWith(songs.Where(t => t.Source == source).Select(HeartKey));
        likesLoaded.Add((source, user));
    }
    async Task<object[]> Daily(MusicSource source)
    {
        var user = Account(source);
        if (user == "") return [];
        var stamp = Session(source);
        var songs = source == MusicSource.QQ ? await qq.GetDailyRecommendAsync() : await net.GetDailyRecommendSongsAsync();
        if (stamp != Session(source) || Account(source) != user) throw new UserError("账号已变化，请刷新每日推荐");
        if (songs.Count > 0) _ = nativePages.Store(source, user, 0, songs);
        return Songs(songs.Where(t => t.Source == source));
    }
    async Task<object> LoadLikes(MusicSource source, bool cached)
    {
        var user = await EnsureAccount(source);
        if (user == "") return cached ? null! : Array.Empty<object>();
        if (!cached || !likesLoaded.Contains((source, user)))
        {
            int beforeLikes=likeRevision[(int)source];
            List<TrackItem> songs;
            if (source == MusicSource.QQ) songs = await qq.GetPlaylistSongsAsync("liked", requireComplete:true);
            else
            {
                if(cached)
                {
                    var ids=await net.GetLikedSongIdsAsync(long.Parse(user));
                    if(ids==null)throw new UserError("暂未读到完整的喜欢列表，已保留原状态");
                    songs=ids.Select(id=>new TrackItem {Id=id, Source=source}).ToList();
                }
                else
                {
                    bool IsLike(KeyValuePair<string, PlaylistItem> item) => item.Value.Source == source &&
                        Likes(item.Value) && owners.GetValueOrDefault(item.Key).User == user;
                    if (!lists.Any(IsLike)) await Mine(source);
                    if (lists.FirstOrDefault(IsLike).Value is { } list) songs = await ReadList(list,true);
                    else
                    {
                        var ids=await net.GetLikedSongIdsAsync(long.Parse(user));
                        if (ids is not { Count: 0 }) throw new UserError("暂未读到完整的喜欢列表，已保留原状态");
                        songs=[];
                    }
                }
            }
            if(user!=Account(source) || beforeLikes!=likeRevision[(int)source])
                throw new UserError("喜欢列表已更新，请刷新");
            SetLikes(source, user, songs);
            if (!cached) return Songs(songs);
        }
        return hearts.Where(k => k.StartsWith((int)source + "-")).ToArray();
    }

    async Task<object> EditList(Options a)
    {
        if (!await editing.WaitAsync(0)) throw new UserError("请等待上一次歌单操作完成");
        try
        {
            var keys = a.Keys.Length > 0 ? a.Keys.Distinct().ToArray() : [a.Key];
            var requested = keys.Select(SongFor).ToArray();
            var selection = requested.Where(t=>t.CloudSongId==0 && (a.From!="" || !t.IsLocal || File.Exists(t.LocalFilePath)))
                .DistinctBy(DevicePlaylistStore.Key).ToArray();
            int skipped = keys.Length - selection.Length;
            if (selection.Length == 0) throw new UserError(requested.Any(t=>t.CloudSongId>0)
                ? "云盘原件仅可加入本机歌单" : "找不到本地歌曲，请重新定位");
            var from = a.From == "" ? null : lists[a.From];
            var to = a.To == "" ? null : lists[a.To];
            void Check()
            {
                if (from != null) Bound(a.From);
                if (to != null) Bound(a.To);
            }
            Check();
            if ((from == null && to == null) || a.From == a.To || selection.Any(t => t.Id == 0) ||
                (from != null && to != null && from.Source != to.Source))
                throw new UserError("请选择有效的歌单。跨平台歌曲请用「添加到歌单」");
            var target = to ?? from!;
            var native = selection.Where(t => t.Source == target.Source).ToArray();
            var foreign = selection.Where(t => t.Source != target.Source).ToArray();
            if (native.Length > 0 && ((from != null && !PlaylistSongEditor.CanEdit(from)) ||
                (to != null && !PlaylistSongEditor.CanEdit(to)))) throw new UserError("该歌单不支持平台曲目编辑");
            if (from != null && (!opened.TryGetValue(a.From, out var original) ||
                keys.Except(original).Any())) throw new UserError("原歌单已变化，请刷新重试");
            int count = 0;
            string message = "";
            if (foreign.Length > 0)
            {
                if (from != null)
                {
                    var rows = await overlays.LoadAsync(Bound(a.From));
                    if (foreign.Select(Key).Except(rows.Select(r => Key(r.Song.ToTrackItem()))).Any())
                        throw new UserError("原歌单已变化，请刷新重试");
                }
                var moved = foreign;
                if (to != null)
                {
                    var before = await overlays.LoadAsync(Bound(a.To));
                    var existing = before.Select(r => Key(r.Song.ToTrackItem())).ToHashSet();
                    moved = foreign.Where(t => !existing.Contains(Key(t))).ToArray();
                    if (moved.Length > 0)
                        to.ImportedCount = (await overlays.ChangeAsync(Bound(a.To), moved, false, to.Name)).Length;
                }
                if (from != null && moved.Length > 0)
                    from.ImportedCount = (await overlays.ChangeAsync(Bound(a.From), moved, true, from.Name)).Length;
                count = moved.Length;
                skipped += foreign.Length - moved.Length;
                if (to != null) opened.Remove(a.To);
                message = count == 0 ? "目标已有这首歌，原歌单未改动" :
                    to == null ? "已移除本机跨平台记录" : $"已{(from == null ? "添加" : "移动")}到「{to.Name}」· 仅本机";
            }
            foreach (var change in native)
            {
                Check();
                var editor = new PlaylistSongEditor(p => { Check(); return ReadList(p, true, change.Id); },
                    (p, song, add) => {
                        Check();
                        _ = nativePages.Store(p.Source, Account(p.Source), p.Id, []);
                        return p.Source == MusicSource.QQ ? qq.ChangePlaylistSongAsync(p, song, add) :
                            net.ChangePlaylistSongAsync(p.Id, song.Id, add);
                    }, (_, _) => {});
                message = await editor.EditAsync(change, from, to);
                if (editor.Confirmed) count++;
                else if (editor.Skipped) skipped++;
                else break;
            }
            return new { confirmed = count == keys.Length, count, skipped, message = keys.Length == 1 ? message :
                $"已确认 {count} / {keys.Length} 首" + (foreign.Length > 0 ? "，跨平台记录仅保存在本机" : "") };
        }
        finally { editing.Release(); }
    }

    async Task<object> Reorder(Options a)
    {
        if (!await editing.WaitAsync(0)) throw new UserError("正在保存上次排序");
        try
        {
            var owner = Bound(a.Key);
            var p = lists[a.Key];
            if (!opened.TryGetValue(a.Key, out var view) || !view.SequenceEqual(a.Keys) ||
                view.Distinct().Count() != view.Length || a.Value < 0 || a.Value >= view.Length || !view.Contains(a.From))
                throw new UserError("歌单已变化，请重新拖动");
            var songs = view.Select(SongFor).ToList();
            var before = songs.Where(t => t.Source == p.Source).Select(t => t.Id).ToArray();
            var song = SongFor(a.From);
            songs.RemoveAt(Array.IndexOf(view, a.From));
            songs.Insert((int)a.Value, song);
            var after = songs.Where(t => t.Source == p.Source).Select(t => t.Id).ToArray();
            var changed = !before.SequenceEqual(after);
            var cloud = changed && p.Source == MusicSource.Netease && PlaylistSongEditor.CanEdit(p);
            var rows = ImportedTrack.Capture(songs, p.Source);
            var snapshot = await overlays.LoadSnapshotAsync(owner);
            if (!snapshot.Rows.Select(r => (r.Song.Source,r.Song.Id)).ToHashSet()
                .SetEquals(rows.Select(r => (r.Song.Source,r.Song.Id)))) throw new UserError("跨平台歌曲有变化，请刷新");
            Bound(a.Key);
            if (cloud)
            {
                if (!await net.ReorderPlaylistAsync(p.Id, before, after))
                    throw new UserError("平台未确认顺序，已重新读取歌单");
                Bound(a.Key);
                _ = nativePages.Store(p.Source, owner.User, p.Id, songs.Where(t => t.Source == p.Source).ToList());
            }
            var local = changed && !cloud ? after : snapshot.NativeOrder;
            if (rows.Length > 0 || (changed && !cloud))
                await overlays.OrderAsync(owner, rows, local, p.Name);
            Bound(a.Key);
            opened[a.Key] = songs.Select(Key).ToArray();
            return new { cloud, localOrder = local.Length > 0 };
        }
        finally { editing.Release(); }
    }
}
