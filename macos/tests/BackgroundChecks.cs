using CloudLitePlayer.Models;
using CloudLitePlayer.Services;
using System.Text.Json;

internal static class BackgroundChecks
{
    public static async Task Run()
    {
        static void Must(bool ok, string label) { if (!ok) throw new Exception(label); }
        using var json = JsonDocument.Parse("""{"code":200,"comments":[{"commentId":123,"user":{"nickname":"甲"},"content":"&lt;晴天&gt;","beReplied":[{"content":"海风"}]},{"commentId":123,"content":"duplicate"}],"more":true}""");
        var page = SongComments.Parse(json.RootElement,false,1,0);
        Must(page.More && page.Latest.Single() is { Author:"甲", Text:"<晴天>", Quote:"海风" }, "Netease comments");
        using var qq = JsonDocument.Parse("""{"code":0,"topid":42,"hot_comment":{"commentlist":[{"commentid":"1","rootcommentcontent":"原文","middlecommentcontent":[{"replynick":"乙","subcommentcontent":"回复"}]}]},"comment":{"commentlist":[]}}""");
        Must(SongComments.Parse(qq.RootElement,true,42,0).Hot.Single() is { Author:"乙",Text:"回复",Quote:"原文" }, "QQ comments");
        try { SongComments.Parse(qq.RootElement,true,55,0); throw new Exception("Wrong song accepted"); }
        catch (InvalidDataException) { }
        using var api = MacNetwork.Client();
        Must(BackgroundAudioBuffer.Prepare("https://qq.com.invalid/song",api)==null &&
            BackgroundAudioBuffer.Prepare("file:///music/test",api)==null &&
            BackgroundAudioBuffer.Prepare("https://ws.stream.qqmusic.qq.com/test",api)!=null, "Untrusted URL");
        static bool Empty()=>!Directory.Exists(AppPaths.AudioTempDirectory) ||
            !Directory.EnumerateFiles(AppPaths.AudioTempDirectory,"background-*.tmp").Any();
        static Task<HttpResponseMessage> Response(byte[] data)=>Task.FromResult(new HttpResponseMessage {Content=new ByteArrayContent(data)});
        using var token=new CancellationTokenSource();
        token.Cancel();
        try { await BackgroundAudioBuffer.TryOpenAsync(_=>Response(new byte[5000]),token.Token); throw new Exception("Cancelled"); }
        catch (OperationCanceledException) { }
        Must(await BackgroundAudioBuffer.TryOpenAsync(_=>Response(new byte[5]),default)==null &&
             await BackgroundAudioBuffer.TryOpenAsync(_=>throw new IOException(),default)==null && Empty(),"Stream fallback");
        var wav = new byte[44+44100*4*5];
        using (var writer = new BinaryWriter(new MemoryStream(wav)))
        {
            writer.Write("RIFF"u8); writer.Write(wav.Length-8); writer.Write("WAVEfmt "u8);
            writer.Write(16); writer.Write((short)1);writer.Write((short)2);writer.Write(44100);
            writer.Write(44100*4);writer.Write((short)4);writer.Write((short)16);
            writer.Write("data"u8);writer.Write(wav.Length-44);
        }
        var file=Path.Combine(AppPaths.DataDirectory,"file.wav");
        File.WriteAllBytes(file,wav);
        using var player = new AudioPlayerService {Volume=0};
        var a = new TrackItem { Id=3,Name="A",DurationMs=5000 };
        var b = new TrackItem { Id=4,Name="B",DurationMs=5000 };
        player.SetQueueAndSelect([a,b],a);
        Must(await player.PlayUrlAsync(a,file,true),"Play first track");
        player.PreloadNextUrl(b,"https://invalid.invalid/unused",prepare:ct=>BackgroundAudioBuffer.TryOpenAsync(_=>Response(wav),ct));
        for(int i=0;i<50 && !player.HasPreloadedTrack(b);i++) await Task.Delay(40);
        Must(player.HasPreloadedTrack(b) && Empty(),"Preload and unlink");
        player.Seek(TimeSpan.FromSeconds(4));
        for(int i=0;i<90 && player.CurrentTrack!=b;i++) await Task.Delay(40);
        Must(player.CurrentTrack==b && player.IsPlaying,"Gapless transition");
        player.Seek(TimeSpan.FromSeconds(2));
        await Task.Delay(350);
        Must(player.ReadProgressPosition().TotalSeconds is >1.9 and <3.5 && Empty(),"Seek on unlinked audio");
        Console.WriteLine("PASS comment parsing, URL policy, cancellation, fallback, buffered gapless, seek and cleanup");
    }
}
