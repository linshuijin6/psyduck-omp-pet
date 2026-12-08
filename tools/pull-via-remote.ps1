<#
.SYNOPSIS
    Pulls the latest GitHub commits on vscode-3014:~/psyduck-omp-pet and syncs them back into D:\psyduck-omp-pet.
    Does NOT modify the live running pet; run .\tools\deploy-to-local.ps1 afterwards to upgrade safely.
#>
param(
    [string]$RemoteHost = "vscode-3014",
    [string]$RemoteDir = "~/psyduck-omp-pet",
    [string]$Branch = "main",
    [switch]$DeployAfterPull,
    [switch]$DryRunDeploy
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$sshExe = "$env:SystemRoot\System32\OpenSSH\ssh.exe"
$scpExe = "$env:SystemRoot\System32\OpenSSH\scp.exe"
$tarExe = "$env:SystemRoot\System32\tar.exe"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$tag = [guid]::NewGuid().ToString("N").Substring(0, 6)
$tmpSh    = Join-Path $env:TEMP "psyduck-pull-$tag.sh"
$tmpTar   = Join-Path $env:TEMP "psyduck-pull-$tag.tar.gz"
$stageDir = Join-Path $env:TEMP "psyduck-stage-$tag"

$remoteScript = @"
set -e
cd $RemoteDir
git fetch origin
git checkout '$Branch'
git pull --ff-only origin '$Branch'
git log -n 5 --oneline
tar -czf /tmp/psyduck-pull-$tag.tar.gz --exclude='.git' -C $RemoteDir .
"@ -replace "`r`n", "`n"

Write-Output "Pulling latest '$Branch' from GitHub on ${RemoteHost}:${RemoteDir}..."
try {
    [IO.File]::WriteAllText($tmpSh, $remoteScript + "`n", $utf8NoBom)
    & $scpExe -q -o BatchMode=yes $tmpSh "${RemoteHost}:/tmp/psyduck-pull-$tag.sh"
    if ($LASTEXITCODE -ne 0) { throw "scp script upload failed" }

    & $sshExe -T -o BatchMode=yes $RemoteHost "bash /tmp/psyduck-pull-$tag.sh; rc=`$?; rm -f /tmp/psyduck-pull-$tag.sh; exit `$rc"
    if ($LASTEXITCODE -ne 0) { throw "Remote git pull failed with exit code $LASTEXITCODE" }

    & $scpExe -q -o BatchMode=yes "${RemoteHost}:/tmp/psyduck-pull-$tag.tar.gz" $tmpTar
    if ($LASTEXITCODE -ne 0) { throw "scp download failed" }
    & $sshExe -T -o BatchMode=yes $RemoteHost "rm -f /tmp/psyduck-pull-$tag.tar.gz"

    New-Item -ItemType Directory -Force -Path $stageDir | Out-Null
    & $tarExe -xzf $tmpTar -C $stageDir
    if ($LASTEXITCODE -ne 0) { throw "tar extract failed" }

    # Replace working tree contents cleanly (preserve any local .git if present)
    Get-ChildItem -LiteralPath $repoRoot -Force | Where-Object { $_.Name -ne ".git" } | Remove-Item -Recurse -Force
    Get-ChildItem -LiteralPath $stageDir -Force | ForEach-Object {
        Move-Item -LiteralPath $_.FullName -Destination (Join-Path $repoRoot $_.Name) -Force
    }
    Write-Output "`nSynced latest GitHub files into $repoRoot."
} finally {
    Remove-Item -Force $tmpSh -ErrorAction SilentlyContinue
    Remove-Item -Force $tmpTar -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $stageDir -ErrorAction SilentlyContinue
}

if ($DeployAfterPull) {
    $psExe = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    if ($DryRunDeploy) {
        & $psExe -NoProfile -ExecutionPolicy Bypass -File "$PSScriptRoot\deploy-to-local.ps1" -DryRun
    } else {
        & $psExe -NoProfile -ExecutionPolicy Bypass -File "$PSScriptRoot\deploy-to-local.ps1"
    }
} else {
    Write-Output "Next step: preview with 'powershell -ExecutionPolicy Bypass -File .\tools\deploy-to-local.ps1 -DryRun', then apply without -DryRun."
}
