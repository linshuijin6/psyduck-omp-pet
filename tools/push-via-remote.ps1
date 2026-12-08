<#
.SYNOPSIS
    Syncs this local repository to vscode-3014:~/psyduck-omp-pet, commits changes, and pushes to GitHub.
    Does NOT touch the live running pet under ~/.omp.
#>
param(
    [string]$RemoteHost = "vscode-3014",
    [string]$RemoteDir = "~/psyduck-omp-pet",
    [string]$RemoteUrl = "",
    [string]$Message = "chore: sync local updates",
    [string]$Branch = "main",
    [switch]$SyncFromLocalFirst,
    [switch]$NoPush
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot

if ($SyncFromLocalFirst) {
    & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$PSScriptRoot\sync-from-local.ps1"
    if ($LASTEXITCODE -ne 0) { throw "sync-from-local.ps1 failed" }
}

$tarExe = "$env:SystemRoot\System32\tar.exe"
$sshExe = "$env:SystemRoot\System32\OpenSSH\ssh.exe"
$scpExe = "$env:SystemRoot\System32\OpenSSH\scp.exe"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$tag = [guid]::NewGuid().ToString("N").Substring(0, 6)
$tmpTar = Join-Path $env:TEMP "psyduck-push-$tag.tar.gz"
$tmpSh  = Join-Path $env:TEMP "psyduck-push-$tag.sh"

$safeMsg = $Message.Replace("'", "'""'""'")
$remoteUrlBlock = if ($RemoteUrl) {
    "if git remote get-url origin >/dev/null 2>&1; then git remote set-url origin '$RemoteUrl'; else git remote add origin '$RemoteUrl'; fi"
} else {
    ":"
}
$pushCmd = if ($NoPush) { "echo 'Skipping git push (-NoPush)'" } else { "git push -u origin '$Branch'" }

$remoteScript = @"
set -e
mkdir -p $RemoteDir
cd $RemoteDir
find . -mindepth 1 -maxdepth 1 ! -name '.git' -exec rm -rf {} +
tar -xzf /tmp/psyduck-sync-$tag.tar.gz -C $RemoteDir
rm -f /tmp/psyduck-sync-$tag.tar.gz
if [ ! -d .git ]; then
  git init
  git symbolic-ref HEAD refs/heads/$Branch
fi
$remoteUrlBlock
git add -A
if git diff --cached --quiet; then
  echo 'No changes to commit.'
else
  git commit -m '$safeMsg'
fi
git status -sb
if git remote get-url origin >/dev/null 2>&1; then
  $pushCmd
else
  echo 'No git remote "origin" configured yet. Pass -RemoteUrl <ssh-url> to set origin and push.'
fi
"@ -replace "`r`n", "`n"

Write-Output "Streaming $repoRoot -> ${RemoteHost}:${RemoteDir} (preserving remote .git)..."
try {
    & $tarExe -czf $tmpTar --exclude ".git" -C $repoRoot .
    if ($LASTEXITCODE -ne 0) { throw "tar pack failed" }
    [IO.File]::WriteAllText($tmpSh, $remoteScript + "`n", $utf8NoBom)

    & $scpExe -q -o BatchMode=yes $tmpTar "${RemoteHost}:/tmp/psyduck-sync-$tag.tar.gz"
    if ($LASTEXITCODE -ne 0) { throw "scp tar upload failed" }
    & $scpExe -q -o BatchMode=yes $tmpSh "${RemoteHost}:/tmp/psyduck-push-$tag.sh"
    if ($LASTEXITCODE -ne 0) { throw "scp script upload failed" }

    & $sshExe -T -o BatchMode=yes $RemoteHost "bash /tmp/psyduck-push-$tag.sh; rc=`$?; rm -f /tmp/psyduck-push-$tag.sh /tmp/psyduck-sync-$tag.tar.gz; exit `$rc"
    if ($LASTEXITCODE -ne 0) { throw "Remote git sync/push failed with exit code $LASTEXITCODE" }
} finally {
    Remove-Item -Force $tmpTar -ErrorAction SilentlyContinue
    Remove-Item -Force $tmpSh -ErrorAction SilentlyContinue
}
