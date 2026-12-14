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
        bool profile = false, playlists = false, listRead = false, daily = false, lyrics = false, decoded = false;
        try
        {
            profile = useQQ ? qq.HasCookie && await qq.LoadProfileAsync(ct) :
                (await net.RefreshUserProfileAsync(ct)).IsLoggedIn;
            if (profile)
            {
                var mine = useQQ ? await qq.GetUserPlaylistsAsync(ct) : await net.GetUserPlaylistsAsync(net.CurrentUser.UserId, ct);
                playlists = mine.Count > 0;
                var songs = useQQ ? await qq.GetDailyRecommendAsync(ct) : await net.GetDailyRecommendSongsAsync(ct);
                daily = songs.Count > 0;
                foreach (var track in songs.Take(3))
                {
                    try
                    {
                        var audio = await Resolve(track, ct, match: false);
                        if (!lyrics) lyrics = (useQQ ? await qq.GetLyricsAsync(track.ExternalId, -track.Id, ct)
                            : await net.GetLyricsAsync(track.Id, ct)).Count > 0;
                        if (!decoded) decoded = await Task.Run(() => DecodeProbe(audio.Url), ct);
                        if (decoded && lyrics) break;
                    }
                    catch (Exception) when (!ct.IsCancellationRequested) { }
                }
                // Use a small populated list to exercise the detail request too.
                foreach (var list in mine.OrderBy(p => p.TrackCount > 0 ? p.TrackCount : int.MaxValue).Take(2))
                {
                    try
                    {
                        var items = useQQ ? await qq.GetPlaylistSongsAsync(list.ExternalId, list.ExternalKind, ct)
                            : await net.GetPlaylistTracksAsync(list.Id, ct);
                        if (items.Count > 0) { listRead = true; break; }
                    }
                    catch (Exception) when (!ct.IsCancellationRequested) { }
                }
            }
        }
        catch (Exception) { /* report each completed step, even when the request times out */ }
        return new { profile, playlists, listRead, daily, lyrics, decoded };
    }
    static bool DecodeProbe(string address)
    {
        if (!Bass.Init(0,48000) && Bass.LastError != Errors.Already) return false;
        Bass.CurrentDevice = 0;
        if (PlaybackPreparation.IsQqCdnUrl(address)) address += "\r\nReferer: https://y.qq.com/\r\n";
        var handle = Bass.CreateStream(address, 0, BassFlags.Decode | BassFlags.Float, null, IntPtr.Zero);
        if (handle == 0) return false;
        try { return Bass.ChannelGetData(handle, new float[8192], 8192 * sizeof(float)) > 0; }
        finally { Bass.StreamFree(handle); }
    }
}
