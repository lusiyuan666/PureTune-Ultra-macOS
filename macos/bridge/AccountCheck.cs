using CloudLitePlayer.Models;
using CloudLitePlayer.Services;
using ManagedBass;

internal sealed partial class Core
{
    // Explicit account check. Only booleans leave the process, no account
    // identifiers, playlist names, signed URLs, credentials or lyric text.
    async Task<object> CheckAccess(bool useQQ)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(48));
        var ct = timeout.Token;
        async Task<T> Check<T>(Func<Task<T>> action, T fallback)
        {
            if (ct.IsCancellationRequested) return fallback;
            try { return await action(); }
            catch (Exception) { return fallback; } // Report each check independently, even on a timeout.
        }

        bool profile = await Check(async () => useQQ ? qq.HasCookie && await qq.LoadProfileAsync(ct) :
            (await net.RefreshUserProfileAsync(ct)).IsLoggedIn, false);
        bool playlists = false, listRead = false, daily = false, lyrics = false, decoded = false;
        bool likes = false, cloud = false;
        if (profile)
        {
            var mine = await Check(() => useQQ ? qq.GetUserPlaylistsAsync(ct) :
                net.GetUserPlaylistsAsync(net.CurrentUser.UserId, ct), new List<PlaylistItem>());
            playlists = mine.Count > 0;
            var songs = await Check(() => useQQ ? qq.GetDailyRecommendAsync(ct) :
                net.GetDailyRecommendSongsAsync(ct), new List<TrackItem>());
            daily = songs.Count > 0;
            foreach (var track in songs.Take(3))
            {
                if (!lyrics) lyrics = await Check(async () =>
                    (useQQ ? await qq.GetLyricsAsync(track.ExternalId, -track.Id, ct) :
                        await net.GetLyricsAsync(track.Id, ct)).Count > 0, false);
                if (!decoded) decoded = await Check(async () =>
                {
                    // Always validate the original provider. A playable offline copy must never
                    // hide an expired URL or allocate a temporary file for a network check.
                    var audio = await ResolveOnline(track, ct, match: false, refresh: true);
                    return await Task.Run(() => DecodeProbe(audio.Url), ct);
                }, false);
                if (decoded && lyrics) break;
            }
            foreach (var list in mine.OrderBy(p => p.TrackCount > 0 ? p.TrackCount : int.MaxValue).Take(2))
            {
                listRead = await Check(async () => (useQQ ?
                    await qq.GetPlaylistSongsAsync(list.ExternalId, list.ExternalKind, ct) :
                    await net.GetPlaylistTracksAsync(list.Id, ct)).Count > 0, false);
                if (listRead) break;
            }
            if (!useQQ)
            {
                likes = await Check(async () => await net.GetLikedSongIdsAsync(net.CurrentUser.UserId, ct) != null, false);
                cloud = await Check(async () =>
                {
                    // An authenticated empty page is also a valid response. Never enumerate the entire drive.
                    await using var pages = net.CloudPagesAsync(ct).GetAsyncEnumerator();
                    return await pages.MoveNextAsync();
                }, false);
            }
        }
        if (!useQQ) return new { profile, playlists, listRead, daily, lyrics, decoded, likes, cloud };
        return new { profile, playlists, listRead, daily, lyrics, decoded };
    }
    static bool DecodeProbe(string address)
    {
        if (!Bass.Init(0, 48000) && Bass.LastError != Errors.Already) return false;
        Bass.CurrentDevice = 0;
        if (PlaybackPreparation.IsQqCdnUrl(address)) address += "\r\nReferer: https://y.qq.com/\r\n";
        var handle = Bass.CreateStream(address, 0, BassFlags.Decode | BassFlags.Float, null, IntPtr.Zero);
        if (handle == 0) return false;
        try { return Bass.ChannelGetData(handle, new float[8192], 8192 * sizeof(float)) > 0; }
        finally { Bass.StreamFree(handle); }
    }
}
