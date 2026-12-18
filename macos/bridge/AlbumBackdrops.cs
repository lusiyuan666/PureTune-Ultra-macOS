using System.Buffers;
using System.Numerics;
using CloudLitePlayer.Models;

namespace CloudLitePlayer.Services;

// Windows backdrop math, executed off the dispatcher, one requested texture per artwork.
internal static class AlbumBackdrops
{
    private const int Side = 256;
    private const int Output = 576;
    public static byte[]? Create(byte[] input, bool soft, bool light)
    {
        if (input.Length != Side*Side*4) return null;
        const int count = Side * Side;
        var pixels = ArrayPool<Vector3>.Shared.Rent(count);
        var scratch = ArrayPool<Vector3>.Shared.Rent(count);
        var bytes = ArrayPool<byte>.Shared.Rent(Output * Output * 4);
        try
        {
            for (int i=0; i<count; ++i)
                pixels[i] = new Vector3(input[4*i], input[4*i+1], input[4*i+2]);

            // The narrow blur preserves the album composition. Additional passes
            // soften it into the classic colour field. No intermediate byte casts.
            Blur(pixels, scratch, 4);
            if (soft)
            {
                Blur(pixels, scratch, 18);
                GradeSoft(pixels);
            }
            return Render(pixels, soft, bytes, light);
        }
        finally
        {
            ArrayPool<Vector3>.Shared.Return(pixels);
            ArrayPool<Vector3>.Shared.Return(scratch);
            ArrayPool<byte>.Shared.Return(bytes);
        }
    }

    // PureTune v1.1.0, using the Windows 1.2.31 floating-point grading path.
    public static byte[]? Classic(byte[] input)
    {
        const int LegacySide = 160, LegacyOutput = 512, count = LegacySide * LegacySide;
        if (input.Length != count*4) return null;
        var pixels = ArrayPool<Vector3>.Shared.Rent(count);
        var scratch = ArrayPool<Vector3>.Shared.Rent(count);
        var bytes = new byte[LegacyOutput * LegacyOutput * 4];
        try
        {
            for (int i=0; i<count; ++i) pixels[i] = new(input[4*i], input[4*i+1], input[4*i+2]);
            for (int pass=0; pass<3; ++pass)
            {
                Pass(pixels, scratch, 12, LegacySide);
                Pass(scratch, pixels, 12, LegacySide);
            }

            var weights = new Vector3(.114f,.587f,.299f);
            double total = 0;
            for (int i=0; i<count; i+=4) total += Vector3.Dot(pixels[i], weights);
            float keep = 1 - Math.Clamp(.22f + (float)(total*4/(count*255))*.36f, .22f, .55f);
            var floor = new Vector3(12,7,6);
            const float scale = (LegacySide-1f)/(LegacyOutput-1);
            static float Curve(float c) => MathF.Pow(Math.Clamp(c/255,0,1),1.15f)*255;
            for (int y=0; y<LegacyOutput; ++y)
            {
                float sy = y*scale, dy = (y/(LegacyOutput-1f)-.5f)*1.38f;
                int top = Math.Min((int)sy,LegacySide-2);
                for (int x=0; x<LegacyOutput; ++x)
                {
                    float sx = x*scale, dx = (x/(LegacyOutput-1f)-.5f)*1.38f;
                    int left = Math.Min((int)sx, LegacySide-2);
                    int i = top*LegacySide + left;
                    var a = Vector3.Lerp(pixels[i],pixels[i+1],sx-left);
                    var b = Vector3.Lerp(pixels[i+LegacySide],pixels[i+LegacySide+1],sx-left);
                    var c = Vector3.Lerp(a,b,sy-top);
                    c = new(Curve(c.X), Curve(c.Y), Curve(c.Z));
                    var gray = new Vector3(Vector3.Dot(c,weights));
                    c = Vector3.Clamp(gray+(c-gray)*1.42f,Vector3.Zero,new Vector3(255));
                    c = Vector3.Lerp(floor,c,keep*(1-.26f*Math.Min(1,dx*dx+dy*dy)));
                    c = Vector3.Min(c + new Vector3(BackdropDither.Threshold(x,y)), new Vector3(255));
                    int p = (y*LegacyOutput+x)*4;
                    bytes[p]=(byte)c.X; bytes[p+1]=(byte)c.Y; bytes[p+2]=(byte)c.Z; bytes[p+3]=255;
                }
            }
            return bytes;
        }
        finally
        {
            ArrayPool<Vector3>.Shared.Return(pixels);
            ArrayPool<Vector3>.Shared.Return(scratch);
        }
    }

