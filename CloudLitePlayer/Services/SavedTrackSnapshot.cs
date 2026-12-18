using CloudLitePlayer.Models;

namespace CloudLitePlayer.Services;

public class SavedTrackSnapshot
{
    public bool IsImported { get; set; }
    public long Id { get; set; }
    public MusicSource Source { get; set; } = MusicSource.Netease;
    public string ExternalId { get; set; } = string.Empty;
    public string MediaMid { get; set; } = string.Empty;
    public int CueFrame {get;set;}=-1;
    public int CueEnd {get;set;}
    public string LocalFilePath { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public List<ArtistRef>? ArtistList { get; set; }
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
        Id = t.Id,
        Source = t.Source,
        IsImported = t.IsImported,
        ExternalId = t.ExternalId,
        MediaMid = t.MediaMid,
        LocalFilePath = t.LocalFilePath, CueFrame=t.CueFrame,CueEnd=t.CueEnd,
        Name = t.Name,
        ArtistList = t.ArtistList,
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

    public TrackItem ToTrackItem() => new()
    {
        Id = Id,
        Source = Source,
        IsImported = IsImported,
        ExternalId = ExternalId,
        MediaMid = MediaMid,
        LocalFilePath = LocalFilePath, CueFrame=CueFrame,CueEnd=CueEnd,
        Name = Name,
        ArtistList = ArtistList ?? [],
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
