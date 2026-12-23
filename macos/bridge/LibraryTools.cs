using CloudLitePlayer.Models;
using CloudLitePlayer.Services;

internal sealed partial class Core
{
    readonly string locationsFile = Path.Combine(AppPaths.DataDirectory, "local-locations.json");
    FileSystemWatcher? watcher;
    readonly HashSet<string> incoming = new(StringComparer.OrdinalIgnoreCase);
    CancellationTokenSource? watchDelay;
    readonly Dictionary<string, string> oldRoots = new();
    (string Token, List<LocalLocations.Move> Rows)? relocation;
    void InitLibrary()
    {
        try { LocalLocations.Load(locationsFile); }
        catch (Exception e) { DiagnosticLogger.Warn("Library", e.GetType().Name); }
        if (settings.WatchedFolder.Length != 0)
            try { Watch(settings.WatchedFolder); }
            catch (Exception) { Notice("监听的文件夹不可用，已有曲库不受影响"); }
    }
    void CleanupLibrary()
    {
        watchDelay?.Cancel(); watchDelay = null;
        watcher?.Dispose(); watcher = null;
        CancelCloud(); CancelLogin(); heartbeat?.Cancel();
    }

    async Task SetWatch(string folder)
    {
        Watch(folder);
        settings.WatchedFolder = folder; settings.Save();
        if (folder != "")
        {
            var result = await library.ImportAsync([folder], true);
            if (settings.WatchedFolder == folder) Event("libraryChanged", new { result.AddedCount });
        }
    }
    void Watch(string folder)
    {
        FileSystemWatcher? next = null;
        if (folder != "")
        {
            if (!Directory.Exists(folder) || !Path.IsPathFullyQualified(folder) || LocalMusicLibraryService.HasLinkedAncestor(folder) ||
                File.GetAttributes(folder).HasFlag(FileAttributes.ReparsePoint)) throw new UserError("请选择可用的原始文件夹");
            var context = SynchronizationContext.Current!;
            next = new(folder) { IncludeSubdirectories = true, NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName | NotifyFilters.Size };
            void Changed(object sender, FileSystemEventArgs args)
            {
                var file = args.FullPath;
                if (!LocalMusicLibraryService.SupportedExtensions.Contains(Path.GetExtension(file), StringComparer.OrdinalIgnoreCase) &&
                   !Directory.Exists(file)) return;
                context.Post(_ => ScheduleImport(sender, file), null);
            }
            next.Created += Changed; next.Renamed += Changed; next.Changed += Changed;
            next.Error += (_, _) => context.Post(_ =>
            {
                if (watcher != next) return;
                watcher?.Dispose(); watcher = null;
                Notice("目录监听中断，请重新选择文件夹并扫描");
            }, null);
            try { next.EnableRaisingEvents = true; } catch { next.Dispose(); throw; }
        }
        watchDelay?.Cancel(); watchDelay = null;
        watcher?.Dispose(); incoming.Clear(); watcher = next;
    }
    async void ScheduleImport(object sender, string file)
    {
        if (sender != watcher) return;
        incoming.Add(file);
        watchDelay?.Cancel();
        using var wait = watchDelay = new CancellationTokenSource();
        try
        {
            await Task.Delay(1800, wait.Token);
            if (sender != watcher || watchDelay != wait) return;
            watchDelay = null;
            var items = incoming.ToArray(); incoming.Clear();
            var result = await library.ImportAsync(items, true);
            if (sender == watcher && result.AddedCount > 0) Event("libraryChanged", new { result.AddedCount });
        }
        catch (OperationCanceledException) { }
        catch (Exception) { if (sender == watcher) Notice("本次扫描未完成，可在曲库管理中重新扫描"); }
        finally { if (watchDelay == wait) watchDelay = null; }
    }
    async Task<object> LibraryDetails(string rule)
    {
        var all = await library.LoadTaggedAsync(default);
        var data = await Task.Run(() =>
        {
            var missing = all.Where(t => !File.Exists(t.LocalFilePath)).ToArray();
            var roots = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            foreach (var t in missing)
                for (var folder = Directory.GetParent(t.LocalFilePath); folder?.Parent != null; folder = folder.Parent)
                    roots[folder.FullName] = roots.GetValueOrDefault(folder.FullName) + 1;
            var formats = all.Select(t => Path.GetExtension(t.LocalFilePath).ToLowerInvariant()).Distinct().Order().ToArray();
            var years = all.Select(t => t.LocalTags?.Date).Where(d => d?.Length >= 4 && int.TryParse(d[..4], out _))
                .Select(d => d![..4]).Distinct().OrderDescending().ToArray();
            return new { missing = missing.Length, roots, formats, years, songs = LocalLocations.Filter(all, rule).ToArray() };
        });
        oldRoots.Clear();
        var roots = data.roots.OrderByDescending(p => p.Value).Take(80).Select(p =>
        {
            string key = Guid.NewGuid().ToString("N");
            oldRoots[key] = p.Key;
            return new { key, name = Path.GetFileName(p.Key), count = p.Value };
        }).ToArray();
        return new { songs = Songs(data.songs), data.missing, roots, data.formats, data.years, total = all.Count };
    }

