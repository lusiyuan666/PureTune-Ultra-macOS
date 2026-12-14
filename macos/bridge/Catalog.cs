using CloudLitePlayer.Models;
using CloudLitePlayer.Services;
using QRCoder;

internal sealed partial class Core
{
    readonly Dictionary<string,PlaylistItem> lists = new();
    readonly Dictionary<string,AlbumItem> albums = new();
    readonly Dictionary<string, ArtistSuggestion> artists = new();
    object[] Artists(IEnumerable<ArtistSuggestion> result) => result.Select(a => {
        var key = $"artist/{(int)a.Source}/{a.Id}/{a.ExternalId}";
        artists[key] = a;
        return new {key, a.Name, cover=a.AvatarUrl, a.Source};
    }).ToArray();
    ArtistSuggestion ArtistFor(string key) {
        if(artists.TryGetValue(key,out var person))return person;
        var parts=key.Split('~');
        var track=SongFor(parts[0]);
        var index=parts.Length>1 ? int.Parse(parts[1]) : 0;
        var ar=track.ArtistList.ElementAtOrDefault(index);
        return new ArtistSuggestion {Name=ar?.Name ?? track.PrimaryArtistName, Source=track.Source,
              Id=ar?.Id>0 ? ar.Id : track.PrimaryArtistId,
              ExternalId=!string.IsNullOrWhiteSpace(ar?.ExternalId)? ar.ExternalId : track.ExternalArtistId};
    }
    long AlbumId(string key) => albums.TryGetValue(key,out var item) ? item.Id : SongFor(key).AlbumId;
    readonly SemaphoreSlim artGate = new(3);
    string? qrKey;
    static bool Likes(PlaylistItem list) => list.IsMine && (list.Source == MusicSource.QQ
        ? list.ExternalKind == 201 || list.ExternalId == "liked" : list.ExternalKind == 5);
    object[] Lists(IEnumerable<PlaylistItem> items) => items.Select(p =>
    {
        var key = $"{(int)p.Source}/{p.Id}/{p.ExternalId}";
        lists[key] = p;
        return new { key, p.Name, p.Source, cover = p.CoverUrl, p.PlayCountText, p.TrackCount, p.CreatorName,
            p.IsMine, edit = PlaylistSongEditor.CanEdit(p), likes = Likes(p) };
    }).ToArray();
    object[] Albums(IEnumerable<AlbumItem> items) => items.Select(p =>
    {
        string key = $"album/{(int)p.Source}/{p.Id}/{p.ExternalId}";
        albums[key] = p;
        return new { key, p.Name, p.ArtistName, cover = p.CoverUrl, p.YearText, album = true };
    }).ToArray();
    Task<List<TrackItem>> ReadList(PlaylistItem p, bool check = false, long song = 0) =>
        p.Source == MusicSource.QQ ? qq.GetPlaylistSongsAsync(p.ExternalId, p.ExternalKind, requireComplete: check, verifySongId: song)
            : net.GetPlaylistTracksAsync(p.Id, requireComplete: check);
    object Lyrics(LocalLyrics result, TrackItem track, bool estimate) => new { result.Source, result.Timed,
        lines = LyricSweep.Create(result.Lines, track.DurationMs, estimate).Select(l => new { ms = l.Time.TotalMilliseconds, l.Text, l.Translation, l.Romanization, l.Words }) };

