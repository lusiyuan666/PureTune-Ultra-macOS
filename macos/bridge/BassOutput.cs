using System.Runtime.InteropServices;

namespace CloudLitePlayer.Services;

// Register an AUHAL instance on the chosen Core Audio device. Never call a shared endpoint exclusive unless
// the HAL independently confirms that this process owns the hog.
internal sealed class BassOutput
{
    private nint stream;
    private int generation, configuredDevice, configuredRate, configuredMixer;
    private volatile bool running;
    [DllImport("ptoutput")] private static extern int PTOutputStop(nint unit);
    [DllImport("ptoutput")] private static extern nint PTOutputOpen(int id, int rate, int mixer, out int error);
    [DllImport("ptoutput")] private static extern int PTOutputStart(nint unit);
    [DllImport("ptoutput")] private static extern int PTOutputRate(int id);
    [DllImport("ptoutput")] private static extern void PTBands(nint unit, [Out] float[] bands);
    [DllImport("ptoutput")] private static extern float PTOutputLevel(nint unit);
    [DllImport("ptoutput")] private static extern void PTOutputClose(nint unit);
    private Timer? monitor;
    private volatile int heldOutput;
    private long releasedAt;
    public int Generation => generation;
    public event Action<int>? DeviceChanged;
    public bool IsExclusive { get; private set; }
    public bool IsOpen => running;
    public int SampleRate { get; private set; }
    public int ExclusiveFormat => -1;
    // Preserve system sample rate even in hog mode. BASSmix resamples when needed.
    public static bool Accepts(int rate) => false;

    [StructLayout(LayoutKind.Sequential)]
    private struct Property(uint key)
    {
        public uint selector = key, scope = 0x676c6f62, element = 0; // glob
    }
    [DllImport("/System/Library/Frameworks/CoreAudio.framework/CoreAudio")]
    private static extern int AudioObjectGetPropertyData(int id, ref Property key, uint size,
        IntPtr qualifier, ref uint bytes, out int value);
    private static int Read(int id, uint key, int fallback)
    {
        var p = new Property(key);
        uint size = 4;
        return AudioObjectGetPropertyData(id, ref p, 0, IntPtr.Zero, ref size, out int value) == 0 ? value : fallback;
    }
    [DllImport("/System/Library/Frameworks/CoreAudio.framework/CoreAudio")]
    private static extern int AudioObjectSetPropertyData(int id, ref Property key, uint size,
        IntPtr qualifier, uint bytes, ref int value);