    async Task<object?> LibraryCommand(string op, Options a)
    {
        switch (op)
        {
            case "deviceLists":
            case "deviceOpen":
            case "deviceEdit":
            case "devicePreview":
            case "deviceRestore":
            case "deviceExport":
                return await DeviceCommand(op, a);
            case "libraryDetails": return await LibraryDetails(a.Text);
            case "rescan":
                if (!Directory.Exists(settings.WatchedFolder)) throw new UserError("请先选择监听文件夹");
                var result = await library.ImportAsync([settings.WatchedFolder], true);
                return new { result.AddedCount, result.SkippedCount, result.DuplicateCount };
            case "planLocation":
                relocation = null;
                var all = await library.LoadAsync();
                var single = a.Flag ? null : all.FirstOrDefault(t => Key(t) == a.Key) ?? throw new UserError("请重新从曲库选择歌曲");
                string root = a.Flag ? oldRoots[a.Key] : "";
                var rows = await Task.Run(() => LocalLocations.Plan(all, root, a.Text, single));
                if (rows.Count == 0) throw new UserError("未找到路径失效且时长匹配的歌曲，原索引已保留");
                string token = Guid.NewGuid().ToString("N");
                relocation = (token, rows);
                return new { token, count = rows.Count, names = rows.Take(5).Select(r => Path.GetFileName(r.Target)) };
            case "applyLocation":
                var preview = relocation; relocation = null;
                if (!a.Flag) return 0;
                if (preview == null || preview.Value.Token != a.Key) throw new UserError("路径方案已变化，请重新选择");
                await Task.Run(() => LocalLocations.Save(locationsFile, preview.Value.Rows));
                foreach (var t in tracks.Values.Where(t => t.IsLocal)) LocalArtwork.Changed(t.Id);
                QueueChanged(); return preview.Value.Rows.Count;
            case "localCover":
                var song = SongFor(a.Key);
                if (!song.IsLocal) throw new UserError("只能修改本机曲库封面");
                var path = LocalArtwork.ManualPath(song.Id);
                if (a.Flag) File.Delete(path);
                else
                {
                    var bytes = Convert.FromBase64String(a.Text);
                    if (bytes.Length is < 16 or > 16777216 || !bytes.AsSpan(0, 8).SequenceEqual(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }))
                        throw new UserError("无法读取图片");
                    Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                    string tmp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
                    try { await File.WriteAllBytesAsync(tmp, bytes); File.Move(tmp, path, true); }
                    finally { File.Delete(tmp); }
                }
                LocalArtwork.Changed(song.Id);
                if (player.Queue.Any(t => Key(t) == a.Key)) QueueChanged();
                return Song(song);
            case "cloudPage": return await CloudPage(a);
            case "cancelCloud": CancelCloud(); return true;
            case "cancelLogin": CancelLogin(); return true;
            default: return await MediaCommand(op, a);
        }
    }
}