    async Task<object?> Dispatch(string op, Options a)
    {
        bool q = a.Source == 1;
        var source = q ? MusicSource.QQ : MusicSource.Netease;
        bool logged = q ? qq.HasCookie : net.CurrentUser.IsLoggedIn;
        var ct = CancellationToken.None;
        switch (op)
        {
            case "ambient":
                return await Task.Run(() => {
                    var palette = ColorExtractor.Extract(Convert.FromBase64String(a.From));
                    var pixels = Convert.FromBase64String(a.Text);
                    var surface = LiquidGlassService.GenerateSurface(pixels, palette, a.Flag, a.To);
                    return new { palette, surface };
                });
            case "import":
                var added = await library.ImportAsync(a.Keys, true);
                return new { added.AddedCount, added.DuplicateCount, added.SkippedCount,
                    keys = added.Tracks.Where(t => a.Keys.Contains(t.LocalFilePath, StringComparer.OrdinalIgnoreCase)).Select(Key) };
            case "local":
                var local = await library.LoadTaggedAsync(ct);
                var songs = Songs(local);
                if (a.Value == 0) return new { songs };
                var groups = await Task.Run(() => LocalMusicCatalog.Build(local, a.Value == 1 ? LocalSection.Albums : LocalSection.Artists, ct));
                return new { songs, groups = groups.Select(g => new { g.Name, g.Subtitle, g.Detail, keys = g.Songs.Select(Key) }) };
            case "forget":
                if (a.Flag) await library.ClearAsync();
                else await library.RemoveManyAsync(a.Keys.Select(SongFor).Where(t => t.IsLocal).Select(t => t.LocalFilePath));
                if (a.Flag) hearts.RemoveWhere(key => key.StartsWith("2-"));
                else foreach (var key in a.Keys) if (key.StartsWith("2-")) hearts.Remove(key);
                Save();
                return true;
            case "art":
                var localSong = SongFor(a.Key);
                if (!localSong.IsLocal) return null;
                await artGate.WaitAsync();
                try { return await Task.Run(() => LocalArtwork.ReadPictures(localSong.CoverUrl).FirstOrDefault()); }
                finally { artGate.Release(); }
            case "reveal": return SongFor(a.Key).LocalFilePath;
            case "lyrics":
                var t = SongFor(a.Key);
                if (t.IsLocal)
                {
                    if (a.Text == "reset") matcher.Reset(t);
                    if (a.To.Length > 0)
                    {
                        var value = await matcher.FetchAsync(SongFor(a.To), true, ct);
                        if (value.Lines.Count == 0 || !matcher.Save(t, value, ct)) throw new UserError("该版本没有可保存的歌词");
                    }
                    return Lyrics(await matcher.ResolveAsync(t, source, a.Flag, ct), t, a.Value == 1);
                }
                var lines = t.Source == MusicSource.QQ ? await qq.GetLyricsAsync(t.ExternalId, -t.Id) : await net.GetLyricsAsync(t.Id);
                return Lyrics(new(lines, t.Source == MusicSource.QQ ? "QQ 音乐" : "网易云音乐"), t, a.Value == 1);
            case "checkAccess": return await CheckAccess(q);
            case "profile":
                if (q)
                {
                    if (qq.HasCookie && !qq.ProfileSyncedThisSession) await qq.LoadProfileAsync();
                    return new { logged = qq.HasCookie, name = qq.Nickname, avatar = qq.AvatarUrl, badge = qq.VipLabel };
                }
                var user = await net.RefreshUserProfileAsync();
                return new { logged = user.IsLoggedIn, name = user.Nickname, avatar = user.AvatarUrl, badge = user.VipType > 0 ? "VIP" : "" };
            case "unlock": SessionFile.Key = Convert.FromBase64String(a.Text); return true;
            case "qr":
                if (q) return a.Flag ? await qq.CreateWeChatLoginQrAsync() : await qq.CreateLoginQrAsync();
                qrKey = await net.CreateQrKeyAsync();
                if (string.IsNullOrEmpty(qrKey)) throw new UserError("暂时无法获取二维码");
                using (var data = QRCodeGenerator.GenerateQrCode(NeteaseApiClient.GetQrLoginUrl(qrKey), QRCodeGenerator.ECCLevel.M))
                using (var png = new PngByteQRCode(data)) return png.GetGraphic(7);
            case "poll":
                if (q)
                {
                    var poll = a.Flag ? await qq.PollWeChatQrLoginAsync() : await qq.PollQrLoginAsync();
                    return new { done = poll.Status == QqQrStatus.Success, failed = poll.Status is QqQrStatus.Expired or QqQrStatus.Failed, poll.Message };
                }
                var (code, message) = await net.CheckQrStatusAsync(qrKey ?? "");
                return new { done = code == 803, failed = code is 800 or 8821,
                    message = code == 802 ? "已扫码，请在手机上确认" : code == 800 ? "二维码已过期" : message };
            case "logout":
                if (q) qq.ClearCookie(); else net.Logout();
                hearts.RemoveWhere(k => k.StartsWith(a.Source + "-"));
                foreach (var key in lists.Where(p => p.Value.Source == source).Select(p => p.Key).ToArray()) lists.Remove(key);
                player.InvalidatePreload();
                return true;
            case "mine":
                if (!logged) return Array.Empty<object>();
                return Lists(q ? await qq.GetUserPlaylistsAsync() : await net.GetUserPlaylistsAsync(net.CurrentUser.UserId));
            case "discover":
                return Lists(q ? await qq.GetRecommendPlaylistsAsync(14, (int)a.Value)
                    : a.Value == 0 ? await net.GetPersonalizedPlaylistsAsync() : await net.GetTopPlaylistsAsync(14, (int)a.Value - 14));
            case "charts": return Lists(await net.GetTopListsAsync());
            case "new": return Songs(q ? await qq.GetNewSongsAsync() : await net.GetPersonalizedNewSongsAsync(16));
            case "daily": return Songs(q ? await qq.GetDailyRecommendAsync() : await net.GetDailyRecommendSongsAsync());
            case "radio":
                if (q) return Songs(await qq.GetRadarSongsAsync(Math.Max(1,(int)a.Value)));
                if (a.Flag && player.CurrentTrack is { Source: MusicSource.Netease } now &&
                    lists.Values.FirstOrDefault(p => p.Source == source && Likes(p)) is { } fav)
                    return Songs(await net.GetHeartbeatListAsync(now.Id, fav.Id));
                return Songs(await net.GetPersonalFmAsync());
            case "cloud": return Songs((await net.GetCloudDiskTracksAsync()).Tracks);
            case "collection": return Albums(q ? await qq.GetCollectedAlbumsAsync() : await net.GetCollectedAlbumsAsync());
            case "rank":
                if (q) return Songs((await qq.GetListenRankAsync()).Select(r => r.Track));
                return Songs((await net.GetListenRankAsync(week: a.Flag)).Select(r => r.Track));
            case "stats":
                if (!logged) return null;
                if(q) {
                    var stat = await qq.GetListeningStatAsync();
                    return new {stat, friends=await qq.GetFriendRankAsync()};
                }
                var summary=await net.GetListenStatsAsync();
                return new {summary.Level, summary.ListenSongs};
            case "suggest":
                if(string.IsNullOrWhiteSpace(a.Text))return null;
                if(q){
                    var hits=await qq.SearchSongsAsync(a.Text);
                    var performers=await qq.SearchArtistsAsync(a.Text,hits,4);
                    return new {artists=Artists(performers),songs=Songs(hits.Take(5)),keywords=Array.Empty<string>()};
                }
                var suggest=await net.GetSearchSuggestAsync(a.Text);
                return new {artists=Artists(suggest.Artists.Take(5)),songs=Songs(suggest.Songs.Take(5)),suggest.Keywords};
            case "search":
                if (a.Text.Trim().Length == 0) return Array.Empty<object>();
                return Songs(q ? await qq.SearchSongsAsync(a.Text) : await net.SearchSongsAsync(a.Text));
            case "list": return Songs(await ReadList(lists[a.Key]));
            case "artist":
                var ar=ArtistFor(a.Key);
                if (ar.Source == MusicSource.QQ)
                {
                    var info = await qq.GetArtistInfoAsync(ar.ExternalId);
                    if (info == null) throw new UserError("暂无该歌手资料");
                    return new { name = info.Name, cover = info.AvatarUrl, info.IsFollowed, info.Brief, info.Fans, songs = Songs(info.HotSongs),
                        albums = Albums(await qq.GetArtistAlbumsAsync(ar.ExternalId,100)) };
                }
                var artist = await net.GetArtistDetailAsync(ar.Id, ar.Name);
                ar.Id=artist.ArtistId>0 ? artist.ArtistId:ar.Id;
                artists[a.Key]=ar;
                return new { name = artist.Name, cover = artist.AvatarUrl, artist.IsFollowed, brief=artist.BriefDesc, songs = Songs(artist.HotSongs),
                    albums = Albums(await net.GetArtistAlbumsAsync(ar.Id,100)) };
            case "bio":
                var person=ArtistFor(a.Key);
                return person.Source==MusicSource.QQ?a.Text:await net.GetArtistFullDescAsync(person.Id,a.Text);
            case "follow":
                var item = ArtistFor(a.Key);
                return item.Source == MusicSource.QQ ? await qq.SetArtistFollowedAsync(item.ExternalId, a.Flag)
                    : await net.ToggleFollowArtistAsync(item.Id, a.Flag);
            case "albumSaved":
                var albumId=AlbumId(a.Key);
                return albumId>0 && (await net.GetCollectedAlbumsAsync()).Any(x=>x.Id==albumId);
            case "collect":
                return !q && logged && AlbumId(a.Key)>0 && await net.ToggleCollectAlbumAsync(AlbumId(a.Key),a.Flag);
            case "album":
                if (albums.TryGetValue(a.Key, out var album))
                    return Songs(album.Source == MusicSource.QQ ? await qq.GetAlbumSongsAsync(album.ExternalId) : (await net.GetAlbumTracksAsync(album.Id)).Tracks);
                var track = SongFor(a.Key);
                return Songs(track.Source == MusicSource.QQ ? await qq.GetAlbumSongsAsync(track.ExternalAlbumId) : (await net.GetAlbumTracksAsync(track.AlbumId)).Tracks);
            case "likes":
                if (a.Source == 2) return Songs((await library.LoadAsync()).Where(s => hearts.Contains(Key(s))));
                if (!logged) return Array.Empty<object>();
                var liked = q ? await qq.GetPlaylistSongsAsync("liked") :
                    lists.Values.FirstOrDefault(p => p.Source == source && Likes(p)) is { } list ? await ReadList(list) : [];
                hearts.RemoveWhere(k => k.StartsWith(a.Source + "-"));
                hearts.UnionWith(liked.Select(Key));
                return Songs(liked);
            case "heart":
                var h = SongFor(a.Key);
                bool ok = h.IsLocal || (h.Source == MusicSource.QQ ? await qq.SetSongLikedAsync(-h.Id, 0, a.Flag) : await net.ToggleLikeSongAsync(h.Id, a.Flag));
                if (!ok) throw new UserError("未能更新喜欢状态，请确认登录后重试");
                if (a.Flag) hearts.Add(a.Key); else hearts.Remove(a.Key);
                Save();
                return a.Flag;
            case "create":
                if (!logged || string.IsNullOrWhiteSpace(a.Text)) return false;
                return (q ? await qq.CreatePlaylistAsync(a.Text.Trim()) : await net.CreatePlaylistAsync(a.Text.Trim())) > 0;
            case "edit":
                var change = SongFor(a.Key);
                var editor = new PlaylistSongEditor(p => ReadList(p, true, change.Id), (p, s, add) => p.Source == MusicSource.QQ
                    ? qq.ChangePlaylistSongAsync(p, s, add) : net.ChangePlaylistSongAsync(p.Id, s.Id, add), (_, _) => {});
                string result = await editor.EditAsync(change, a.From == "" ? null : lists[a.From], a.To == "" ? null : lists[a.To]);
                return new { editor.Confirmed, message = result };
            case "reorder":
                var pl = lists[a.Key];
                if (pl.Source != MusicSource.Netease || !PlaylistSongEditor.CanEdit(pl)) return false;
                var before = a.Keys.Select(k => SongFor(k).Id).ToList();
                var after = before.ToList();
                long moving = SongFor(a.From).Id;
                if (!after.Remove(moving)) return false;
                after.Insert((int)a.Value, moving);
                return await net.ReorderPlaylistAsync(pl.Id, before.ToArray(), after.ToArray());
            default: return await Playback(op, a);
        }
    }
}
