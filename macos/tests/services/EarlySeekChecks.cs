using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Net.Http;
using System.Reflection;
using System.Text;
using CloudLitePlayer.Models;
using CloudLitePlayer.Services;
internal static class EarlySeekChecks
{
    internal static async Task Run()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(40));
        var ct = deadline.Token;
        using var _player = new AudioPlayerService();
        void ApplyProgressRatio(double value,bool _) => _player.Seek(_player.Duration*value);
        var engine = (BassGaplessEngine)typeof(AudioPlayerService)
            .GetField("_engine", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(_player)!;
        _player.Volume = 0;
        _player.IsMuted = true;
        _player.PauseFadeMs = 0;
        _player.RestoreOutputPreference(false, null);
        byte[] audio = new byte[4600 * 417];
        for (int i = 0; i < audio.Length; i += 417)
        {
            audio[i] = 0xff;
            audio[i + 1] = 0xfb;
            audio[i + 2] = 0x90;
        }
        static void Require(bool ok, string message)
        {
            if (!ok) throw new InvalidOperationException("Early seek: " + message);
        }

        using var server = new TcpListener(IPAddress.Loopback, 0);
        server.Start();
        string url = $"http://127.0.0.1:{((IPEndPoint)server.LocalEndpoint).Port}/test.mp3";
        var old = new TrackItem { Source = MusicSource.Netease, Id = 3, Name = "Old", DurationMs = 21500 };
        var song = new TrackItem { Source = MusicSource.Netease, Id = 4, Name = "Next", DurationMs = 119890 };
        var later = new TrackItem { Source = MusicSource.Netease, Id = 5, Name = "Later", DurationMs = 119890 };
        async Task Serve(Task allowHeader, Task allowTail)
        {
            using var client = await server.AcceptTcpClientAsync(ct);
            using var stream = client.GetStream();
            using var reader = new StreamReader(stream, Encoding.ASCII, false, 1024, leaveOpen: true);
            while (await reader.ReadLineAsync(ct) is { Length: > 0 }) { }
            await allowHeader.WaitAsync(ct);
            string headers = $"HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: {audio.Length}\r\n" +
                "Accept-Ranges: none\r\nConnection: close\r\n\r\n";
            await stream.WriteAsync(Encoding.ASCII.GetBytes(headers), ct);
            await stream.WriteAsync(audio.AsMemory(0, 196608), ct);
            await allowTail.WaitAsync(ct);
            await stream.WriteAsync(audio.AsMemory(196608), ct);
        }

        foreach (string scenario in new[] { "resolving", "opening", "playing", "retarget", "pause", "switch" })
        {
            _player.StopImmediatelyForSwitch();
            _player.SetQueueAndSelect([old, song, later], old);
            using var request = CancellationTokenSource.CreateLinkedTokenSource(ct);

            _player.PreparePlayback(song, request.Token);
            Require(_player.CurrentTrack == song && _player.Duration.TotalSeconds > 118, "selection during resolution");
            var header = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var tail = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var producer = Serve(header.Task, tail.Task);
            if (scenario == "resolving") ApplyProgressRatio(0.74, true);
            var opening = _player.PlayUrlAsync(song, url, cancellationToken: request.Token);
            if (scenario is "playing" or "pause" or "switch")
            {
                header.SetResult();
                Require(await opening.WaitAsync(ct), "first frames");
                _player.FinishPreparingPlayback(request.Token);
            }
            if (scenario != "resolving") ApplyProgressRatio(0.74, true);
            header.TrySetResult();
            double before = engine.Position.TotalSeconds;
            if (scenario == "pause") _player.TogglePlayPause();
            for (int i = 0; i < 12; i++)
            {
                await Task.Delay(30, ct);
                if (scenario is "playing" or "pause" or "switch")
                    Require(_player.IsWaitingForSeek, "missing clock hold during " + scenario);
                Require(engine.Position.TotalSeconds <= before + 0.05, "decoder advanced during " + scenario);
                Require(Math.Abs(_player.ReadProgressPosition().TotalSeconds - 88.72) < 0.3, "UI lost requested time");
            }
            if (scenario == "retarget")
            {
                ApplyProgressRatio(0.053, true);
                // The 6 s point is already buffered. Do not wait for the abandoned 89 s target.
                Require(await opening.WaitAsync(TimeSpan.FromSeconds(3), ct), "retarget before tail");
                Require(Math.Abs(engine.Position.TotalSeconds - 6.35) < 0.6, "most recent request wins");
            }
            if (scenario == "switch")
            {
                _player.StopImmediatelyForSwitch();
                _player.SetQueueAndSelect([song, later], later);
                _player.PreparePlayback(later, request.Token);
            }
            tail.SetResult();
            try { await producer.WaitAsync(ct); }
            catch (IOException) when (scenario == "switch") { }
            Require(await opening.WaitAsync(ct), "open after tail");
            if (scenario == "switch")
            {
                await Task.Delay(210, ct);
                Require(_player.CurrentTrack == later && _player.Position == TimeSpan.Zero && !engine.IsPlaying,
                    "superseded seek never starts the next song");
            }
            else
            {
                for (int i = 0; i < 120 && _player.IsWaitingForSeek; i++) await Task.Delay(25, ct);
                Require(!_player.IsWaitingForSeek, "clock hold survived buffer completion");
                double expected = scenario == "retarget" ? 6.35 : 88.72;
                Require(Math.Abs(engine.Position.TotalSeconds - expected) < 0.9, "decoded target " + scenario);
                if (scenario == "pause")
                {
                    Require(!engine.IsPlaying && !_player.PlayWhenReady, "paused during network wait");
                    _player.TogglePlayPause();
                }
                await Task.Delay(370, ct);
                Require(engine.IsPlaying && engine.Position.TotalSeconds > expected + 0.1,
                    "decoder advances from requested position " + scenario);
            }
            _player.FinishPreparingPlayback(request.Token);

        }
        _player.StopImmediatelyForSwitch();
        Console.WriteLine("PASS muted loopback audio: resolving, opening, playing, retarget, pause/resume, switch");

        // Exercise an actual local decoder and the serialized queue, not just the catalogue.
        song.Fee = 0;
        var asset = new PublicSongFile(new Uri("https://example.invalid/silence.mp3"), ".mp3",
            audio.Length, song.DurationMs);
        var store = new SongFileStore(AppPaths.DataDirectory);
        await store.SaveAsync(song, asset, true, null, 256, (_, _) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(audio) }),
            () => true, null, ct);
        await Core.VerifyOfflinePlayback();
        Console.WriteLine("PASS offline queue restore, local seek, quality changes and cache removal");
    }
}

