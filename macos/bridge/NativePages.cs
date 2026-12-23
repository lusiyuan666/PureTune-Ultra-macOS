using System.Text.Json;
using CloudLitePlayer.Models;
using CloudLitePlayer.Services;

// Personal platform metadata only. Never restore a queue, a local file, credentials,
// cloud originals, an overlay or edit permissions from this disposable preview.
internal sealed class NativePages(string root)
{
    const int Limit = 16 * 1024 * 1024;
    const int DiskLimit = 96 * 1024 * 1024;
    internal sealed record Page(string Key, long Updated, SavedTrackSnapshot[] Tracks);
    readonly Dictionary<string, Page> recent = [];
    readonly SemaphoreSlim io = new(1);
    int generation;
    static string? Identity(MusicSource platform, string account, long playlist) =>
        Core.LibraryScope(platform, account) is { } scope ? $"{scope}-{playlist}" : null;
    static bool Valid(Page page, MusicSource platform, string key) =>
        page.Key == key && page.Updated > 0 && page.Tracks is { Length: > 0 and <= 20000 } &&
        page.Tracks.All(t => t != null && t.Source == platform && t.Id != 0 && !t.IsImported &&
            !t.OfflineOnly && t.CloudSongId == 0 && t.CloudOwnerId == 0 && t.LocalFilePath == "" &&
            t.Name != null && t.Artists != null && t.Album != null && t.CoverUrl != null &&
            t.ExternalId != null && t.MediaMid != null && t.ArtistList?.Contains(null!) != true);
    public void ClearMemory() { ++generation; recent.Clear(); }
    void Keep(Page page)
    {
        recent.Remove(page.Key);
        // Very large lists can be rehydrated from disk without retaining them while playing.
        if (page.Tracks.Length > 2500) return;
        while (recent.Count >= 3) recent.Remove(recent.Keys.First());
        recent[page.Key] = page;
    }
    public async Task<Page?> Read(MusicSource platform, string account, long playlist)
    {
        if (Identity(platform, account, playlist) is not { } key) return null;
        if (recent.TryGetValue(key, out var known)) return known;
        var stamp = generation;
        await io.WaitAsync();
        try
        {
            var page = await Task.Run(() =>
            {
                if (new DirectoryInfo(root).LinkTarget != null) return null;
                var file = new FileInfo(Path.Combine(root, key + ".json"));
                if (!file.Exists || file.LinkTarget != null || file.Length is <= 0 or > Limit) return null;
                using var stream = file.OpenRead();
                var saved = JsonSerializer.Deserialize<Page>(stream);
                return saved != null && Valid(saved, platform, key) ? saved : null;
            });
            if (page == null || generation != stamp) return null;
            Keep(page);
            return page;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { return null; }
        finally { io.Release(); }
    }
    public async Task Store(MusicSource platform, string account, long playlist, List<TrackItem> tracks)
    {
        if (Identity(platform, account, playlist) is not { } key || tracks.Count > 20000) return;
        if (tracks.Any(t => t.OfflineOnly || t.IsImported || t.Source != platform || t.CloudSongId != 0)) return;
        Page? page = tracks.Count == 0 ? null : new(key, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            tracks.Select(SavedTrackSnapshot.FromTrack).ToArray());
        if (page != null && !Valid(page, platform, key)) return;
        ++generation;
        if (page == null) recent.Remove(key); else Keep(page);
        await io.WaitAsync();
        try { await Task.Run(() => Write(key, page)); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { }
        finally { io.Release(); }
    }
    void Write(string key, Page? page)
    {
        var directory = Directory.CreateDirectory(root);
        if (directory.LinkTarget != null) return;
        var file = Path.Combine(root, key + ".json");
        if (page == null) { File.Delete(file); return; }
        var temp = file + "." + Guid.NewGuid().ToString("N");
        try
        {
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                JsonSerializer.Serialize(stream, page);
                if (stream.Length > Limit) { File.Delete(file); return; }
            }
            File.Move(temp, file, true);
        }
        finally { File.Delete(temp); }
        long bytes = 0;
        foreach (var entry in directory.EnumerateFiles("*.json")
            .Where(f => f.LinkTarget == null && System.Text.RegularExpressions.Regex.IsMatch(f.Name, @"^[0-9A-F]{32}--?\d+\.json$"))
            .OrderByDescending(f => f.LastWriteTimeUtc))
        {
            bytes += entry.Length;
            if (bytes > DiskLimit) entry.Delete();
        }
    }
}

internal sealed partial class Core
{
    readonly NativePages nativePages = new(Path.Combine(AppPaths.DataDirectory, "PlaylistPreviews"));
    long Session(MusicSource source) => source == MusicSource.QQ ? qq.LoginGeneration : net.SessionRevision;
    async Task<object?> PagePreview(MusicSource source, string key)
    {
        var user = Account(source);
        if (user == "") return null;
        var session = Session(source);
        PlaylistOwner? owner = key == "" ? null : Bound(key);
        if (owner != null && owner.Value.Platform != source) return null;
        var page = await nativePages.Read(source, user, owner?.Playlist ?? 0);
        if (page == null || user != Account(source) || session != Session(source)) return null;
        var native = page.Tracks.Select(t => t.ToTrackItem()).ToList();
        if (owner is { } id)
        {
            var snapshot = await overlays.LoadSnapshotAsync(id);
            if (id != Bound(key) || user != Account(source) || session != Session(source)) return null;
            native = ImportedTrack.Merge(CrossPlaylistStore.ApplyNativeOrder(native, snapshot.NativeOrder), snapshot.Rows);
        }
        return new { updated = page.Updated, songs = Songs(native), blocked = true };
    }
}
