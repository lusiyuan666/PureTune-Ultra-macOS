using CloudLitePlayer.Models;
using CloudLitePlayer.Services;
using System.Text.Json;

// Only tests/cross.sh compiles this partial class. All provider calls are in memory.
internal sealed partial class Core
{
    Core(NeteaseApiClient mock) : this() { net.Dispose(); net = mock; }
    sealed class PendingSearch : HttpMessageHandler
    {
        public TaskCompletionSource Sent { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Sent.TrySetResult();
            await Task.Delay(Timeout.Infinite, token);
            throw new Exception("search continued after cancellation");
        }
    }
    sealed class StatusOnly : HttpMessageHandler
    {
        public int Count;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            if (request.Method != HttpMethod.Head || request.Content != null || request.Headers.Any() ||
                request.RequestUri?.AbsoluteUri is not ("https://music.163.com/" or "https://c.y.qq.com/"))
                throw new Exception("unexpected data in site check");
            Interlocked.Increment(ref Count);
            return Task.FromResult(new HttpResponseMessage(request.RequestUri.Host == "music.163.com" ?
                System.Net.HttpStatusCode.ProxyAuthenticationRequired : System.Net.HttpStatusCode.TooManyRequests));
        }
    }
    internal static async Task CheckMixedLists()
    {
        static void Must(bool condition, string name) { if (!condition) throw new Exception(name); }
        static string KeyOf(object item) => JsonSerializer.SerializeToElement(item, Json).GetProperty("key").GetString()!;
        var waiting = new PendingSearch();
        using (var picker = new Core(new NeteaseApiClient(waiting)))
        {
            var search = picker.FindLyricVersion("旧关键词", false);
            await waiting.Sent.Task.WaitAsync(TimeSpan.FromSeconds(5));
            await picker.Dispatch("cancelMatch", new Options());
            try { await search.WaitAsync(TimeSpan.FromSeconds(3)); throw new Exception("old version search completed"); }
            catch (OperationCanceledException) {}
            Must(picker.versionLookup == null,"search cancellation held state");
            Console.WriteLine("PASS edited or closed lyric query cancels in-flight HTTP and releases the pending selection");
        }
        var synthetic = new NeteaseListeningChecks.Reply {
            Item = NeteaseListeningChecks.Audio(128000, trial: new { start = 0, end = 30 })
        };
        using (var inspect = new Core(new NeteaseApiClient(synthetic)))
        {
            var user = inspect.net.CurrentUser;
            user.UserId = 9387961;
            user.MembershipKnown = true;
            inspect.settings.NeteaseFreeListenScope = FreeListenScope.Platform;
            var target = new TrackItem { Id = 71, Name = "测试歌名", Artists = "测试歌手", Fee = 0, DurationMs = 200000 };
            string recordingKey = KeyOf(inspect.Song(target));
            Must(inspect.CanInspect(target) && !inspect.Eligible(target), "manual vs automatic probe");
            Must(await inspect.InspectOnce(target) && inspect.probe == null && inspect.transfer == null, "ordinary manual probe inferred grant");
            var token = Guid.NewGuid().ToString();
            async Task<JsonElement> Act(string action) =>
                JsonSerializer.SerializeToElement(await inspect.CompareRecording(new Options { Key=recordingKey, From=token, Text=action }),Json);
            var first = await Act("open");
            Must(first.GetProperty("first").GetString()!.Contains("试听") && !first.GetProperty("canPlay").GetBoolean() &&
                first.GetProperty("canSchedule").GetBoolean(), "preview displayed as playable");
            Must((await Act("code")).GetBytesFromBase64().Take(4).SequenceEqual(new byte[]{137,80,78,71}),"missing page QR");
            var before = synthetic.Calls;
            await Act("focus"); await Act("return");
            Must(before==synthetic.Calls, "recheck without leaving");
            await Act("leave"); await Act("return"); await Act("return");
            Must(synthetic.Calls==before+1, "unexpected number of focus checks");
            var report = (await Act("copy")).GetString()!;
            Must(report.Contains("仅可试听") && !new[]{"测试歌名","测试歌手","9387961","https","00:30"}.Any(report.Contains),"report privacy");
            var later = await Act("later");
            Must(later.GetProperty("seconds").GetInt32() is 59 or 60, "timer not armed");
            await Act("timer"); await Act("cancel"); await Act("timer");
            Must(synthetic.Calls==before+1, "timer fired early or after cancellation");
            try { await Act("play"); throw new Exception("played a trial"); } catch(UserError) {}
            synthetic.Item=NeteaseListeningChecks.Audio(128000,id:72);
            var unknown=await Act("again");
            Must(!unknown.GetProperty("canSchedule").GetBoolean() &&
                (await Act("later")).GetProperty("armed").GetString()=="","unknown status armed a recheck");
            before=synthetic.Calls-1;
            user.UserId++;
            try { await Act("again"); throw new Exception("account change"); } catch(UserError) {}
            Must(inspect.comparison==null && synthetic.Calls==before+1, "changed account reused prior comparison");
            long ticks = 200;
            var delayed = new ReturnCheck();
            delayed.Arm(ticks,true);
            Must(!delayed.Take(ticks+59999,false) && delayed.Take(ticks+60000,false) && !delayed.Take(ticks+60001,false),"one-shot timer");
            delayed.Arm(ticks,true);
            Must(!delayed.Take(ticks+90001,false) && !delayed.Armed, "timer after sleep");
            user.VipType=1;
            Must(!inspect.CanInspect(target), "member opt-in leak");
            Console.WriteLine("PASS original inspection, no free rights inferred, two samples, return and timer gates, redaction, playback and account guards");
        }
        var handler = new StatusOnly();
        var sites = await CheckSites(handler);
        Must(handler.Count == 2 && sites.SequenceEqual(new[] { "代理需要认证", "服务器限流" }), "site check routing or status");
        Console.WriteLine("PASS two anonymous HEAD requests, proxy authentication and rate limit");
        using (var favorites=new Core(new NeteaseApiClient(new CrossChecks.PlaylistReply(kind:5))))
        {
            favorites.net.CurrentUser.UserId=45;
            var likes=new PlaylistItem{Id=17, IsMine=true, Name="喜欢", ExternalKind=5};
            favorites.Lists([likes],"45");
            await favorites.LoadLikes(MusicSource.Netease,false);
            Must(favorites.hearts.SetEquals(new[]{"0-1","0-2","0-3"}),"kind 5 favorites wrongly treated as ordinary playlist");
        }
        using (var broken=new Core(new NeteaseApiClient(new CrossChecks.PlaylistReply(kind:5,missingDetail:true))))
        {
            broken.net.CurrentUser.UserId=45;
            broken.hearts.Add("0-93");
            broken.Lists([new PlaylistItem{Id=17,IsMine=true,ExternalKind=5}],"45");
            try{await broken.LoadLikes(MusicSource.Netease,false);throw new Exception("incomplete favorite response accepted");}
            catch(InvalidDataException){}
            Must(broken.hearts.SetEquals(new[]{"0-93"}),"failed read cleared existing likes");
        }
        using (var partial = new Core(new NeteaseApiClient(new CrossChecks.PlaylistReply(missingDetail:true))))
        {
            partial.net.CurrentUser.UserId = 45;
            string incomplete = KeyOf(partial.Lists([new PlaylistItem{Id=17,IsMine=true}], "45").Single());
            var visible = JsonSerializer.SerializeToElement(await partial.OpenList(incomplete, false), Json);
            Must(visible.GetProperty("blocked").GetBoolean() && visible.GetProperty("songs").GetArrayLength() == 2 &&
                !partial.opened.ContainsKey(incomplete), "incomplete native list is display-only");
            Must(await partial.nativePages.Read(MusicSource.Netease, "45", 17) == null, "partial response overwrote preview");
            try { await partial.OpenList(incomplete, true); throw new Exception("restored partial native order"); }
            catch (InvalidDataException) { }
        }
        var temporary = new NativePages(Path.Combine(AppPaths.DataDirectory, "test-previews"));
        var one = new TrackItem { Id = 77, Name = "原平台", Artists = "甲" };
        await temporary.Store(MusicSource.Netease, "45", 0, [one]);
        await temporary.Store(MusicSource.Netease, "45", 17, [one]);
        await temporary.Store(MusicSource.QQ, "45", 17, [one]);
        await temporary.Store(MusicSource.Netease, "45", 18, [new() { Id = 77, IsImported = true }]);
        await temporary.Store(MusicSource.Netease, "45", 19, [new() { Id = 77, CloudSongId = 5 }]);
        temporary.ClearMemory();
        Must(await temporary.Read(MusicSource.Netease, "45", 0) is { Tracks.Length: 1 }, "daily disk preview lost");
        Must(await temporary.Read(MusicSource.Netease, "46", 17) == null &&
            await temporary.Read(MusicSource.Netease, "45", 18) == null &&
            await temporary.Read(MusicSource.Netease, "45", 19) == null &&
            await temporary.Read(MusicSource.Netease, "", 17) == null &&
            await temporary.Read(MusicSource.QQ, "45", 17) == null, "foreign preview accepted");
        await temporary.Store(MusicSource.Netease, "45", 17, []);
        temporary.ClearMemory();
        Must(await temporary.Read(MusicSource.Netease, "45", 17) == null, "confirmed empty list kept stale rows");
        var previewFile = Directory.GetFiles(Path.Combine(AppPaths.DataDirectory, "test-previews"), "*.json").Single();
        await File.WriteAllTextAsync(previewFile, "{");
        Must(await temporary.Read(MusicSource.Netease, "45", 0) == null, "corrupt preview accepted");
        Console.WriteLine("PASS account and platform scoped disk previews, empty and damaged cache, import and cloud exclusions");
        var server = new CrossChecks.PlaylistReply();
        using var core = new Core(new NeteaseApiClient(server));
        core.net.CurrentUser.UserId = 45;
        core.net.RequestPayloadObserver = (path, body) =>
        {
            if (path.EndsWith("/playlist/detail")) server.PlaylistId = body.GetProperty("id").GetInt64();
        };
        var mine = new PlaylistItem { Id = 17, IsMine = true, Name = "测试", ExternalKind = 0 };
        var list = KeyOf(core.Lists([mine], "45").Single());
        var other = KeyOf(core.Lists([new PlaylistItem { Id=18, IsMine=true, Name="目标" }], "45").Single());
        var q = new TrackItem { Id=-900, ExternalId="A", Source=MusicSource.QQ, Name="山谷", Artists="甲 / 乙",
            ArtistList=[new ArtistRef { Name="甲", ExternalId="a" }, new ArtistRef { Name="乙", ExternalId="b" }] };
        var song = KeyOf(core.Song(q));
        var privateCloud=KeyOf(core.Song(new TrackItem{Id=346,CloudSongId=573,CloudOwnerId=45}));
        try{await core.EditList(new Options{To=list,Keys=[privateCloud]});throw new Exception("cloud song written to provider");}
        catch(UserError){}
        Must(server.Writes==0,"private original invoked a remote write");
        await core.Dispatch("edit", new Options { To=list, Keys=[song] });
        await core.Dispatch("edit", new Options { To=list, Keys=[song] });
        await core.Dispatch("openList", new Options { Key=list });
        Must(core.opened[list].SequenceEqual(new[]{song,"0-1","0-2","0-3"}),"foreign duplicate or incorrect reading order");
        Must(core.SongFor(song).ArtistList[1].ExternalId=="b","second artist lost");
        await core.Dispatch("reorder", new Options { Key=list, Keys=core.opened[list], From=song, Value=2 });
        await core.Dispatch("openList", new Options { Key=list });
        Must(core.opened[list][2]==song && server.Writes==0,"local anchor reached cloud");
        await core.Dispatch("reorder", new Options { Key=list, Keys=core.opened[list], From="0-1", Value=3 });
        await core.Dispatch("syncOrder", new Options { Key=list });
        Must(core.opened[list].SequenceEqual(new[]{"0-2",song,"0-3","0-1"}) && server.Writes==1,"sync reordered or lost import");
        await core.Dispatch("edit", new Options { From=list, To=other, Keys=[song] });
        Must((await core.overlays.LoadAsync(core.Bound(list))).Length==0 &&
            (await core.overlays.LoadAsync(core.Bound(other))).Length==1 && server.Writes==1,"unexpected write");
        var file=Path.Combine(AppPaths.DataDirectory,"private-reference.wav");
        await File.WriteAllBytesAsync(file,[1,2,3]);
        var local = new TrackItem { Source=MusicSource.Local, Name="本地录音", LocalFilePath=file,
            Id=LocalMusicLibraryService.GetStableId(file) };
        var k = KeyOf(core.Song(local));
        await core.Dispatch("edit",new Options {To=other,Keys=[k]});
        await core.Dispatch("openList",new Options {Key=other});
        Must(core.opened[other].Contains(k),"local file missing");
        var previewRows = JsonSerializer.SerializeToElement(await core.PagePreview(MusicSource.Netease, other), Json);
        Must(previewRows.GetProperty("blocked").GetBoolean() && previewRows.GetProperty("songs").GetArrayLength() == 5,
            "preview must reattach current overlays without permitting edits");
        Must(await core.PagePreview(MusicSource.QQ, other) == null, "cross-account preview exposed shared page");
        var nativeOnly = await core.nativePages.Read(MusicSource.Netease, "45", 18);
        Must(nativeOnly?.Tracks.Length == 3 && nativeOnly.Tracks.All(t => !t.IsImported && t.Source == MusicSource.Netease),
            "local and imported metadata leaked into native cache");
        var backup=Path.Combine(AppPaths.DataDirectory,"test.json");
        await core.Dispatch("exportLists",new Options {Text=backup});
        Must(!File.ReadAllText(backup).Contains("private-reference"),"backup included private path");
        await core.Dispatch("edit",new Options {From=other,Keys=[song]});
        async Task<string> Preview(){
            var preview=await core.Dispatch("previewLists",new Options {Text=backup});
            var data=JsonSerializer.SerializeToElement(preview,Json);
            Must(data.GetProperty("skippedFiles").GetInt32()==1,"file not skipped");
            return data.GetProperty("ticket").GetString()!;
        }
        var ticket=await Preview();
        Must(ticket.Length==32,"missing restore token");
        await core.Dispatch("restoreLists",new Options {Key=ticket,Flag=false});
        Must((await core.overlays.LoadAsync(core.Bound(other))).Length==1,"cancel wrote");
        ticket=await Preview();
        await core.Dispatch("restoreLists",new Options {Key=ticket,Flag=true});
        Must((await core.overlays.LoadAsync(core.Bound(other))).Length==2,"confirmation failed");
        Must(await Preview()=="","duplicate restore");
        File.Delete(file);
        await core.Dispatch("openList",new Options {Key=other});
        await core.Dispatch("edit",new Options {From=other,Keys=[k]});
        Must(server.Writes==1,"local reference sent to cloud");
        Console.WriteLine("PASS local file, missing-file removal, private export, preview, cancel, restore and idempotence");
        core.net.CurrentUser.UserId=46;
        try { await core.Dispatch("edit", new Options { To=list, Keys=[song] }); throw new Exception("stale destination"); }
        catch (UserError) {}
        Console.WriteLine("PASS Mac bridge add, dedup, artist IDs, display order, reorder, recovery, move and account change");
    }
}
