using System.Diagnostics;
using CloudLitePlayer.Services;

// macOS BASS does not open ASF. Decode local, unprotected WMA into an owned,
// short-lived PCM file. The same Core Audio mixer, seek and preload logic
// then applies. Do not search PATH, invoke a shell or accept renderer paths.
internal sealed partial class Core
{
    const string WmaPrefix = "ptwma-";
    static bool OwnWma(string path) =>
        Path.GetDirectoryName(path) == AppPaths.AudioTempDirectory &&
        Path.GetFileName(path).StartsWith(WmaPrefix, StringComparison.Ordinal) &&
        Path.GetExtension(path) == ".wav" &&
        Guid.TryParseExact(Path.GetFileNameWithoutExtension(path)[WmaPrefix.Length..], "N", out _);

    static void CleanupWma()
    {
        try
        {
            var dir = new DirectoryInfo(AppPaths.AudioTempDirectory);
            if (!dir.Exists || dir.LinkTarget != null) return;
            foreach (var file in dir.EnumerateFiles(WmaPrefix + "*.wav", SearchOption.TopDirectoryOnly))
                if (OwnWma(file.FullName) && file.LinkTarget == null && file.LastWriteTimeUtc < DateTime.UtcNow.AddMinutes(-5))
                    file.Delete();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
    static async Task<string> DecodeWma(string original, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        var helper = Path.Combine(AppContext.BaseDirectory, "pt-wma");
        if (!File.Exists(helper)) throw new UserError("WMA 组件缺失，请重新安装完整应用");
        var input = new FileInfo(original);
        if (!input.Exists || input.LinkTarget != null || !input.Extension.Equals(".wma", StringComparison.OrdinalIgnoreCase))
            throw new UserError("未找到可用的 WMA 音频");
        var dir = Directory.CreateDirectory(AppPaths.AudioTempDirectory);
        if (dir.LinkTarget != null) throw new UserError("请检查本机音频临时目录");
        long space = new DriveInfo(dir.FullName).AvailableFreeSpace;
        long limit = Math.Min(4L * 1024 * 1024 * 1024 - 1048576, space - 1024 * 1024 * 1024);
        if (limit < 16L * 1024 * 1024) throw new UserError("临时目录空间不足，请至少保留 1 GB 空间");
        var result = Path.Combine(dir.FullName, $"{WmaPrefix}{Guid.NewGuid():N}.wav");
        using var limitTime = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limitTime.CancelAfter(TimeSpan.FromSeconds(75));
        var start = new ProcessStartInfo(helper)
        {
            RedirectStandardError = true,
            RedirectStandardInput = true,
            UseShellExecute = false,
            CreateNoWindow = true
        };
        foreach (var arg in new[]{"-nostdin","-hide_banner","-loglevel","error","-nostats","-n","-xerror",
            "-protocol_whitelist","file","-f","asf","-i",input.FullName,"-map","0:a:0","-map_metadata","-1",
            "-vn","-sn","-dn","-ac","2","-c:a","pcm_f32le","-fs",limit.ToString(System.Globalization.CultureInfo.InvariantCulture),"-f","wav",result})
            start.ArgumentList.Add(arg);
        bool complete = false;
        try
        {
            using var process = Process.Start(start) ?? throw new UserError("未能启动 WMA 组件");
            process.StandardInput.Close();
            var drain = process.StandardError.BaseStream.CopyToAsync(Stream.Null);
            try { await process.WaitForExitAsync(limitTime.Token); }
            catch (OperationCanceledException)
            {
                try { if (!process.HasExited) process.Kill(); } catch (InvalidOperationException) { }
                await process.WaitForExitAsync();
                ct.ThrowIfCancellationRequested();
                throw new UserError("处理 WMA 超时，请检查音频文件");
            }
            finally { await drain; }
            ct.ThrowIfCancellationRequested();
            var file = new FileInfo(result);
            if (process.ExitCode != 0 || !file.Exists || file.Length <= 128)
                throw new UserError("未能解码 WMA，请检查格式、文件完整性或版权保护状态");
            if (file.Length >= limit) throw new UserError("WMA 解码文件过大或磁盘空间不足");
            complete = true;
            return result;
        }
        finally { if (!complete) ReleaseTemporary(result); }
    }
}
