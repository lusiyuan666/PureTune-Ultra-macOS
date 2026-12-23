using System.Net;
using CloudLitePlayer.Services;

internal sealed partial class Core
{
    Task<string[]>? networkCheck;

    // A user-initiated status check uses the system route even when direct
    // read retry is enabled. No account data is sent, and no redirects are followed.
    internal static async Task<string[]> CheckSites(HttpMessageHandler? handler = null)
    {
        using var client = new HttpClient(handler ?? new HttpClientHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
        }) { Timeout = TimeSpan.FromSeconds(6) };

        async Task<string> Head(string address)
        {
            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Head, address);
                using var reply = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead);
                return reply.StatusCode switch
                {
                    HttpStatusCode.ProxyAuthenticationRequired => "代理需要认证",
                    HttpStatusCode.TooManyRequests => "服务器限流",
                    _ when (int)reply.StatusCode < 400 => "连接正常",
                    _ => $"已连接，HTTP {(int)reply.StatusCode}"
                };
            }
            catch (Exception error) when (error is HttpRequestException or OperationCanceledException)
            { return ReadFallback.Explain(error); }
        }
        return await Task.WhenAll(Head("https://music.163.com/"), Head("https://c.y.qq.com/"));
    }

    async Task<object> NetworkStatus()
    {
        if (networkCheck == null || networkCheck.IsCompleted) networkCheck = CheckSites();
        var result = await networkCheck;
        var user = net.CurrentUser;
        string netease = !user.IsLoggedIn ? "未登录" : user.VipType > 0 ? "有会员记录" : "有登录记录";
        string qqState = qq.NeedsLogin ? "需要重新登录" : !qq.HasCookie ? "未登录" :
            qq.IsVip ? "有会员记录" : "有登录记录";
        return new { netease, qq = qqState, sites = result };
    }
}