    // HAL toggles ownership on write. Avoid a second write on an already-held device.
    private static bool SetHog(int id, bool take)
    {
        int owner = Owner(id);
        if (owner == (take ? Environment.ProcessId : -1)) return true;
        if (owner != (take ? -1 : Environment.ProcessId)) return false;
        var p = new Property(0x6f696e6b);
        int value = take ? Environment.ProcessId : -1;
        if (AudioObjectSetPropertyData(id, ref p, 0, IntPtr.Zero, 4, ref value) != 0) return false;
        return Owner(id) == (take ? Environment.ProcessId : -1);
    }
    private bool ReleaseHog()
    {
        if (heldOutput == 0) return true;
        if (Owner(heldOutput) == Environment.ProcessId && !SetHog(heldOutput, false)) return false;
        releasedAt = Environment.TickCount64;
        heldOutput = 0;
        return true;
    }
    private static int DefaultOutput => Read(1, 0x644f7574, 0); // dOut
    private static int Owner(int id) => Read(id, 0x6f696e6b, -2); // oink
    [DllImport("ptoutput")] static extern int PTDevices([Out] int[]? devices, uint capacity);
    [DllImport("ptoutput")] static extern int PTDeviceInfo(int device, [Out] byte[] uid, [Out] byte[] name, uint capacity);
    internal sealed record Endpoint(string Id, string Name, int Device);
    internal static List<Endpoint> ListDevices()
    {
        int count = PTDevices(null,0);
        if (count is < 0 or > 4096) throw new IOException("无法读取设备列表");
        var devices = new int[count+8];
        count = PTDevices(devices,(uint)devices.Length);
        if (count < 0 || count > devices.Length) throw new IOException("设备已变化，请刷新");
        List<Endpoint> endpoints = [];
        var uid = new byte[2048];
        var name = new byte[2048];
        foreach (int id in devices.Take(count))
        {
            if (Read(id,0x6c69766e,0)==0 || PTDeviceInfo(id,uid,name,2048)==0) continue;
            string key = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(uid.AsSpan(0,Array.IndexOf(uid,(byte)0))));
            endpoints.Add(new(key,System.Text.Encoding.UTF8.GetString(name,0,Array.IndexOf(name,(byte)0)),id));
        }
        return endpoints;
    }
    internal string SelectedId { get; set; } = "";
    internal static int Resolve(string id)
    {
        if (string.IsNullOrEmpty(id)) return DefaultOutput;
        try { return ListDevices().FirstOrDefault(device => device.Id == id)?.Device ?? 0; }
        catch (IOException) { return 0; }
    }
    internal bool SelectedUnavailable => SelectedId.Length != 0 && Resolve(SelectedId)==0;
    public bool TryGetFreeEndpoint(out int id, out string error)
    {
        id = Resolve(SelectedId);
        error = id == 0 ? "没有可用的默认设备" : Owner(id) switch
        {
            -2 => "此设备不支持独占",
            -1 => "",
            int pid when pid == Environment.ProcessId => "",
            _ => "其他应用正在独占设备"
        };
        return error.Length == 0;
    }

    public bool Open(Func<int, int> mixerForRate, bool exclusive, int sourceRate, out string error)
    {
        // macOS temporarily routes the system default away from a hogged
        // device. On a very fast switch, let the route settle before opening.
        if (SelectedId.Length == 0 && releasedAt != 0 && configuredDevice != 0 && Environment.TickCount64 - releasedAt < 350)
        {
            for(int i=0;i<30 && DefaultOutput!=configuredDevice &&
                Read(configuredDevice,0x6c69766e,0)!=0; i++) Thread.Sleep(10);
        }
        int id = Resolve(SelectedId);
        if(id==0){error="音频输出设备不可用";return false;}
        if (exclusive)
        {
            if (!TryGetFreeEndpoint(out id, out error)) return false;
            // DeviceIsRunningSomewhere also includes this unit, and can remain
            // set after Stop. HogMode is the authoritative ownership property.
        }
        else if (!ReleaseHog()) { error = "无法释放独占设备"; return false; }
        int rate = PTOutputRate(id);
        int mixer = rate == 0 ? 0 : mixerForRate(rate);
        if (mixer == 0) { error = "设备采样率不可用"; return false; }
        int status;
        // Keep an initialized, stopped AUHAL for pause/resume and shared/hog
        // transitions. Recreating an IOProc during a HAL notification can stall.
        if (stream == 0 || id != configuredDevice || rate != configuredRate || mixer != configuredMixer)
        {
            DestroyUnit();
            stream = PTOutputOpen(id, rate, mixer, out status);
            if (stream == 0) { error = $"Core Audio 初始化失败（{status}）"; return false; }
            (configuredDevice, configuredRate, configuredMixer) = (id,rate,mixer);
        }
        if (exclusive)
        {
            if (id != Resolve(SelectedId) || !SetHog(id, true))
            {
                Close();
                error = "系统未授予独占权限";
                return false;
            }
            heldOutput = id;
        }
        status = PTOutputStart(stream);
        if (status != 0)
        {
            Close();
            DestroyUnit();
            error = $"Core Audio 无法启动（{status}）";
            return false;
        }
        running = true;
        IsExclusive = exclusive;
        SampleRate = rate;
        int opened = generation;
        monitor = new Timer(_ =>
        {
            // As long as we own this physical device, follow its liveness
            // and rate, not the fallback route used by all other applications.
            if (opened != Generation || !running) return;
            bool lost = heldOutput == id ? Owner(id) != Environment.ProcessId :
                SelectedId.Length == 0 && DefaultOutput != id && Environment.TickCount64 - releasedAt > 450;
            if (lost || Read(id,0x6c69766e,0)==0 || PTOutputRate(id)!=rate)
                DeviceChanged?.Invoke(opened);
        }, null, 550, 550);
        error = "";
        return true;
    }

    // HAL pulls the decoding mixer directly. No second BASS stream to flush.
    public void FlushSharedBuffer() { }
    public bool ReadSpectrum(float[] data)
    {
        if (stream == 0) return false;
        data[1] = PTOutputLevel(stream) / 4;
        PTBands(stream, data);
        return true;
    }
    internal bool TakeExclusive(out string error)
    {
        if (!TryGetFreeEndpoint(out int id, out error)) return false;
        if (!running || configuredDevice != id) { error = "音频输出设备已切换，请重试"; return false; }
        if (!SetHog(id,true)) { error = "系统未授予独占权限，已保留共享播放"; return false; }
        heldOutput = id;
        IsExclusive = true;
        return true;
    }
    internal bool ReturnToShared()
    {
        if (!ReleaseHog()) return false;
        IsExclusive = false;
        return true;
    }
    public bool Close()
    {
        Interlocked.Increment(ref generation);
        monitor?.Dispose();
        monitor = null;
        if (running && PTOutputStop(stream) != 0) DestroyUnit();
        running = false;
        SampleRate = 0;
        IsExclusive = false;
        return ReleaseHog();
    }
    internal void DestroyUnit()
    {
        PTOutputClose(stream);
        stream = 0;
    }
}
