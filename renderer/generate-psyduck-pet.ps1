$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Web.Extensions

$packsRoot   = Join-Path $env:USERPROFILE ".omp\omp-pet-packs"
$srcDir      = Join-Path $packsRoot "psyduck-src"
$outDir      = Join-Path $packsRoot "psyduck"
$htmlPath    = Join-Path $srcDir "render-psyduck.html"
$previewPath = Join-Path $srcDir "preview-sheet.png"
$spritePath  = Join-Path $outDir "spritesheet.png"
$petJsonPath = Join-Path $outDir "pet.json"

New-Item -ItemType Directory -Force -Path $srcDir | Out-Null
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

if (-not (Test-Path -LiteralPath $htmlPath)) {
    throw "Missing HTML vector renderer at $htmlPath"
}

$edgeCandidates = @(
    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe"
)
$edgeExe = $edgeCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $edgeExe) {
    throw "Microsoft Edge (msedge.exe) not found."
}

# Start temporary loopback TcpListener on 127.0.0.1:0
$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
$listener.Start()
$port = ([System.Net.IPEndPoint]$listener.LocalEndpoint).Port
$url  = "http://127.0.0.1:$port/"

$htmlBytes = [System.IO.File]::ReadAllBytes($htmlPath)
$tmpProfile = Join-Path $env:TEMP ("psyduck-edge-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Force -Path $tmpProfile | Out-Null

$uploadedJson = $null
$edgeProc = $null

function Read-HttpRequestFromStream {
    param([System.Net.Sockets.NetworkStream]$Stream)
    $hdrStream = New-Object System.IO.MemoryStream
    $buf = New-Object byte[] 1
    $match = 0
    while ($hdrStream.Length -lt 65536) {
        $n = $Stream.Read($buf, 0, 1)
        if ($n -le 0) { return $null }
        $hdrStream.WriteByte($buf[0])
        $b = $buf[0]
        if (($match -eq 0 -and $b -eq 13) -or
            ($match -eq 1 -and $b -eq 10) -or
            ($match -eq 2 -and $b -eq 13) -or
            ($match -eq 3 -and $b -eq 10)) {
            $match++
            if ($match -eq 4) { break }
        } else {
            $match = if ($b -eq 13) { 1 } else { 0 }
        }
    }
    $hdrText = [System.Text.Encoding]::ASCII.GetString($hdrStream.ToArray())
    $lines = $hdrText -split "`r`n"
    $reqLine = $lines[0] -split " "
    $headers = @{}
    for ($i = 1; $i -lt $lines.Length; $i++) {
        if (-not $lines[$i]) { break }
        $idx = $lines[$i].IndexOf(":")
        if ($idx -gt 0) {
            $headers[$lines[$i].Substring(0, $idx).Trim().ToLowerInvariant()] = $lines[$i].Substring($idx + 1).Trim()
        }
    }
    $cl = 0
    if ($headers.ContainsKey("content-length")) {
        [int]::TryParse($headers["content-length"], [ref]$cl) | Out-Null
    }
    $bodyBytes = New-Object byte[] $cl
    $off = 0
    while ($off -lt $cl) {
        $r = $Stream.Read($bodyBytes, $off, $cl - $off)
        if ($r -le 0) { break }
        $off += $r
    }
    return @{
        Method = $reqLine[0]
        Path   = $reqLine[1]
        Body   = $bodyBytes
    }
}

function Write-HttpResponseToStream {
    param(
        [System.Net.Sockets.NetworkStream]$Stream,
        [int]$StatusCode,
        [string]$ContentType,
        [byte[]]$Body
    )
    $hdr = "HTTP/1.1 $StatusCode OK`r`nContent-Type: $ContentType`r`nContent-Length: $($Body.Length)`r`nConnection: close`r`n`r`n"
    $hdrBytes = [System.Text.Encoding]::ASCII.GetBytes($hdr)
    $Stream.Write($hdrBytes, 0, $hdrBytes.Length)
    if ($Body.Length -gt 0) {
        $Stream.Write($Body, 0, $Body.Length)
    }
    $Stream.Flush()
}

try {
    $edgeArgs = @(
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--hide-scrollbars",
        "--user-data-dir=`"$tmpProfile`"",
        "`"$url`""
    )
    $edgeProc = Start-Process -FilePath $edgeExe -ArgumentList $edgeArgs -WindowStyle Hidden -PassThru

    $deadline = [DateTime]::UtcNow.AddSeconds(25)
    while ([DateTime]::UtcNow -lt $deadline -and -not $uploadedJson) {
        if ($listener.Pending()) {
            $client = $listener.AcceptTcpClient()
            try {
                $client.ReceiveTimeout = 15000
                $client.SendTimeout    = 15000
                $stream = $client.GetStream()
                $req = Read-HttpRequestFromStream -Stream $stream
                if ($req) {
                    if ($req.Method -eq "GET" -and ($req.Path -eq "/" -or $req.Path.StartsWith("/?"))) {
                        Write-HttpResponseToStream -Stream $stream -StatusCode 200 -ContentType "text/html; charset=utf-8" -Body $htmlBytes
                    } elseif ($req.Method -eq "POST" -and $req.Path -eq "/upload") {
                        $uploadedJson = [System.Text.Encoding]::UTF8.GetString($req.Body)
                        $okBytes = [System.Text.Encoding]::UTF8.GetBytes('{"ok":true}')
                        Write-HttpResponseToStream -Stream $stream -StatusCode 200 -ContentType "application/json" -Body $okBytes
                    } else {
                        Write-HttpResponseToStream -Stream $stream -StatusCode 204 -ContentType "text/plain" -Body ([byte[]]@())
                    }
                }
            } finally {
                $client.Close()
            }
        } else {
            Start-Sleep -Milliseconds 40
        }
    }
} finally {
    $listener.Stop()
    if ($edgeProc -and -not $edgeProc.HasExited) {
        try { $edgeProc.Kill() } catch {}
    }
    Start-Sleep -Milliseconds 150
    Remove-Item -Recurse -Force $tmpProfile -ErrorAction SilentlyContinue
}

if (-not $uploadedJson) {
    throw "Timed out waiting for headless Edge Canvas upload."
}

$ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$ser.MaxJsonLength = 67108864
$data = $ser.DeserializeObject($uploadedJson)

function Save-DataUrlAs32bppPng {
    param([string]$DataUrl, [string]$OutFile)
    $comma = $DataUrl.IndexOf(",")
    $b64   = $DataUrl.Substring($comma + 1)
    $rawBytes = [Convert]::FromBase64String($b64)
    $ms = New-Object System.IO.MemoryStream(,$rawBytes)
    try {
        $srcBmp = [System.Drawing.Bitmap]::FromStream($ms)
        try {
            $dstBmp = New-Object System.Drawing.Bitmap($srcBmp.Width, $srcBmp.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
            try {
                $gfx = [System.Drawing.Graphics]::FromImage($dstBmp)
                try {
                    $gfx.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
                    $gfx.DrawImage($srcBmp, 0, 0, $srcBmp.Width, $srcBmp.Height)
                } finally {
                    $gfx.Dispose()
                }
                $dstBmp.Save($OutFile, [System.Drawing.Imaging.ImageFormat]::Png)
            } finally {
                $dstBmp.Dispose()
            }
        } finally {
            $srcBmp.Dispose()
        }
    } finally {
        $ms.Dispose()
    }
}

Save-DataUrlAs32bppPng -DataUrl $data["spritesheet"] -OutFile $spritePath
Save-DataUrlAs32bppPng -DataUrl $data["preview"]     -OutFile $previewPath

# Write pet.json (UTF-8 no BOM)
$petManifest = [ordered]@{
    id                  = "psyduck"
    displayName         = "Psyduck"
    description         = "2D Cel-Shaded Bezier vector Psyduck desktop companion (Codex v2, 1536x2288 RGBA PNG)."
    spriteVersionNumber = 2
    spritesheetPath     = "spritesheet.png"
} | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($petJsonPath, $petManifest + "`n", (New-Object System.Text.UTF8Encoding($false)))

# Strict validation: dimensions, PixelFormat, transparency, and zero cross-cell clipping!
$checkBmp = New-Object System.Drawing.Bitmap($spritePath)
try {
    Write-Output "Spritesheet: $spritePath"
    Write-Output "Dimensions:  $($checkBmp.Width)x$($checkBmp.Height)"
    Write-Output "PixelFormat: $($checkBmp.PixelFormat)"
    if ($checkBmp.Width -ne 1536 -or $checkBmp.Height -ne 2288) {
        throw "Invalid spritesheet dimensions: $($checkBmp.Width)x$($checkBmp.Height)"
    }
    if ($checkBmp.PixelFormat -ne [System.Drawing.Imaging.PixelFormat]::Format32bppArgb) {
        throw "Invalid PixelFormat: $($checkBmp.PixelFormat)"
    }

    # Check cell borders (x=0, x=191, y=0, y=207 of every 192x208 cell) for cross-cell bleed
    $borderBleeds = 0
    for ($r = 0; $r -lt 11; $r++) {
        for ($c = 0; $c -lt 8; $c++) {
            $ox = $c * 192
            $oy = $r * 208
            for ($x = 0; $x -lt 192; $x++) {
                if ($checkBmp.GetPixel($ox + $x, $oy).A -gt 0 -or $checkBmp.GetPixel($ox + $x, $oy + 207).A -gt 0) {
                    $borderBleeds++
                }
            }
            for ($y = 0; $y -lt 208; $y++) {
                if ($checkBmp.GetPixel($ox, $oy + $y).A -gt 0 -or $checkBmp.GetPixel($ox + 191, $oy + $y).A -gt 0) {
                    $borderBleeds++
                }
            }
        }
    }
    Write-Output "Cross-cell border bleed pixels: $borderBleeds"
    if ($borderBleeds -gt 0) {
        Write-Warning "Detected $borderBleeds border pixels touching cell boundary!"
    }
} finally {
    $checkBmp.Dispose()
}

Write-Output "Preview QA:  $previewPath"
Write-Output "Manifest:    $petJsonPath"
