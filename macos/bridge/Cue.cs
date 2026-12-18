using System.Text;
using System.Text.RegularExpressions;
using CloudLitePlayer.Models;
using CloudLitePlayer.Services;

internal sealed partial class Core
{
    sealed class CueTrack(string file, int number)
    {
        public readonly string Path=file;
        public readonly int Number=number;
        public int Start=-1;
        public string Title="", Artist="";
    }
    static TrackItem[] ParseCue(string path)
    {
        if (!Path.GetExtension(path).Equals(".cue",StringComparison.OrdinalIgnoreCase)
            || new FileInfo(path).Length is 0 or >1048576) throw new UserError("无法读取此 CUE 文件");
        byte[] input=File.ReadAllBytes(path);
        string text;
        try { text=new UTF8Encoding(false,true).GetString(input); }
        catch(DecoderFallbackException){text=Encoding.GetEncoding(936).GetString(input);}
        string album=Path.GetFileNameWithoutExtension(path), artist="",file="";
        var tracks=new List<CueTrack>();
        var lengths=new Dictionary<string,long>();
        CueTrack? cur=null;
        foreach(string raw in text.TrimStart('\uFEFF').Split('\n'))
        {
            var fields=raw.Trim().Split([' ','\t'],2,StringSplitOptions.RemoveEmptyEntries);
            if(fields.Length!=2) continue;
            string value=fields[1].Trim().Trim('"');
            switch(fields[0].ToUpperInvariant())
            {
                case "FILE":
                    var m=Regex.Match(fields[1].Trim(),"^(?:\"([^\"]+)\"|([^\"]+))\\s+\\w+$");
                    var name=m.Groups[1].Success?m.Groups[1].Value:m.Groups[2].Value;
                    if(!m.Success || name.IndexOfAny(['/','\\',':','\0'])>=0 ||
                        !LocalMusicLibraryService.SupportedExtensions.Contains(Path.GetExtension(name),StringComparer.OrdinalIgnoreCase))
                        throw new UserError("CUE 仅支持同一文件夹中的音乐文件");
                    file=Path.Combine(Path.GetDirectoryName(path)!,name);
                    if(!File.Exists(file) || new FileInfo(file).LinkTarget!=null || lengths.ContainsKey(file))
                        throw new UserError("未找到对应音频，或音频名称重复");
                    if(lengths.Count>=99)throw new UserError("CUE 文件数量超过限制");
                    lengths[file]=LocalMusicMetadataReader.TryRead(file)?.DurationMs??0;
                    if(lengths[file]<=0)throw new UserError("无法确定原始音频时长");
                    cur=null;
                    break;
                case "TRACK":
                    var t=Regex.Match(value,@"^(\d{1,3})\s+AUDIO$",RegexOptions.IgnoreCase);
                    if(file.Length==0 || !t.Success || tracks.Count>=999)throw new UserError("无效音轨或暂不支持此类型");
                    cur=new(file,int.Parse(t.Groups[1].Value));
                    tracks.Add(cur);break;
                case "TITLE": if(cur==null)album=value;else cur.Title=value;break;
                case "PERFORMER": if(cur==null)artist=value;else cur.Artist=value;break;
                case "INDEX" when cur!=null:
                    var index=Regex.Match(value,@"^01\s+(\d{1,4}):([0-5]\d):([0-7]\d)$");
                    if(!index.Success)break;
                    int f=int.Parse(index.Groups[3].Value);
                    if(f>=75 || cur.Start!=-1)throw new UserError("无效或重复的 INDEX 01");
                    cur.Start=(int.Parse(index.Groups[1].Value)*60+int.Parse(index.Groups[2].Value))*75+f;
                    break;
            }
        }
        if(tracks.Count==0) throw new UserError("未找到音轨");
        return tracks.Select((row,i)=>{
            int end=i+1<tracks.Count && tracks[i+1].Path==row.Path?tracks[i+1].Start:0;
            long ms=end>0?(long)end*1000/75:lengths[row.Path];
            if(row.Start<0 || ms>lengths[row.Path] || ms<=(long)row.Start*1000/75 ||
                (i>0 && tracks[i-1].Path==row.Path && tracks[i-1].Start>=row.Start))
                throw new UserError("请检查音轨时间顺序与原曲时长");
            return new TrackItem{ LocalFilePath=row.Path, CueFrame=row.Start, CueEnd=end,
                Album=album,Artists=row.Artist.Length>0?row.Artist:artist,
                Name=row.Title.Length>0?row.Title:$"第 {row.Number} 轨",
                DurationMs=ms-(long)row.Start*1000/75,LocalTags=new(artist,"",1,row.Number) };
        }).ToArray();
    }
}

namespace CloudLitePlayer.Services
{
    public sealed partial class LocalMusicLibraryService
    {
        static string Identity(string file, int frame) => frame<0?file:file+"#cue:"+frame;
        internal async Task<LocalMusicImportResult> AddCueAsync(TrackItem[] rows,CancellationToken ct)
        {
            await _gate.WaitAsync(ct);
            try
            {
                await EnsureLoadedAsync(ct);
                var known=_entries.Select(e=>Identity(e.Path,e.CueFrame)).ToHashSet(StringComparer.OrdinalIgnoreCase);
                var next=new List<LibraryEntry>(_entries);
                foreach(var row in rows)
                    if(known.Add(Identity(row.LocalFilePath,row.CueFrame)))
                        next.Add(new(){Path=row.LocalFilePath,Name=row.Name,Artists=row.Artists,
                            Tags=row.LocalTags,Album=row.Album,DurationMs=row.DurationMs,CueFrame=row.CueFrame,CueEnd=row.CueEnd});
                int count=next.Count-_entries.Count;
                if(count>0){await SaveAsync(next,ct); _entries=next;}
                return new(Snapshot(next),count,rows.Length-count,0);
            }
            finally{_gate.Release();}
        }
        internal Task<IReadOnlyList<TrackItem>> RemoveTracks(IEnumerable<TrackItem> tracks) =>
            RemoveEntriesAsync(tracks.Select(t=>Identity(t.LocalFilePath,t.CueFrame)).ToHashSet(StringComparer.OrdinalIgnoreCase),default);
    }
}
