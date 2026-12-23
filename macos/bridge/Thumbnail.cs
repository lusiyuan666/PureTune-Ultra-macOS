using System.Runtime.InteropServices;
using CloudLitePlayer.Services;

internal static class Thumbnail
{
    [DllImport("ptoutput")]
    static extern nint PTThumbnail([In] byte[] bytes, int count, int side, out nint result, out int length);
    [DllImport("ptoutput")]
    static extern nint PTBackdropPNG([In] byte[] bytes, int count, int side, out nint result, out int length);
    [DllImport("ptoutput")]
    static extern void PTReleaseThumbnail(nint image);

    internal static byte[]? Read(string cover, double requested)
    {
        var side = requested is 68 or 150 or 300 or 500 or 800 or 1200 ? (int)requested : 0;
        using var manual = LocalArtwork.Manual(cover);
        if (manual is { Length: > 0 and <= 16777216 })
        {
            var data = new byte[manual.Length];
            manual.ReadExactly(data);
            if (Scale(data, side) is { } custom) return custom;
        }
        foreach (var raw in LocalArtwork.ReadPictures(cover))
            if (Scale(raw, side) is { } image) return image;
        return null;
    }
    static byte[]? Scale(byte[] data, int side)
    {
        if (side == 0) return data;
        var handle = PTThumbnail(data, data.Length, side, out var ptr, out int len);
        return ReadResult(handle, ptr, len);
    }

    internal static byte[]? EncodeBackdrop(byte[]? pixels, int side)
    {
        if (pixels == null) return null;
        var handle = PTBackdropPNG(pixels, pixels.Length, side, out var ptr, out int len);
        return ReadResult(handle, ptr, len);
    }

    static byte[]? ReadResult(nint handle, nint ptr, int len)
    {
        if (handle == 0) return null;
        try
        {
            var result = new byte[len];
            Marshal.Copy(ptr, result, 0, len);
            return result;
        }
        finally { PTReleaseThumbnail(handle); }
    }
}
