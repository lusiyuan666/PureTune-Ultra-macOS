using CloudLitePlayer.Models;
using System.Text.Json;

namespace CloudLitePlayer.Services;

public enum FreeListenScope { Off, Platform, Global }

// The queue owns the quality preferences. Keep this file independent of login data.
internal sealed class AppSettings
{
    public static string CurrentAppVersion => typeof(AppSettings).Assembly.GetName().Version!.ToString(3);
    public FreeListenScope NeteaseFreeListenScope { get; set; } = FreeListenScope.Platform;
    public bool ShowFreeListenCountdown { get; set; } = true;
    public bool NeteaseAutoOfflineCache { get; set; } = true;
    public bool FreeSnapshotAuto { get; set; } = true;
    public int FreeSnapshotLimitMb { get; set; } = FreeSnapshotStore.DefaultLimitMb;
    public int SongCacheLimitMb { get; set; } = 2048;
    public Dictionary<string, long> RecentSync { get; set; } = [];
    public HashSet<string> SourceLocks { get; set; } = [];
    public string BufferFolder { get; set; } = "";
    public string DownloadFolder { get; set; } = "";
    public string WatchedFolder { get; set; } = "";
    public bool DirectReadRetry { get; set; }
    [System.Text.Json.Serialization.JsonIgnore]
    public bool RetryForSession { get; set; }
    private AudioQuality _quality = AudioQuality.ExHigh, _qqQuality = AudioQuality.ExHigh;
    public AudioQuality Quality
    {
        get => _quality;
        set => _quality = value == AudioQuality.QqPremium || !Enum.IsDefined(value) ? AudioQuality.ExHigh : value;
    }
    public AudioQuality QQQuality
    {
        get => _qqQuality;
        set => _qqQuality = value.ForQqPreference();
    }

    private static readonly string FileName = Path.Combine(AppPaths.DataDirectory, "media-options.json");
    internal static AppSettings Read()
    {
        try
        {
            if (File.Exists(FileName) && new FileInfo(FileName).Length < 4 * 1024 * 1024 &&
                JsonSerializer.Deserialize<AppSettings>(File.ReadAllBytes(FileName)) is { } s)
            {
                if (!Enum.IsDefined(s.NeteaseFreeListenScope)) s.NeteaseFreeListenScope = FreeListenScope.Off;
                s.SourceLocks ??= []; s.RecentSync ??= [];
                s.SongCacheLimitMb = SongFileStore.Limit(s.SongCacheLimitMb);
                s.FreeSnapshotLimitMb = FreeSnapshotStore.Limit(s.FreeSnapshotLimitMb);
                s.WatchedFolder ??= ""; s.BufferFolder ??= ""; s.DownloadFolder ??= "";
                return s;
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException)
        { DiagnosticLogger.Warn("MediaSettings", e.GetType().Name); }
        return new();
    }

    internal void Apply()
    {
        ReadFallback.Enabled = DirectReadRetry || RetryForSession;
        BackgroundAudioBuffer.DirectoryOverride = Directory.Exists(BufferFolder) ? BufferFolder : "";
    }

    internal void Save()
    {
        File.WriteAllBytes(FileName + ".tmp", JsonSerializer.SerializeToUtf8Bytes(this));
        File.Move(FileName + ".tmp", FileName, true);
        Apply();
    }
}
