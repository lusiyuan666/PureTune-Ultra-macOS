using System.Text;
using System.Text.Json;
using CloudLitePlayer.Services;
using PureTune.Mac;

Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
Directory.CreateDirectory(AppPaths.DataDirectory);
var loop = new Dispatcher();
SynchronizationContext.SetSynchronizationContext(loop);
if (args.Contains("--key-stdin")) SessionFile.Key = Convert.FromBase64String(Console.ReadLine()!);
using var core = new Core();
_ = Task.Run(() =>
{
    // Console.In.ReadLineAsync may block synchronously on some macOS runtimes.
    while (Console.ReadLine() is { } line)
    {
        if (line == "quit") break;
        if (line.StartsWith("upgrade ", StringComparison.Ordinal) && Guid.TryParseExact(line[8..], "D", out var nonce))
        {
            loop.BeginInvoke(() => core.UpgradeExit = nonce);
            break;
        }
        loop.BeginInvoke(() => core.Handle(line));
    }
    loop.BeginInvoke(loop.Finish);
});
loop.Run();

internal sealed partial class Core : IDisposable
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { MaxDepth = 40 };
    static void Send(object payload) => Console.WriteLine(JsonSerializer.Serialize(payload, Json));
    static void Event(string kind, object? data) => Send(new { kind, data });
    static void Notice(string text) => Event("notice", text);
    static string Message(Exception e) => e switch
    {
        OperationCanceledException => "操作已取消或请求超时",
        HttpRequestException => ReadFallback.Explain(e),
        UnauthorizedAccessException => "没有文件访问权限，请重新选择文件或文件夹",
        IOException => "无法读写文件，请检查文件位置和权限",
        KeyNotFoundException => "列表已变化，请刷新后重试",
        UserError => e.Message,
        _ => "操作失败，请稍后重试"
    };
    sealed class UserError(string message) : Exception(message);
    public async void Handle(string line)
    {
        int id = 0;
        try
        {
            var request = JsonSerializer.Deserialize<Request>(line, Json)!;
            id = request.Id;
            // Console.WriteLine is synchronized per line. Use the same request ID
            // for all pages so control events can be interleaved while encoding.
            if (request.Op == "lyrics" && request.Args.Compact && request.Args.StreamPages)
                request.Args.EmitLyricPage = (index, lyricPage) => Send(new { id, index, lyricPage });
            var data = await Dispatch(request.Op, request.Args);
            Send(new { id, data });
        }
        catch (Exception ex)
        {
            if (ex is not (UserError or OperationCanceledException))
                DiagnosticLogger.Warn("Request", ex.GetType().Name + " " + ex.StackTrace?.Split('\n')[0]);
            Send(new { id, error = Message(ex) });
        }
    }
    record Request(int Id, string Op, Options Args);
    sealed class Options
    {
        public string Key { get; set; } = "";
        public string[] Keys { get; set; } = [];
        public string Text { get; set; } = "";
        public string From { get; set; } = "";
        public string To { get; set; } = "";
        public bool Saver { get; set; } = true;
        public bool Flag { get; set; }
        public bool Compact { get; set; }
        public bool StreamPages { get; set; }
        internal Action<int, string>? EmitLyricPage { get; set; }
        public double Value { get; set; }
        public int Source { get; set; }
    }
}
