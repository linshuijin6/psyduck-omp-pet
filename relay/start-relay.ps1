param(
    [int]$Port = 18923,
    [switch]$Foreground
)

$ErrorActionPreference = "Stop"

$relayDir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$relayPs1  = Join-Path $relayDir "relay.ps1"
$tokenFile = Join-Path $relayDir "relay-token.txt"

if ($Foreground) {
    & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $relayPs1 -Port $Port
    exit $LASTEXITCODE
}

$task = Get-ScheduledTask -TaskName "OMP-Pet-Relay" -ErrorAction SilentlyContinue
if ($task) {
    Start-ScheduledTask -TaskName "OMP-Pet-Relay"
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 200
        $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
        if ($conn) {
            Write-Output "OMP-Pet-Relay scheduled task is running on http://127.0.0.1:$Port (PID: $($conn[0].OwningProcess))"
            Write-Output "Token file: $tokenFile"
            exit 0
        }
    }
    throw "Timed out waiting for OMP-Pet-Relay scheduled task to listen on 127.0.0.1:$Port"
}

$launcher = Join-Path $relayDir "launcher.exe"
if (Test-Path -LiteralPath $launcher) {
    Start-Process -FilePath $launcher -WorkingDirectory $relayDir
    Write-Output "Started OMP-Pet-Relay via launcher.exe"
} else {
    Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", "`"$relayPs1`"", "-Port", "$Port") -WindowStyle Hidden
    Write-Output "Started OMP-Pet-Relay standalone"
}
