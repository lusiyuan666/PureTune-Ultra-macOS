using CloudLitePlayer.Models;
using CloudLitePlayer.Services;
using QRCoder;

internal sealed partial class Core
{
    // Both platforms may be present in one queue. Resolve saved profiles without
    // blocking the selected platform or replaying a lookup on a quick switch.
    Task<UserProfile>? netProfile;
    Task<bool>? qqProfile;
    long netProfileRevision, qqProfileRevision;
    Task<UserProfile> NetProfile()
    {
        if (netProfile is { IsCompleted:false } && netProfileRevision == net.SessionRevision) return netProfile;
        netProfileRevision = net.SessionRevision;
        return netProfile = ReadNetProfile();
    }
    async Task<UserProfile> ReadNetProfile()
    {
        var before = FreeEnabled;
        var user = await net.RefreshUserProfileAsync();
        if (!FreeEnabled || probe is { IsCurrent:false })
        {
            if (probe != null || comparison != null) ResetFree();
            if (autoTransfer) transfer?.Cancel();
        }
        else if (comparison?.Probe.IsCurrent == false) CloseComparison();
        if (before != FreeEnabled)
        {
            Changed();
            Event("listenAccount", FreeEnabled);
            if (player.IsPlaying && player.CurrentTrack is { } now && confirmed?.Cached != true)
                ObserveFree(now);
        }
        return user;
    }
    Task<bool> QqProfile()
    {
        if (qqProfile is { IsCompleted:false } && qqProfileRevision == qq.LoginGeneration) return qqProfile;
        qqProfileRevision = qq.LoginGeneration;
        return qqProfile = qq.LoadProfileAsync();
    }
    async Task OtherProfile(bool selectedQQ)
    {
        try
        {
            if (selectedQQ && net.HasAccountSession && !net.CurrentUser.MembershipKnown) await NetProfile();
            if (!selectedQQ && qq.HasCookie && !qq.ProfileSyncedThisSession) await QqProfile();
        }
        catch (Exception) { /* An unverified secondary profile never authorizes a reminder. */ }
    }

