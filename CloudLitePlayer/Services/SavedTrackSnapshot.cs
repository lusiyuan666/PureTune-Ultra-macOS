using CloudLitePlayer.Models;

namespace CloudLitePlayer.Services;

public class SavedTrackSnapshot
{
    // Only queue/resume snapshots persist the choice of playing from the offline list.
    // A song copied to a playlist must remain a normal platform reference.
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault)]
    public bool OfflineOnly { get; set; }

    internal static SavedTrackSnapshot FromPlayback(TrackItem song)
    {
        var snapshot = FromTrack(song);
        snapshot.OfflineOnly = song.OfflineOnly;
        return snapshot;
    }

    public bool IsImported { get; set; }
    public long Id { get; set; }
    public long CloudSongId { get; set; }
    public long CloudOwnerId { get; set; }
    public MusicSource Source { get; set; } = MusicSource.Netease;
    public string ExternalId { get; set; } = string.Empty;
    public string MediaMid { get; set; } = string.Empty;
    public int CueFrame { get; set; } = -1;
    public int CueEnd { get; set; }
    public List<ArtistRef>? ArtistList { get; set; }
    public string LocalFilePath { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Artists { get; set; } = string.Empty;
    public long PrimaryArtistId { get; set; }
    public string PrimaryArtistName { get; set; } = string.Empty;
    public string ExternalArtistId { get; set; } = string.Empty;
    public string ExternalAlbumId { get; set; } = string.Empty;
    public long AlbumId { get; set; }
    public string Album { get; set; } = string.Empty;
    public string CoverUrl { get; set; } = string.Empty;
    public long DurationMs { get; set; }
    public int Fee { get; set; }

    public static SavedTrackSnapshot FromTrack(TrackItem t) => new()
    {
        Id = t.Id, CloudSongId = t.CloudSongId, CloudOwnerId = t.CloudOwnerId,
        Source = t.Source,
        IsImported = t.IsImported,
        ExternalId = t.ExternalId,
        MediaMid = t.MediaMid,
        LocalFilePath = t.LocalReference,
        CueFrame = t.CueFrame, CueEnd = t.CueEnd, ArtistList = t.ArtistList,
        Name = t.Name,
        Artists = t.Artists,
        PrimaryArtistId = t.PrimaryArtistId,
        PrimaryArtistName = t.PrimaryArtistName,
        ExternalArtistId = t.ExternalArtistId,
        ExternalAlbumId = t.ExternalAlbumId,
        AlbumId = t.AlbumId,
        Album = t.Album,
        CoverUrl = t.CoverUrl,
        DurationMs = t.DurationMs,
        Fee = t.Fee
    };

    public TrackItem ToTrackItem() => ToTrackItem(false);

    internal TrackItem ToPlaybackTrack() => ToTrackItem(OfflineOnly);

    private TrackItem ToTrackItem(bool offlineOnly) => new()
    {
        OfflineOnly = offlineOnly,
        Id = Id, CloudSongId = CloudSongId, CloudOwnerId = CloudOwnerId,
        Source = Source,
        IsImported = IsImported,
        ExternalId = ExternalId,
        MediaMid = MediaMid,
        LocalFilePath = LocalFilePath,
        CueFrame = CueFrame, CueEnd = CueEnd, ArtistList = ArtistList ?? [],
        Name = Name,
        Artists = Artists,
        PrimaryArtistId = PrimaryArtistId,
        PrimaryArtistName = PrimaryArtistName,
        ExternalArtistId = ExternalArtistId,
        ExternalAlbumId = ExternalAlbumId,
        AlbumId = AlbumId,
        Album = Album,
        CoverUrl = CoverUrl,
        DurationMs = DurationMs,
        Fee = Fee
    };
}
