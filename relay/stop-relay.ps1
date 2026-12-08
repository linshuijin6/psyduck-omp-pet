$ErrorActionPreference = "Stop"
$task = Get-ScheduledTask -TaskName "OMP-Pet-Relay" -ErrorAction SilentlyContinue
if ($task) {
    Stop-ScheduledTask -TaskName "OMP-Pet-Relay"
    Write-Output "Stopped Scheduled Task 'OMP-Pet-Relay' (and its process tree)."
} else {
    $relayDir = Split-Path -Parent $MyInvocation.MyCommand.Path
    $pidFile  = Join-Path $relayDir "relay.pid"
    if (Test-Path -LiteralPath $pidFile) {
        $relayPid = [int]((Get-Content -LiteralPath $pidFile -Raw).Trim())
        Stop-Process -Id $relayPid -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
        Write-Output "Stopped relay PID $relayPid"
    }
}