internal sealed partial class Core
{
    internal static async Task VerifyOfflinePlayback()
    {
        static void Must(bool ok, string reason){if(!ok)throw new Exception(reason);}
        using(var core=new Core())
        {
            core.player.Volume=0;
            var rows=(object[])await core.OfflineList();
            Must(rows.Length==1,"cache listing");
            var item=core.tracks.Values.Single(t=>t.OfflineOnly);
            core.player.SetQueueAndSelect([item],item);
            Must(await core.Play(item),"play offline");
            await core.Playback("seek",new(){Value=30});
            await core.Playback("quality",new(){Source=0,Value=6});
            Must(core.Position>29 && core.confirmed?.Cached==true,"offline quality change retained cached file");
        }
        using(var core=new Core())
        {
            var t=core.player.CurrentTrack!;
            Must(t.OfflineOnly && core.Position>29,"offline queue restart");
            string folder=core.songFiles.DefaultFolder;Directory.CreateDirectory(folder);
            string mine=Path.Combine(folder,"keep.wav"); File.WriteAllText(mine,"owned");
            await core.MediaCommand("clearOffline",new());
            Must(File.ReadAllText(mine)=="owned","clearing cache must retain downloads");
            try { await core.Resolve(t,default);throw new Exception("offline entry unexpectedly resolved"); }
            catch(UserError) { }
        }
        File.Delete(Path.Combine(AppPaths.DataDirectory,"queue.json"));
    }
}
