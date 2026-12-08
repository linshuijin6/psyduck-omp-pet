$ErrorActionPreference = 'Stop'

$taskName = 'OMP-Pet-Relay'
$listenEndpoint = '127.0.0.1:18923'
$psExe = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$relayScript = Join-Path $PSScriptRoot 'relay.ps1'
$statePath = Join-Path $PSScriptRoot 'status.json'
$supervisorLog = Join-Path $PSScriptRoot 'supervisor.log'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$backoff = @(2, 5, 10, 20)
$stableSeconds = 60
$childProcess = $null
$attempt = 0
$backoffIndex = 0
$lock = $null
$state = [ordered]@{
    TaskName = $taskName
    ListenEndpoint = $listenEndpoint
    SupervisorPid = $PID
    SupervisorStartedAtUtc = (Get-Process -Id $PID).StartTime.ToUniversalTime().ToString('o')
    ConsoleAttached = $null
    RelayPid = $null
    RelayStartedAtUtc = $null
    Phase = 'Starting'
    Attempt = 0
    LastExitCode = $null
    LastSessionSeconds = $null
    DelaySeconds = 0
    UpdatedAt = $null
}

function Rotate-Log([string]$Path) {
    if ((Test-Path -LiteralPath $Path) -and (Get-Item -LiteralPath $Path).Length -ge 2MB) {
        if (Test-Path -LiteralPath "$Path.2") { Remove-Item -LiteralPath "$Path.2" -Force }
        if (Test-Path -LiteralPath "$Path.1") { Move-Item -LiteralPath "$Path.1" -Destination "$Path.2" }
        Move-Item -LiteralPath $Path -Destination "$Path.1"
    }
}

function Write-Log([string]$Message) {
    Rotate-Log $supervisorLog
    [IO.File]::AppendAllText($supervisorLog, ([DateTimeOffset]::Now.ToString('o') + ' ' + $Message + [Environment]::NewLine), $utf8)
}

function Write-State {
    $state.UpdatedAt = [DateTimeOffset]::Now.ToString('o')
    $temporary = "$statePath.tmp"
    [IO.File]::WriteAllText($temporary, ($state | ConvertTo-Json), $utf8)
    if (Test-Path -LiteralPath $statePath) {
        [IO.File]::Replace($temporary, $statePath, [NullString]::Value)
    } else {
        [IO.File]::Move($temporary, $statePath)
    }
}

try {
    $lock = [IO.File]::Open((Join-Path $PSScriptRoot 'supervisor.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
} catch [IO.IOException] {
    exit 0
}

try {
    Write-Log "Supervisor starting; pid=$PID; endpoint=$listenEndpoint"
    Write-State

    [void][Reflection.Assembly]::LoadFrom((Join-Path $PSScriptRoot 'launcher.exe'))
    $state.ConsoleAttached = [ReverseTunnelJob]::HasConsole()
    if ($state.ConsoleAttached) {
        throw 'A console is attached; start the scheduled task through launcher.exe.'
    }
    Write-Log 'Supervisor has no console; terminal closure cannot deliver console control events.'

    while ($true) {
        $attempt++
        $state.Attempt = $attempt
        $state.Phase = 'StartingRelay'
        $state.DelaySeconds = 0
        $state.RelayPid = $null
        $state.RelayStartedAtUtc = $null
        Write-State
        $timer = [Diagnostics.Stopwatch]::StartNew()
        $stable = $false
        $exitCode = $null

        try {
            $info = New-Object Diagnostics.ProcessStartInfo
            $info.FileName = $psExe
            $info.WorkingDirectory = $PSScriptRoot
            $info.UseShellExecute = $false
            $info.CreateNoWindow = $true
            $info.RedirectStandardError = $true
            $info.Arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $relayScript + '" -Port 18923'
            $childProcess = [Diagnostics.Process]::Start($info)
            $state.RelayPid = $childProcess.Id
            $state.RelayStartedAtUtc = $childProcess.StartTime.ToUniversalTime().ToString('o')
            $state.Phase = 'Running'
            Write-State
            Write-Log "Relay started; attempt=$attempt; relay_pid=$($childProcess.Id)"

            $pendingLine = $childProcess.StandardError.ReadLineAsync()
            while (-not $childProcess.HasExited -or $null -ne $pendingLine) {
                while ($null -ne $pendingLine -and $pendingLine.IsCompleted) {
                    $line = $pendingLine.GetAwaiter().GetResult()
                    if ($null -eq $line) {
                        $pendingLine = $null
                    } else {
                        if ($line.Length -gt 8192) { $line = $line.Substring(0, 8192) + ' [truncated]' }
                        Write-Log ("relay stderr: " + $line)
                        $pendingLine = $childProcess.StandardError.ReadLineAsync()
                    }
                }
                if (-not $childProcess.HasExited) {
                    [void]$childProcess.WaitForExit(250)
                } elseif ($null -ne $pendingLine) {
                    Start-Sleep -Milliseconds 25
                }
                if (-not $stable -and -not $childProcess.HasExited -and $timer.Elapsed.TotalSeconds -ge $stableSeconds) {
                    $stable = $true
                    $backoffIndex = 0
                    $state.Phase = 'Stable'
                    Write-State
                    Write-Log "Relay alive for ${stableSeconds}s; retry backoff reset; relay_pid=$($childProcess.Id)"
                }
            }
            $childProcess.WaitForExit()
            $exitCode = $childProcess.ExitCode
        } catch {
            Write-Log ("Relay attempt failed: " + $_.Exception.Message)
            if ($null -ne $childProcess -and -not $childProcess.HasExited) {
                $childProcess.Kill()
                $childProcess.WaitForExit()
            }
        } finally {
            $timer.Stop()
            if ($null -ne $childProcess) { $childProcess.Dispose(); $childProcess = $null }
        }

        $delay = $backoff[$backoffIndex]
        $backoffIndex = [Math]::Min($backoffIndex + 1, $backoff.Length - 1)
        $state.RelayPid = $null
        $state.RelayStartedAtUtc = $null
        $state.Phase = 'Backoff'
        $state.LastExitCode = $exitCode
        $state.LastSessionSeconds = [Math]::Round($timer.Elapsed.TotalSeconds, 2)
        $state.DelaySeconds = $delay
        Write-State
        Write-Log "Relay exited; attempt=$attempt; exit_code=$exitCode; duration_s=$($state.LastSessionSeconds); retry_in_s=$delay"
        Start-Sleep -Seconds $delay
    }
} catch {
    Write-Log ("Supervisor fatal error: " + $_.Exception.Message)
    throw
} finally {
    if ($null -ne $childProcess) {
        if (-not $childProcess.HasExited) { $childProcess.Kill(); $childProcess.WaitForExit() }
        $childProcess.Dispose()
    }
    $state.Phase = 'Stopped'
    $state.RelayPid = $null
    $state.RelayStartedAtUtc = $null
    Write-State
    Write-Log "Supervisor stopped; pid=$PID"
    if ($null -ne $lock) { $lock.Dispose() }
}
