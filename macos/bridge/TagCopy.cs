using CloudLitePlayer.Models;

internal sealed partial class Core
{
    // The destination is chosen through NSSavePanel. Write a fresh sibling,
    // verify the reopened tags, then move without overwriting any existing file.
    static void WriteTaggedCopy(TrackItem item, string output, string[] fields)
    {
        string input=item.LocalFilePath, ext=Path.GetExtension(input).ToLowerInvariant();
        if(!item.IsLocal || item.CueFrame>=0 || ext is not (".mp3" or ".flac" or ".m4a" or ".wav" or ".ogg" or ".aiff"))
            throw new UserError("此文件不支持编辑标签");
        if(fields.Length!=3 || fields.Any(x=>string.IsNullOrWhiteSpace(x)||x.Length>256||x.Any(char.IsControl)))
            throw new UserError("请填写标题、歌手与专辑，每项限 256 字");
        if(!Path.IsPathFullyQualified(output)||!Path.GetExtension(output).Equals(ext,StringComparison.OrdinalIgnoreCase)||File.Exists(output))
            throw new UserError("请保留原格式，并选择尚不存在的新文件名");
        var staging=Path.Combine(Path.GetDirectoryName(output)!,".pt-"+Guid.NewGuid().ToString("N")+ext);
        bool created=false;
        try
        {
            using(var src=File.OpenRead(input))
            using(var dst=new FileStream(staging,FileMode.CreateNew,FileAccess.Write,FileShare.None))
            {
                created=true;
                src.CopyTo(dst);
            }
            using(var f=TagLib.File.Create(staging))
            {
                f.Tag.Title=fields[0];
                f.Tag.Performers=[fields[1]];
                f.Tag.Album=fields[2];
                f.Save();
            }
            // TagLibSharp may append RIFF tags past the original chunk size.
            // Repair only the staged copy so other RIFF readers see the tags.
            if(ext==".wav")
            {
                using var wav=File.Open(staging,FileMode.Open,FileAccess.ReadWrite);
                using var writer=new BinaryWriter(wav);
                using var reader=new BinaryReader(wav);
                if(reader.ReadUInt32()!=0x46464952 || wav.Length-8>uint.MaxValue)
                    throw new UserError("不支持此 WAV 容器");
                writer.Write((uint)(wav.Length-8));
                writer.Flush();
            }
            using(var saved=TagLib.File.Create(staging))
                if(saved.Tag.Title!=fields[0] || saved.Tag.FirstPerformer!=fields[1] || saved.Tag.Album!=fields[2])
                    throw new UserError("副本标签校验失败，原文件未改动");
            var tags=CloudLitePlayer.Services.LocalMusicMetadataReader.TryRead(staging);
            if(tags==null || tags.Title!=fields[0] || tags.Artist!=fields[1] || tags.Album!=fields[2])
                throw new UserError("曲库无法识别新标签，未写入副本");
            File.Move(staging,output);
            created=false;
        }
        catch(TagLib.CorruptFileException){throw new UserError("文件标签损坏或格式不兼容");}
        catch(TagLib.UnsupportedFormatException){throw new UserError("此音频格式不支持写入标签");}
        finally{if(created) File.Delete(staging);}
    }
}
