param(
    [string]$ListenHost = "127.0.0.1",
    [int]$Port = 0,
    [string]$TokenFile = "",
    [string]$DataRoot = "",
    [string]$RuntimeExe = "",
    [string]$LogFile = ""
)

$ErrorActionPreference = "Stop"

$relayDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $TokenFile) { $TokenFile = Join-Path $relayDir "relay-token.txt" }
if (-not $LogFile)   { $LogFile   = Join-Path $relayDir "relay.log" }
if ($Port -le 0) {
    if ($env:OMP_PET_RELAY_PORT -and ($env:OMP_PET_RELAY_PORT -as [int]) -gt 0) {
        $Port = [int]$env:OMP_PET_RELAY_PORT
    } else {
        $Port = 18923
    }
}

if (-not $DataRoot) {
    if ($env:OMP_PET_DATA_DIR -and $env:OMP_PET_DATA_DIR.Trim()) {
        $DataRoot = [IO.Path]::GetFullPath($env:OMP_PET_DATA_DIR.Trim())
    } else {
        $DataRoot = Join-Path $env:USERPROFILE ".omp\omp-pet"
    }
}

function Resolve-RuntimeExe {
    param([string]$Explicit)
    if ($Explicit -and (Test-Path -LiteralPath $Explicit)) {
        return [IO.Path]::GetFullPath($Explicit)
    }
    if ($env:OMP_PET_RUNTIME -and (Test-Path -LiteralPath $env:OMP_PET_RUNTIME.Trim())) {
        return [IO.Path]::GetFullPath($env:OMP_PET_RUNTIME.Trim())
    }
    $roots = @(
        (Join-Path $env:USERPROFILE ".omp\agent\extensions\omp-pet\bin\win32-x64"),
        (Join-Path $env:USERPROFILE ".omp\omp-pet-app\omp-pet-adapter-0.2.0-win32-x64\payload\bin\win32-x64")
    )
    foreach ($binRoot in $roots) {
        $ptrFile = Join-Path $binRoot "runtime-current.txt"
        if (Test-Path -LiteralPath $ptrFile) {
            $rel = (Get-Content -LiteralPath $ptrFile -Raw).Trim().Replace("/", "\")
            $cand = Join-Path $binRoot $rel
            if (Test-Path -LiteralPath $cand) {
                return [IO.Path]::GetFullPath($cand)
            }
        }
        $direct = Join-Path $binRoot "omp-pet-runtime.exe"
        if (Test-Path -LiteralPath $direct) {
            return [IO.Path]::GetFullPath($direct)
        }
    }
    return ""
}

$resolvedRuntimeExe = Resolve-RuntimeExe -Explicit $RuntimeExe
if (-not $resolvedRuntimeExe) {
    throw "Could not locate omp-pet-runtime.exe. Set OMP_PET_RUNTIME or install omp-pet first."
}

# Load or generate relay shared token
$relayToken = ""
if ($env:OMP_PET_RELAY_TOKEN -and $env:OMP_PET_RELAY_TOKEN.Trim().Length -ge 16) {
    $relayToken = $env:OMP_PET_RELAY_TOKEN.Trim()
} elseif (Test-Path -LiteralPath $TokenFile) {
    $relayToken = (Get-Content -LiteralPath $TokenFile -Raw).Trim()
}

if (-not $relayToken) {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $relayToken = ($bytes | ForEach-Object { $_.ToString("x2") }) -join ""
    [IO.File]::WriteAllText($TokenFile, $relayToken + "`n", (New-Object System.Text.UTF8Encoding($false)))
}

Add-Type -ReferencedAssemblies @("System.Net.Http", "System.Web.Extensions") -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

public sealed class OmpPetRelayServer
{
    private readonly string _listenHost;
    private readonly int _listenPort;
    private readonly string _relayToken;
    private readonly string _dataRoot;
    private readonly string _runtimeExe;
    private readonly string _logFile;
    private readonly int _ownerPid;
    private readonly HttpClient _http;
    private readonly object _runtimeLock = new object();
    private readonly object _logLock = new object();
    private RuntimeDescriptor _cached;

    private class RuntimeDescriptor
    {
        public int Port;
        public int Pid;
        public string Token;
        public string Path;
    }

    public OmpPetRelayServer(string listenHost, int listenPort, string relayToken, string dataRoot, string runtimeExe, string logFile, int ownerPid)
    {
        _listenHost = listenHost;
        _listenPort = listenPort;
        _relayToken = relayToken;
        _dataRoot = dataRoot;
        _runtimeExe = runtimeExe;
        _logFile = logFile;
        _ownerPid = ownerPid;
        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
    }

    private void Log(string msg)
    {
        try
        {
            lock (_logLock)
            {
                File.AppendAllText(_logFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " " + msg + Environment.NewLine, Encoding.UTF8);
            }
        }
        catch { }
    }

    public void Run()
    {
        var ip = IPAddress.Parse(_listenHost);
        var listener = new TcpListener(ip, _listenPort);
        listener.Start();
        Log("Relay listening on http://" + _listenHost + ":" + _listenPort + " (runtimeExe=" + _runtimeExe + ", dataRoot=" + _dataRoot + ")");

        while (true)
        {
            var client = listener.AcceptTcpClient();
            Task.Run(() => HandleClientAsync(client));
        }
    }

    private async Task HandleClientAsync(TcpClient client)
    {
        using (client)
        {
            client.ReceiveTimeout = 10000;
            client.SendTimeout = 10000;
            try
            {
                using (var stream = client.GetStream())
                {
                    var req = await ReadHttpRequestAsync(stream);
                    if (req == null) return;

                    // Validate path
                    string pathOnly = req.Target;
                    int qIdx = pathOnly.IndexOf('?');
                    if (qIdx >= 0) pathOnly = pathOnly.Substring(0, qIdx);

                    // Skin files for the pet window (public, read-only, no token): see ServeSkinAsync.
                    if (pathOnly.StartsWith("/skin/", StringComparison.Ordinal))
                    {
                        await ServeSkinAsync(stream, req.Method, pathOnly.Substring(6));
                        return;
                    }

                    if (!pathOnly.StartsWith("/v1/", StringComparison.Ordinal))
                    {
                        await WriteJsonResponseAsync(stream, 404, "Not Found", "{\"ok\":false,\"message\":\"Not found\"}");
                        return;
                    }

                    // Validate Bearer token
                    string authHeader;
                    req.Headers.TryGetValue("authorization", out authHeader);
                    string provided = null;
                    if (!string.IsNullOrEmpty(authHeader) && authHeader.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
                    {
                        provided = authHeader.Substring(7).Trim();
                    }

                    if (!FixedTimeEquals(provided, _relayToken))
                    {
                        await WriteJsonResponseAsync(stream, 401, "Unauthorized", "{\"ok\":false,\"message\":\"Unauthorized\"}");
                        return;
                    }

                    // Resolve/launch runtime & forward (retry once if stale)
                    bool autoShowOnLaunch = true;
                    if (string.Equals(pathOnly, "/v1/control", StringComparison.Ordinal) && req.Body.Length > 0)
                    {
                        string bodyText = Encoding.UTF8.GetString(req.Body);
                        if (bodyText.Contains("\"hide\"") || bodyText.Contains("\"stop\""))
                            autoShowOnLaunch = false;
                    }

                    HttpResponseMessage upstream = null;
                    byte[] upstreamBody = null;
                    string lastErr = null;

                    for (int attempt = 0; attempt < 2; attempt++)
                    {
                        RuntimeDescriptor rt = EnsureHealthyRuntime(attempt == 0, autoShowOnLaunch);
                        if (rt == null)
                        {
                            lastErr = "Failed to find or start omp-pet runtime";
                            break;
                        }

                        try
                        {
                            upstream = await ForwardAsync(rt, req);
                            upstreamBody = await upstream.Content.ReadAsByteArrayAsync();
                            break;
                        }
                        catch (Exception ex)
                        {
                            lastErr = ex.Message;
                            Log("Forward attempt " + (attempt + 1) + " failed to port " + rt.Port + ": " + ex.Message);
                            lock (_runtimeLock) { _cached = null; }
                        }
                    }

                    if (upstream == null)
                    {
                        string safeErr = (lastErr ?? "Upstream error").Replace("\\", "\\\\").Replace("\"", "\\\"");
                        await WriteJsonResponseAsync(stream, 502, "Bad Gateway", "{\"ok\":false,\"message\":\"" + safeErr + "\"}");
                        return;
                    }

                    using (upstream)
                    {
                        string contentType = upstream.Content.Headers.ContentType != null
                            ? upstream.Content.Headers.ContentType.ToString()
                            : "application/json; charset=utf-8";
                        await WriteRawResponseAsync(stream, (int)upstream.StatusCode, upstream.ReasonPhrase ?? "OK", contentType, upstreamBody ?? new byte[0]);
                    }
                }
            }
            catch (Exception ex)
            {
                Log("HandleClient error: " + ex.Message);
            }
        }
    }

    /// <summary>
    /// Serve a file from dataRoot\skin so the patched pet window can load its full skin
    /// (CSS, JS, images) without the UI patch byte budget. Only plain file names with a
    /// known extension are served; no directories, no traversal, GET/HEAD only.
    /// </summary>
    private async Task ServeSkinAsync(NetworkStream stream, string method, string name)
    {
        if (method != "GET" && method != "HEAD")
        {
            await WriteSkinResponseAsync(stream, 405, "Method Not Allowed", "text/plain; charset=utf-8", new byte[0]);
            return;
        }
        string type = null;
        if (System.Text.RegularExpressions.Regex.IsMatch(name, "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$") && !name.Contains(".."))
        {
            string ext = Path.GetExtension(name).ToLowerInvariant();
            if (ext == ".css") type = "text/css; charset=utf-8";
            else if (ext == ".js") type = "text/javascript; charset=utf-8";
            else if (ext == ".json") type = "application/json; charset=utf-8";
            else if (ext == ".png") type = "image/png";
            else if (ext == ".webp") type = "image/webp";
            else if (ext == ".svg") type = "image/svg+xml";
        }
        string file = type == null ? null : Path.Combine(_dataRoot, "skin", name);
        if (file == null || !File.Exists(file))
        {
            await WriteSkinResponseAsync(stream, 404, "Not Found", "text/plain; charset=utf-8", new byte[0]);
            return;
        }
        byte[] body = null;
        try { body = File.ReadAllBytes(file); }
        catch (Exception ex)
        {
            Log("Skin read failed for " + name + ": " + ex.Message);
        }
        if (body == null)
        {
            await WriteSkinResponseAsync(stream, 500, "Internal Server Error", "text/plain; charset=utf-8", new byte[0]);
            return;
        }
        await WriteSkinResponseAsync(stream, 200, "OK", type, method == "HEAD" ? new byte[0] : body);
    }

    private static async Task WriteSkinResponseAsync(NetworkStream stream, int code, string reason, string contentType, byte[] body)
    {
        var sb = new StringBuilder();
        sb.Append("HTTP/1.1 ").Append(code).Append(' ').Append(reason).Append("\r\n");
        sb.Append("Content-Type: ").Append(contentType).Append("\r\n");
        sb.Append("Content-Length: ").Append(body.Length).Append("\r\n");
        sb.Append("Access-Control-Allow-Origin: *\r\n");
        sb.Append("Cache-Control: no-store\r\n");
        sb.Append("X-Content-Type-Options: nosniff\r\n");
        sb.Append("Connection: close\r\n\r\n");
        var hdr = Encoding.ASCII.GetBytes(sb.ToString());
        await stream.WriteAsync(hdr, 0, hdr.Length);
        if (body.Length > 0)
            await stream.WriteAsync(body, 0, body.Length);
        await stream.FlushAsync();
    }

    private static bool FixedTimeEquals(string a, string b)
    {
        if (a == null || b == null) return false;
        var ba = Encoding.UTF8.GetBytes(a);
        var bb = Encoding.UTF8.GetBytes(b);
        if (ba.Length != bb.Length) return false;
        int diff = 0;
        for (int i = 0; i < ba.Length; i++) diff |= ba[i] ^ bb[i];
        return diff == 0;
    }

    private RuntimeDescriptor EnsureHealthyRuntime(bool allowCache, bool autoShowOnLaunch)
    {
        lock (_runtimeLock)
        {
            if (allowCache && _cached != null && IsHealthy(_cached))
            {
                return _cached;
            }
            _cached = null;

            var found = FindHealthyDescriptor();
            if (found != null)
            {
                _cached = found;
                return found;
            }

            // Launch runtime
            Log("No active omp-pet runtime found; launching " + _runtimeExe);
            const string runtimeId = "relay-default";
            var psi = new ProcessStartInfo
            {
                FileName = _runtimeExe,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            };
            psi.EnvironmentVariables["OMP_PET_RUNTIME_ID"] = runtimeId;
            psi.EnvironmentVariables["OMP_PET_OWNER_PID"] = _ownerPid.ToString();
            psi.EnvironmentVariables["OMP_PET_DATA_DIR"] = _dataRoot;

            try
            {
                Process.Start(psi);
            }
            catch (Exception ex)
            {
                Log("Failed to spawn runtime: " + ex.Message);
                return null;
            }

            var deadline = DateTime.UtcNow.AddSeconds(8);
            string expectedPath = Path.Combine(_dataRoot, "runtimes", runtimeId + ".json");
            while (DateTime.UtcNow < deadline)
            {
                Thread.Sleep(150);
                var desc = TryLoadDescriptor(expectedPath);
                if (desc != null && IsHealthy(desc))
                {
                    Log("Launched runtime ready: pid=" + desc.Pid + " port=" + desc.Port);
                    _cached = desc;
                    if (autoShowOnLaunch)
                    {
                        try
                        {
                            SendControlShow(desc);
                            Log("Sent initial /v1/control show to launched runtime");
                        }
                        catch (Exception ex)
                        {
                            Log("Initial /v1/control show failed: " + ex.Message);
                        }
                    }
                    return desc;
                }
            }
            Log("Timed out waiting for launched runtime descriptor at " + expectedPath);
            return null;
        }
    }

    private void SendControlShow(RuntimeDescriptor desc)
    {
        using (var msg = new HttpRequestMessage(HttpMethod.Post, "http://127.0.0.1:" + desc.Port + "/v1/control"))
        {
            msg.Headers.Authorization = new AuthenticationHeaderValue("Bearer", desc.Token);
            msg.Content = new StringContent("{\"action\":\"show\"}", Encoding.UTF8, "application/json");
            using (var resp = _http.SendAsync(msg).GetAwaiter().GetResult())
            {
                // consume body
                resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult();
            }
        }
    }

    private RuntimeDescriptor FindHealthyDescriptor()
    {
        var files = new List<FileInfo>();
        string runtimesDir = Path.Combine(_dataRoot, "runtimes");
        if (Directory.Exists(runtimesDir))
        {
            foreach (var f in Directory.GetFiles(runtimesDir, "*.json"))
                files.Add(new FileInfo(f));
        }
        string legacyFile = Path.Combine(_dataRoot, "runtime.json");
        if (File.Exists(legacyFile))
            files.Add(new FileInfo(legacyFile));

        files.Sort((a, b) => b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc));

        foreach (var fi in files)
        {
            var desc = TryLoadDescriptor(fi.FullName);
            if (desc != null && IsHealthy(desc))
                return desc;
        }
        return null;
    }

    private RuntimeDescriptor TryLoadDescriptor(string path)
    {
        try
        {
            if (!File.Exists(path)) return null;
            string json = File.ReadAllText(path, Encoding.UTF8);
            var ser = new JavaScriptSerializer();
            var dict = ser.Deserialize<Dictionary<string, object>>(json);
            if (dict == null) return null;

            int port = Convert.ToInt32(dict["port"]);
            int pid = Convert.ToInt32(dict["pid"]);
            string token = Convert.ToString(dict["token"]);
            if (port <= 0 || port > 65535 || pid <= 0 || string.IsNullOrEmpty(token) || token.Length < 24)
                return null;

            return new RuntimeDescriptor { Port = port, Pid = pid, Token = token, Path = path };
        }
        catch
        {
            return null;
        }
    }

    private bool IsHealthy(RuntimeDescriptor desc)
    {
        try
        {
            using (var proc = Process.GetProcessById(desc.Pid))
            {
                if (proc.HasExited) return false;
            }
        }
        catch
        {
            return false;
        }

        try
        {
            using (var cts = new CancellationTokenSource(1000))
            using (var msg = new HttpRequestMessage(HttpMethod.Get, "http://127.0.0.1:" + desc.Port + "/v1/health"))
            {
                msg.Headers.Authorization = new AuthenticationHeaderValue("Bearer", desc.Token);
                using (var resp = _http.SendAsync(msg, cts.Token).GetAwaiter().GetResult())
                {
                    return resp.IsSuccessStatusCode;
                }
            }
        }
        catch
        {
            return false;
        }
    }

    private async Task<HttpResponseMessage> ForwardAsync(RuntimeDescriptor rt, ParsedRequest req)
    {
        var method = new HttpMethod(req.Method);
        var url = "http://127.0.0.1:" + rt.Port + req.Target;
        var msg = new HttpRequestMessage(method, url);
        msg.Headers.Authorization = new AuthenticationHeaderValue("Bearer", rt.Token);

        if (req.Body != null && req.Body.Length > 0)
        {
            var content = new ByteArrayContent(req.Body);
            string ct;
            if (req.Headers.TryGetValue("content-type", out ct) && !string.IsNullOrWhiteSpace(ct))
            {
                try { content.Headers.TryAddWithoutValidation("Content-Type", ct); }
                catch { content.Headers.ContentType = new MediaTypeHeaderValue("application/json"); }
            }
            else
            {
                content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
            }
            msg.Content = content;
        }
        else if (string.Equals(req.Method, "POST", StringComparison.OrdinalIgnoreCase) ||
                 string.Equals(req.Method, "PUT", StringComparison.OrdinalIgnoreCase))
        {
            msg.Content = new ByteArrayContent(new byte[0]);
            msg.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        }

        return await _http.SendAsync(msg);
    }

    private class ParsedRequest
    {
        public string Method;
        public string Target;
        public Dictionary<string, string> Headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public byte[] Body = new byte[0];
    }

    private static async Task<ParsedRequest> ReadHttpRequestAsync(NetworkStream stream)
    {
        var headerBuf = new MemoryStream();
        var one = new byte[1];
        int match = 0;
        while (headerBuf.Length < 65536)
        {
            int n = await stream.ReadAsync(one, 0, 1);
            if (n <= 0) return null;
            headerBuf.WriteByte(one[0]);
            byte b = one[0];
            if ((match == 0 && b == '\r') ||
                (match == 1 && b == '\n') ||
                (match == 2 && b == '\r') ||
                (match == 3 && b == '\n'))
            {
                match++;
                if (match == 4) break;
            }
            else
            {
                match = (b == '\r') ? 1 : 0;
            }
        }
        if (match < 4) return null;

        string headerText = Encoding.ASCII.GetString(headerBuf.ToArray());
        var lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
        if (lines.Length == 0) return null;

        var parts = lines[0].Split(' ');
        if (parts.Length < 2) return null;

        var req = new ParsedRequest
        {
            Method = parts[0].Trim().ToUpperInvariant(),
            Target = parts[1].Trim()
        };

        for (int i = 1; i < lines.Length; i++)
        {
            if (string.IsNullOrEmpty(lines[i])) break;
            int colon = lines[i].IndexOf(':');
            if (colon > 0)
            {
                string k = lines[i].Substring(0, colon).Trim().ToLowerInvariant();
                string v = lines[i].Substring(colon + 1).Trim();
                req.Headers[k] = v;
            }
        }

        string clStr;
        int contentLength = 0;
        if (req.Headers.TryGetValue("content-length", out clStr))
        {
            int.TryParse(clStr, out contentLength);
        }
        if (contentLength > 0 && contentLength <= 4 * 1024 * 1024)
        {
            var body = new byte[contentLength];
            int offset = 0;
            while (offset < contentLength)
            {
                int r = await stream.ReadAsync(body, offset, contentLength - offset);
                if (r <= 0) break;
                offset += r;
            }
            req.Body = body;
        }
        return req;
    }

    private static Task WriteJsonResponseAsync(NetworkStream stream, int code, string reason, string json)
    {
        return WriteRawResponseAsync(stream, code, reason, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
    }

    private static async Task WriteRawResponseAsync(NetworkStream stream, int code, string reason, string contentType, byte[] body)
    {
        var sb = new StringBuilder();
        sb.Append("HTTP/1.1 ").Append(code).Append(' ').Append(reason).Append("\r\n");
        sb.Append("Content-Type: ").Append(contentType).Append("\r\n");
        sb.Append("Content-Length: ").Append(body.Length).Append("\r\n");
        sb.Append("Connection: close\r\n\r\n");
        var hdr = Encoding.ASCII.GetBytes(sb.ToString());
        await stream.WriteAsync(hdr, 0, hdr.Length);
        if (body.Length > 0)
            await stream.WriteAsync(body, 0, body.Length);
        await stream.FlushAsync();
    }
}
"@

$pidFile = Join-Path $relayDir "relay.pid"
[IO.File]::WriteAllText($pidFile, "$PID`n", (New-Object System.Text.UTF8Encoding($false)))

$server = New-Object OmpPetRelayServer($ListenHost, $Port, $relayToken, $DataRoot, $resolvedRuntimeExe, $LogFile, $PID)
$server.Run()
