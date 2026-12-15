using CloudLitePlayer.Models;
using CloudLitePlayer.Services;
using System.Text.Json;

// Only tests/cross.sh compiles this partial class. All provider calls are in memory.
internal sealed partial class Core
{
    Core(NeteaseApiClient mock) : this() { net.Dispose(); net = mock; }
    internal static async Task CheckMixedLists()
    {
        static void Must(bool condition, string name) { if (!condition) throw new Exception(name); }
        static string KeyOf(object item) => JsonSerializer.SerializeToElement(item, Json).GetProperty("key").GetString()!;
        var server = new CrossChecks.PlaylistReply();
        using var core = new Core(new NeteaseApiClient(server));
        core.net.CurrentUser.UserId = 45;
        var mine = new PlaylistItem { Id = 17, IsMine = true, Name = "测试", ExternalKind = 0 };
        var list = KeyOf(core.Lists([mine], "45").Single());
        var other = KeyOf(core.Lists([new PlaylistItem { Id=18, IsMine=true, Name="目标" }], "45").Single());
        var q = new TrackItem { Id=-900, ExternalId="A", Source=MusicSource.QQ, Name="山谷", Artists="甲 / 乙",
            ArtistList=[new ArtistRef { Name="甲", ExternalId="a" }, new ArtistRef { Name="乙", ExternalId="b" }] };
        var song = KeyOf(core.Song(q));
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