    private static void Blur(Vector3[] pixels, Vector3[] scratch, int radius)
    {
        for (int i=0; i<3; ++i)
        {
            Pass(pixels, scratch, radius);
            Pass(scratch, pixels, radius);
        }
    }

    // Sliding box filter. Transposing as we write lets both passes read contiguous rows.
    private static void Pass(Vector3[] src, Vector3[] dest, int r, int size = Side)
    {
        float k = 1f / (2*r+1);
        for (int y=0; y<size; ++y)
        {
            int row = y*size;
            var sum = src[row]*(r+1);
            for (int x=1; x<=r; ++x) sum += src[row+x];
            for (int x=0; x<size; ++x)
            {
                dest[x*size+y] = sum*k;
                sum += src[row+Math.Min(x+r+1,size-1)] - src[row+Math.Max(x-r,0)];
            }
        }
    }

    private static void GradeSoft(Vector3[] pixels)
    {
        var weights = new Vector3(.114f,.587f,.299f); // BGR
        double total = 0;
        for (int i=0; i<Side*Side; ++i) total += Vector3.Dot(pixels[i], weights);
        float keep = 1f - Math.Clamp(.22f + .36f*(float)(total/(Side*Side*255)), .22f, .55f);
        var floor = new Vector3(12,7,6);
        static float Grade(float c) => MathF.Pow(Math.Clamp(c/255f,0,1),1.15f)*255f;
        for (int y=0; y<Side; ++y)
        for (int x=0; x<Side; ++x)
        {
            int i=y*Side+x;
            var c=pixels[i];
            c=new Vector3(Grade(c.X), Grade(c.Y), Grade(c.Z));
            var gray=new Vector3(Vector3.Dot(c,weights));
            c=Vector3.Clamp(gray+(c-gray)*1.42f,Vector3.Zero,new Vector3(255));
            float dx=(x/(Side-1f)-.5f)*1.38f, dy=(y/(Side-1f)-.5f)*1.38f;
            pixels[i]=Vector3.Lerp(floor,c,keep*(1-.26f*Math.Min(1,dx*dx+dy*dy)));
        }
    }

    private static byte[] Render(Vector3[] src, bool soft, byte[] bytes, bool light)
    {
        // Composite the veil before quantization. Repeated blending in 8-bit
        // space otherwise turns several neighbouring tones into the same value.
        byte[] Make(float gain, float offset)
        {
            const float scale = (Side-1f)/(Output-1);
            var bias = new Vector3(offset);
            for (int y=0; y<Output; ++y)
            {
                float v=y*scale;
                int top=Math.Min((int)v,Side-2);
                float fy=v-top;
                int row=top*Side;
                for (int x=0; x<Output; ++x)
                {
                    float u=x*scale;
                    int left=Math.Min((int)u,Side-2);
                    float fx=u-left;
                    int i=row+left;
                    var a=Vector3.Lerp(src[i],src[i+1],fx);
                    var b=Vector3.Lerp(src[i+Side],src[i+Side+1],fx);
                    int p=y*Output+x;
                    // A fixed, shared threshold for all channels avoids tinted noise
                    // and does not shimmer when changing songs or moving the window.
                    float d=BackdropDither.Threshold(x,y);
                    var rgb=Vector3.Lerp(a,b,fy)*gain+bias+new Vector3(d);
                    bytes[4*p]=(byte)Math.Clamp(rgb.X,0,255);
                    bytes[4*p+1]=(byte)Math.Clamp(rgb.Y,0,255);
                    bytes[4*p+2]=(byte)Math.Clamp(rgb.Z,0,255);
                    bytes[4*p+3]=255;
                }
            }
            return bytes[..(Output*Output*4)];
        }
        return soft ? (light ? Make(90f/255,165) : Make(1,0))
                    : (light ? Make(63f/255,192) : Make(100f/255,0));
    }