    CancellationTokenSource? versionLookup;
    async Task<object[]> FindLyricVersion(string text, bool useQQ)
    {
        versionLookup?.Cancel();
        using var lookup = versionLookup = new CancellationTokenSource(TimeSpan.FromSeconds(16));
        try
        {
            if (string.IsNullOrWhiteSpace(text)) return [];
            var songs = useQQ ? await qq.SearchSongsAsync(text, ct: lookup.Token)
                              : await net.SearchSongsAsync(text, ct: lookup.Token);
            lookup.Token.ThrowIfCancellationRequested();
            return Songs(songs);
        }
        finally { if (lookup == versionLookup) versionLookup = null; }
    }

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
    readonly SemaphoreSlim heartEdits=new(1,1);
    readonly int[] likeRevision=new int[2];
    bool CurrentLogin(int source,bool wechat) => loginRequest!=null && source==qrSource && wechat==qrWechat;
    int qrSource; bool qrWechat;
    MusicSource AlbumPlatform(string key) => albums.TryGetValue(key,out var album)?album.Source:SongFor(key).Source;
    CancellationTokenSource? lyricRequest, commentRequest;
    static bool Likes(PlaylistItem list) => list.IsMine && (list.Source == MusicSource.QQ
        ? list.ExternalKind == 201 || list.ExternalId == "liked" : list.ExternalKind == 5);
    object[] Lists(IEnumerable<PlaylistItem> items, string? account = null) => items.Select(p =>
    {
        var key = $"{(int)p.Source}/{p.Id}/{p.ExternalId}";
        if (p.IsMine && p.Id != 0 && !string.IsNullOrEmpty(account))
        {
            var owner = new PlaylistOwner(p.Source, account, p.Id);
            key += "/" + owner.Filename[..16];
            owners[key] = owner;
        }
        lists[key] = p;
        return new { key, p.Name, p.Source, cover = p.CoverUrl, p.PlayCountText, p.TrackCount, p.CreatorName,
            p.IsMine, p.ImportedCount, p.TotalTrackCount, bound = owners.ContainsKey(key), edit = PlaylistSongEditor.CanEdit(p), likes = Likes(p) };
    }).ToArray();
    object[] Albums(IEnumerable<AlbumItem> items) => items.Select(p =>
    {
        string key = $"album/{(int)p.Source}/{p.Id}/{p.ExternalId}";
        albums[key] = p;
        return new { key, p.Name, p.ArtistName, p.Source, cover = p.CoverUrl, p.YearText, album = true };
    }).ToArray();
    Task<List<TrackItem>> ReadList(PlaylistItem p, bool check = false, long song = 0) =>
        p.Source == MusicSource.QQ ? qq.GetPlaylistSongsAsync(p.ExternalId, p.ExternalKind, requireComplete: check, verifySongId: song)
            : check && Likes(p) ? net.ReadOwnedOrderAsync(p.Id, true, CancellationToken.None)
            : net.GetPlaylistTracksAsync(p.Id, requireComplete: check);
    object Lyrics(LocalLyrics result, TrackItem track, bool estimate) => new { result.Source, result.Timed, originalTiming = result.Lines.Any(l=>l.Words.Count>0),
        lines = LyricSweep.Create(result.Lines, track.DurationMs, estimate).Select(l => new { ms = l.Time.TotalMilliseconds, l.Text, l.Translation, l.Romanization, l.Words, l.IsCredit }) };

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
                    Color? ink = null;
                    var dominant = AlbumBackdrops.SampleArtwork(Convert.FromBase64String(a.Key), out ink);
                    var square = a.Keys.Length == 1 ? Convert.FromBase64String(a.Keys[0]) : null;
                    var image = square == null ? null : a.Source == 2 ? AlbumBackdrops.Classic(square)
                        : AlbumBackdrops.Create(square, a.Source == 0, a.Value == 1);
                    var scenePng = Thumbnail.EncodeBackdrop(image, a.Source == 2 ? 512 : 576);
                    return new { palette, surface, scenePng, dominant, ink };
                });
            case "tagCopy":
                var original=SongFor(a.Key);
                await Task.Run(()=>WriteTaggedCopy(original,a.To,a.Keys),ct);
                var copied=await library.ImportAsync([a.To],false);
                return copied.AddedCount==1;
            case "cue":
                var parsed=await Task.Run(()=>ParseCue(a.Text),ct);
                var cue=await library.AddCueAsync(parsed,ct);
                return new {cue.AddedCount,cue.DuplicateCount,cue.SkippedCount};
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
                else await library.RemoveTracks(a.Keys.Select(SongFor).Where(t => t.IsLocal));
                if (a.Flag) hearts.RemoveWhere(key => key.StartsWith("2-"));
                else foreach (var key in a.Keys) if (key.StartsWith("2-")) hearts.Remove(key);
                Save();
                return true;
            case "artRetryAllowed": return ReadFallback.Enabled;
            case "art":
                var localSong = SongFor(a.Key);
                if (!localSong.IsLocal) return null;
                await artGate.WaitAsync();
                try { return await Task.Run(() => Thumbnail.Read(localSong.CoverUrl, a.Value)); }
                finally { artGate.Release(); }
            case "reveal": return SongFor(a.Key).LocalFilePath;
            case "cancelComments":
                commentRequest?.Cancel();
                return null;
            case "comments":
                commentRequest?.Cancel();
                var song = SongFor(a.Key);
                if (song.IsLocal || a.Value != Math.Truncate(a.Value))
                    throw new ArgumentException("仅支持平台歌曲的评论");
                using (var request = new CancellationTokenSource(TimeSpan.FromSeconds(12)))
                {
                    commentRequest = request;
                    try { return await new SongComments(qq).ReadAsync(song, checked((int)a.Value), request.Token); }
                    finally { if (commentRequest == request) commentRequest = null; }
                }
            case "cancelMatch": versionLookup?.Cancel(); return true;
            case "matchSearch": return await FindLyricVersion(a.Text, q);
            case "lyricQuery": return LocalLyricsMatcher.Query(SongFor(a.Key));
            case "lyrics":
                var t = SongFor(a.Key);
                lyricRequest?.Cancel();
                lyricRequest?.Dispose();
                lyricRequest = new();
                ct = lyricRequest.Token;
                if (a.Text == "reset") matcher.Reset(t);
                if (a.To.Length > 0)
                {
                    var candidate = SongFor(a.To);
                    if (candidate.IsLocal) throw new UserError("请选择在线歌词");
                    var value = await matcher.FetchAsync(candidate, true, ct);
                    if (value.Lines.Count == 0 || !matcher.Save(t, value, ct)) throw new UserError("该版本没有可保存的歌词");
                }
                var sheet = await matcher.ResolveAsync(t, source, a.Flag, ct);
                ct.ThrowIfCancellationRequested();
                if (!a.Compact) return Lyrics(sheet, t, a.Value == 1);
                var length = t.DurationMs;
                // This projection only reads immutable lyric content. Do not hold up
                // pause, seek or switch commands while preparing large sheets.
                return await Task.Run(() => LyricPages.Encode(sheet, length, a.Value == 1, ct, a.EmitLyricPage), ct);
            case "checkAccess": return await CheckAccess(q);
            case "profile":
                _ = OtherProfile(q);
                if (q)
                {
                    if (qq.HasCookie && !qq.ProfileSyncedThisSession) await QqProfile();
                    return new { logged = qq.HasCookie && !qq.NeedsLogin, expired = qq.NeedsLogin, name = qq.Nickname, avatar = qq.AvatarUrl, badge = qq.NeedsLogin ? "请重新扫码" : qq.VipLabel };
                }
                var user = await NetProfile();
                return new { logged = user.IsLoggedIn, name = user.Nickname, avatar = user.AvatarUrl, badge = user.VipType > 0 ? "VIP" : "" };
            case "unlock":
                var keyBytes = Convert.FromBase64String(a.Text);
                if (keyBytes.Length != 32 || SessionFile.Key != null) throw new UserError("无法解锁账号");
                SessionFile.Key = keyBytes; OpenSnapshots();
                if (a.Flag)
                {
                    ResetAccount(MusicSource.Netease);
                    ResetAccount(MusicSource.QQ);
                    net.RestoreSavedSession();
                    qq.LoadCookie();
                }
                return true;
            case "qr":
                CancelLogin();
                qrSource=a.Source;qrWechat=a.Flag;
                loginRequest=new CancellationTokenSource(TimeSpan.FromMinutes(4));
                ct=loginRequest.Token;
                if (q) return a.Flag ? await qq.CreateWeChatLoginQrAsync(ct) : await qq.CreateLoginQrAsync(ct);
                var newKey = await net.CreateQrKeyAsync(ct);
                ct.ThrowIfCancellationRequested();
                qrKey=newKey;
                if (string.IsNullOrEmpty(qrKey)) throw new UserError("暂时无法获取二维码");
                using (var data = QRCodeGenerator.GenerateQrCode(NeteaseApiClient.GetQrLoginUrl(qrKey), QRCodeGenerator.ECCLevel.M))
                using (var png = new PngByteQRCode(data)) return png.GetGraphic(7);
            case "poll":
                if(!CurrentLogin(a.Source,a.Flag))throw new UserError("二维码已关闭，请重新扫码");
                ct=loginRequest!.Token;
                ct.ThrowIfCancellationRequested();
                if (q)
                {
                    var poll = a.Flag ? await qq.PollWeChatQrLoginAsync(ct) : await qq.PollQrLoginAsync(ct);
                    ct.ThrowIfCancellationRequested();
                    if (poll.Status == QqQrStatus.Success) ResetAccount(source);
                    return new { done = poll.Status == QqQrStatus.Success, failed = poll.Status is QqQrStatus.Expired or QqQrStatus.Failed, poll.Message };
                }
                var (code, message) = await net.CheckQrStatusAsync(qrKey ?? "",ct);
                ct.ThrowIfCancellationRequested();
                if (code == 803) ResetAccount(source);
                return new { done = code == 803, failed = code is 800 or 8821,
                    message = code == 802 ? "已扫码，请在手机上确认" : code == 800 ? "二维码已过期" : message };
            case "logout":
                CancelLogin();
                if (q) qq.ClearCookie(); else net.Logout();
                ResetAccount(source);
                return true;
            case "mine": return await Mine(source);
            case "destinations":
                var owned = await Mine(source);
                return new { logged = Account(source) != "", lists = owned };
            case "otherLikes": return await LoadLikes(source, true);
            case "pagePreview": return await PagePreview(source, a.Key);
            case "openList": return await OpenList(a.Key, false);
            case "syncOrder": return await OpenList(a.Key, true);
            case "exportLists": return await ExportLists(a.Text, a.Flag);
            case "previewLists": return await PreviewLists(a.Text);
            case "restoreLists": return await RestoreLists(a.Key, a.Flag);
            case "discover":
                return Lists(q ? await qq.GetRecommendPlaylistsAsync(14, (int)a.Value)
                    : a.Value == 0 ? await net.GetPersonalizedPlaylistsAsync() : await net.GetTopPlaylistsAsync(14, (int)a.Value - 14));
            case "charts": return Lists(await net.GetTopListsAsync());
            case "new": return Songs(q ? await qq.GetNewSongsAsync() : await net.GetPersonalizedNewSongsAsync(16));
            case "daily": return await Daily(source);
            case "dailyChart":
                if (!q) throw new UserError("请先切换到 QQ 音乐");
                return Songs(await qq.GetChartSongsAsync(26, 0, a.Flag ? 12 : 50));
            case "radio":
                if (q) return Songs(await qq.GetRadarSongsAsync(Math.Max(1,(int)a.Value)));
                if (a.Flag) return await Heartbeat();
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
            case "searchArtists":
                if (q) return Artists(await qq.SearchArtistsAsync(a.Text, null, 6, ct));
                return Artists((await net.GetSearchSuggestAsync(a.Text, ct)).Artists.Take(6));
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
                if(AlbumPlatform(a.Key)!=MusicSource.Netease)return false;
                var albumId=AlbumId(a.Key);
                return albumId>0 && (await net.GetCollectedAlbumsAsync()).Any(x=>x.Id==albumId);
            case "collect":
                return AlbumPlatform(a.Key)==MusicSource.Netease && net.CurrentUser.IsLoggedIn && AlbumId(a.Key)>0 && await net.ToggleCollectAlbumAsync(AlbumId(a.Key),a.Flag);
            case "album":
                if (albums.TryGetValue(a.Key, out var album))
                    return Songs(album.Source == MusicSource.QQ ? await qq.GetAlbumSongsAsync(album.ExternalId) : (await net.GetAlbumTracksAsync(album.Id)).Tracks);
                var track = SongFor(a.Key);
                if(track.Source==MusicSource.QQ && string.IsNullOrEmpty(track.ExternalAlbumId))throw new UserError("这首 QQ 歌曲没有可用的专辑编号");
                return Songs(track.Source == MusicSource.QQ ? await qq.GetAlbumSongsAsync(track.ExternalAlbumId) : (await net.GetAlbumTracksAsync(track.AlbumId)).Tracks);
            case "likes":
                if (a.Source == 2) return Songs((await library.LoadAsync()).Where(s => hearts.Contains(Key(s))));
                return await LoadLikes(source, false);
            case "heart":
                var h = SongFor(a.Key);
                await heartEdits.WaitAsync();
                try
                {
                    string userId=h.IsLocal?"":await EnsureAccount(h.Source);
                    if (!h.IsLocal && userId=="") throw new UserError("请先登录歌曲所属的音乐平台");
                    var stamp=h.IsLocal ? 0 : ++likeRevision[(int)h.Source];
                    bool ok = h.IsLocal || (h.Source == MusicSource.QQ ? await qq.SetSongLikedAsync(-h.Id, 0, a.Flag) : await net.ToggleLikeSongAsync(h.Id, a.Flag));
                    if(!h.IsLocal && (stamp!=likeRevision[(int)h.Source] || userId!=Account(h.Source)))throw new UserError("账号已变化，请刷新喜欢列表");
                    if (!ok) throw new UserError("未能更新喜欢状态，请确认登录后重试");
                    if (a.Flag) hearts.Add(HeartKey(h)); else hearts.Remove(HeartKey(h));
                    if (!h.IsLocal)
                    {
                        ++likeRevision[(int)h.Source];
                        foreach (var id in lists.Values.Where(l => l.Source == h.Source && Likes(l)).Select(p => p.Id).Distinct().ToArray())
                            _ = nativePages.Store(h.Source, userId, id, []);
                    }
                    Save(); Changed();
                    return a.Flag;
                }
                finally {heartEdits.Release();}
            case "create":
                if (!logged || string.IsNullOrWhiteSpace(a.Text)) return false;
                a.Text=ValidName(a.Text);
                return (q ? await qq.CreatePlaylistAsync(a.Text.Trim()) : await net.CreatePlaylistAsync(a.Text.Trim())) > 0;
            case "edit": return await EditList(a);
            case "reorder": return await Reorder(a);
            default: return await Playback(op, a);
        }
    }
}
