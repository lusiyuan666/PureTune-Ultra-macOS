using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using CloudLitePlayer.Services;

internal static class MacNetwork
{
    private static readonly HttpClient DnsClient = new(new HttpClientHandler { UseCookies = false, AllowAutoRedirect = false })
        { Timeout = TimeSpan.FromSeconds(5), MaxResponseContentBufferSize = 32768 };

    // A synthetic DNS answer from a system proxy is not a public CDN IP. Resolve
    // only the allowlisted CDN hostname again, never the signed URL or song ID.
    static async ValueTask<IPAddress[]> Lookup(string name, CancellationToken ct)
    {
        var system = await Dns.GetHostAddressesAsync(name, ct);
        if (system.Length == 0 || !system.All(ip => ip.GetAddressBytes() is [198, 18 or 19, _, _])) return system;
        var proxy = HttpClient.DefaultProxy.GetProxy(new Uri("https://" + name));
        if (proxy is { IsAbsoluteUri: true, Scheme: "http" or "https", UserInfo.Length: 0 }
            && IPAddress.TryParse(proxy.IdnHost, out var host) && IPAddress.IsLoopback(host)) return system;
        try
        {
            var bytes = await DnsClient.GetByteArrayAsync("https://dns.alidns.com/resolve?type=A&name=" + Uri.EscapeDataString(name), ct);
            using var doc = JsonDocument.Parse(bytes);
            if (!doc.RootElement.TryGetProperty("Answer", out var answers)) return [];
            return answers.EnumerateArray().Where(a => a.GetProperty("type").GetInt32() == 1)
                .Select(a => IPAddress.Parse(a.GetProperty("data").GetString()!)).ToArray();
        }
        catch (Exception) when (!ct.IsCancellationRequested) { return []; }
    }
    static async ValueTask<Stream> Connect(IPAddress address, int port, CancellationToken ct)
    {
        var s = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp);
        try { await s.ConnectAsync(address, port, ct); return new NetworkStream(s,true); }
        catch { s.Dispose(); throw; }
    }
    internal static NeteaseApiClient Client() => new(new ReadFallback(new HttpClientHandler
        { AutomaticDecompression = DecompressionMethods.All, UseCookies = false, AllowAutoRedirect = false }), Path.Combine(AppPaths.DataDirectory, "session.json"),
        new NeteaseAudioUrlPolicy(Lookup, Connect, uri => HttpClient.DefaultProxy.GetProxy(uri)));
}

// Electron wraps the random key using safeStorage. It is sent over the private
// pipe after the local player starts, never in argv, the environment or a renderer.
internal static class SessionFile
{
    public static byte[]? Key;
    // Bind the snapshot key to the macOS Keychain-protected session key.
    // The authenticated purpose separates these files from saved login sessions.
    internal static byte[] WrapKey(ReadOnlySpan<byte> key, ReadOnlySpan<byte> purpose)
    {
        using var aes = new AesGcm(Key ?? throw new IOException("Keychain unavailable"), 16);
        var output = new byte[key.Length + 28];
        RandomNumberGenerator.Fill(output.AsSpan(0, 12));
        aes.Encrypt(output.AsSpan(0, 12), key, output.AsSpan(28), output.AsSpan(12, 16), purpose);
        return output;
    }
    internal static byte[] UnwrapKey(byte[] data, ReadOnlySpan<byte> purpose)
    {
        if (data.Length != 60) throw new InvalidDataException();
        using var aes = new AesGcm(Key ?? throw new IOException("Keychain unavailable"), 16);
        var key = new byte[32];
        aes.Decrypt(data.AsSpan(0, 12), data.AsSpan(28), data.AsSpan(12, 16), key, purpose);
        return key;
    }
    public static string ReadAllText(string file)
    {
        if (Key == null) return "";
        var data = File.ReadAllBytes(file);
        if (data.Length < 28) return "";
        var clear = new byte[data.Length-28];
        using var aes = new AesGcm(Key,16);
        try { aes.Decrypt(data.AsSpan(0,12), data.AsSpan(28), data.AsSpan(12,16), clear); }
        catch (CryptographicException) { return ""; }
        return Encoding.UTF8.GetString(clear);
    }
    public static void WriteAllText(string file, string text)
    {
        if (Key == null) throw new IOException("Session key unavailable");
        using var aes = new AesGcm(Key,16);
        var bytes = Encoding.UTF8.GetBytes(text);
        var data = new byte[bytes.Length+28];
        RandomNumberGenerator.Fill(data.AsSpan(0,12));
        aes.Encrypt(data.AsSpan(0,12), bytes, data.AsSpan(28), data.AsSpan(12,16));
        File.WriteAllBytes(file, data);
    }
}
