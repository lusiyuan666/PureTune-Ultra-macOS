using CloudLitePlayer.Models;

internal static class ServiceChecks
{
    internal static TrackItem QqSong() => new()
    {
        Id = 321, Source = MusicSource.QQ, ExternalId = "demo1", MediaMid = "media1",
        Name = "测试曲目", Artists = "演示歌手", DurationMs = 200000, Fee = 1
    };

    internal static async Task Run()
    {
        SessionFile.Key = System.Security.Cryptography.RandomNumberGenerator.GetBytes(32);
        try
        {
            await UltraChecks.Run();
            await EarlySeekChecks.Run();
            await LyricCreditChecks.Run();
            await QQQualityChecks.RunAsync();
            await NeteaseListeningChecks.Run();
            await SongFileChecks.Run();
            await FreeSnapshotChecks.Run();
        }
        finally { SessionFile.Key = null; }
    }
}
