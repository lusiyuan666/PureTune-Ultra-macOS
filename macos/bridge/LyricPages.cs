using System.Buffers;
using System.Text;
using System.Text.Json;
using CloudLitePlayer.Services;

// Avoid cloning a graph of hundreds of thousands of word objects across both
// the Electron IPC boundary and the isolated preload world. Each page is plain
// JSON, never executable markup. See app/lyric-pages.mjs for the reader.
internal static class LyricPages
{
    const int PageSize = 256;

    public static object Encode(LocalLyrics sheet, long length, bool estimate, CancellationToken ct,
        Action<int, string>? emit = null)
    {
        var originalTiming = sheet.Timed;
        var lines = LyricSweep.Create(sheet.Lines, length, estimate);
        var pages = emit == null ? new List<string>() : null;
        int pageCount = 0;
        var buffer = new ArrayBufferWriter<byte>();
        for (int first = 0; first < lines.Count; first += PageSize)
        {
            ct.ThrowIfCancellationRequested();
            buffer.Clear();
            using var writer = new Utf8JsonWriter(buffer);
            writer.WriteStartArray();
            int end = Math.Min(lines.Count, first + PageSize);
            for (int i = first; i < end; i++)
            {
                var line = lines[i];
                writer.WriteStartArray();
                writer.WriteNumberValue(line.Time.TotalMilliseconds);
                writer.WriteStringValue(line.Text);
                writer.WriteStringValue(line.Translation);
                writer.WriteStringValue(line.Romanization);
                writer.WriteBooleanValue(line.IsCredit);
                foreach (var word in line.Words)
                {
                    writer.WriteNumberValue(word.Offset);
                    writer.WriteNumberValue(word.Length);
                    writer.WriteNumberValue(word.StartMs);
                    writer.WriteNumberValue(word.DurationMs);
                }
                writer.WriteEndArray();
            }
            writer.WriteEndArray();
            writer.Flush();
            var page = Encoding.UTF8.GetString(buffer.WrittenSpan);
            if (emit != null) emit(pageCount++, page);
            else pages!.Add(page);
        }
        ct.ThrowIfCancellationRequested();
        if (emit != null) return new { sheet.Source, timed = originalTiming, originalTiming, pageCount };
        return new { sheet.Source, timed = originalTiming, originalTiming, pages };
    }
}
