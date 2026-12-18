namespace CloudLitePlayer.Services;

/// <summary>Stationary, channel-neutral quantization for artwork and the final glass composite.</summary>
internal static class BackdropDither
{
    internal const int Size = 128;
    private static readonly byte[] Tile = BuildTile();

    // Each row and column in a 4x4 block covers all four quartiles and has mean 127.5.
    // Scramble the ranks to suppress repeating patterns without introducing colour noise.
    private static byte[] BuildTile()
    {
        var tile = new byte[Size * Size];
        var random = new Random(2026);
        Span<byte> levels = stackalloc byte[4];
        for (int y = 0; y < Size; y += 4)
        for (int x = 0; x < Size; x += 4)
        {
            levels[0] = (byte)random.Next(64);
            levels[1] = (byte)random.Next(64, 128);
            levels[2] = (byte)(255 - levels[1]);
            levels[3] = (byte)(255 - levels[0]);
            random.Shuffle(levels);
            for (int row = 0; row < 4; row++)
            for (int col = 0; col < 4; col++)
            {
                int rank = (row ^ ((col & 1) << 1) ^ (col >> 1));
                tile[(y + row) * Size + x + col] = levels[rank];
            }
        }
        return tile;
    }

    internal static float Threshold(int x, int y) =>
        (Tile[(y & (Size - 1)) * Size + (x & (Size - 1))] + .5f) / 256;
}