    public static Color? SampleArtwork(byte[] input, out Color? lyricInk)
    {
        lyricInk = null;
        try
        {
            const int nx=112, ny=112;
            if (input.Length != nx*ny*4) return null;
            // Compact triplets avoid allocating a large array of WPF Color structs on every song.
            var samples = new (byte R, byte G, byte B)[nx * ny];
            var row = input;
            var bins = new int[4096];
            int count = 0;
            for (int p=0; p<input.Length; p+=4)
            {
                if (row[p+3] < 128) continue;
                var c = (R: row[p+2], G: row[p+1], B: row[p]);
                samples[count++] = c;
                bins[(c.R >> 4) * 256 + (c.G >> 4) * 16 + (c.B >> 4)]++;
            }
            if (count == 0) return null;
            int winner = 0, best = -1, colourWinner = -1, bestColour = 0;
            for (int i = 0; i < bins.Length; ++i)
            {
                if (bins[i] == 0) continue;
                int score = 0;
                int r = i >> 8, g = (i >> 4) & 15, b = i & 15;
                for (int x = -1; x <= 1; ++x)
                for (int y = -1; y <= 1; ++y)
                for (int z = -1; z <= 1; ++z)
                {
                    if ((uint)(r+x) >= 16 || (uint)(g+y) >= 16 || (uint)(b+z) >= 16) continue;
                    score += bins[i+x*256+y*16+z] * (4 - Math.Abs(x) - Math.Abs(y) - Math.Abs(z));
                }
                if (score > best) { best = score; winner = i; }
                // Ignore neutral mattes and tiny coloured lettering when a
                // substantial chromatic region exists in the original album.
                int max = Math.Max(r, Math.Max(g,b));
                int chroma = max - Math.Min(r, Math.Min(g,b));
                if (max >= 4 && chroma >= 3 && score > bestColour && score * 100 >= count * 4)
                {
                    bestColour = score;
                    colourWinner = i;
                }
            }

            Color Representative(int bin)
            {
                // Select a real pixel close to the cluster centre, not a synthetic
                // mix of the two sides of a split-colour cover.
                int cr = (bin >> 8) * 16 + 8, cg = (bin & 240) + 8, cb = (bin & 15) * 16 + 8;
                int sr = 0, sg = 0, sb = 0, n = 0;
                foreach (var c in samples.AsSpan(0, count))
                {
                    if (Math.Abs(c.R-cr) > 23 || Math.Abs(c.G-cg) > 23 || Math.Abs(c.B-cb) > 23) continue;
                    sr += c.R; sg += c.G; sb += c.B; n++;
                }
                cr = sr/n; cg = sg/n; cb = sb/n;
                int nearest = int.MaxValue;
                var chosen = samples[0];
                foreach (var c in samples.AsSpan(0, count))
                {
                    int dr = c.R-cr, dg = c.G-cg, db = c.B-cb;
                    int d = dr*dr+dg*dg+db*db;
                    if (d < nearest) { nearest = d; chosen = c; }
                }
                return Color.FromRgb(chosen.R, chosen.G, chosen.B);
            }
            var dominant = Representative(winner);
            lyricInk = colourWinner < 0 || colourWinner == winner ? dominant : Representative(colourWinner);
            return dominant;
        }
        catch (Exception e) when (e is not OutOfMemoryException) { return null; }
    }

    private static int HueDistance(int a, int b)
    {
        int d = Math.Abs(a - b);
        return Math.Min(d, 12 - d);
    }

}
