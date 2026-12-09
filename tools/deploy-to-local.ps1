<#
.SYNOPSIS
    Safely deploys updates from this repository to the live local Windows OMP pet installation.

.DESCRIPTION
    - Compares SHA-256 hashes and only updates files that actually changed.
    - Backs up overwritten live files to C:\Users\<user>\.omp\omp-pet-backups\<timestamp>\ before writing.
    - Strictly preserves live secrets & runtime state (relay-token.txt, logs, pid, launcher.exe, config.json).
    - Re-applies the UI runtime patch ONLY when ui-patch/apply-custom-ui.ps1 changed (or -ForceUiPatch is set).
    - Restarts OMP-Pet-Relay ONLY when relay scripts changed or UI patch was re-applied (or -ForceRelayRestart).

.EXAMPLE
    .\tools\deploy-to-local.ps1 -DryRun
    .\tools\deploy-to-local.ps1
    .\tools\deploy-to-local.ps1 -ForceUiPatch
#>
param(
    [string]$OmpRoot = (Join-Path $env:USERPROFILE ".omp"),
    [switch]$DryRun,
    [switch]$SkipPets,
    [switch]$SkipUiPatch,
    [switch]$SkipRelay,
    [switch]$SkipSkin,
    [switch]$ForceUiPatch,
    [switch]$ForceRelayRestart,
    [switch]$UpdateConfig,
    [switch]$NoBackup
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupRoot = Join-Path $OmpRoot "omp-pet-backups\$stamp"
$script:backupCreated = $false

function Get-HashOrNull([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}

function Sync-FileSafe {
    param(
        [string]$Src,
        [string]$Dst,
        [string]$Label
    )
    if (-not (Test-Path -LiteralPath $Src)) { return $false }
    $srcHash = Get-HashOrNull $Src
    $dstHash = Get-HashOrNull $Dst
    if ($srcHash -eq $dstHash) { return $false }

    if ($DryRun) {
        Write-Output "[DRY-RUN] Would update $Label -> $Dst"
        return $true
    }

    if (-not $NoBackup -and (Test-Path -LiteralPath $Dst)) {
        $rel = $Dst.Substring($OmpRoot.Length).TrimStart('\')
        $bakPath = Join-Path $backupRoot $rel
        $bakDir = Split-Path -Parent $bakPath
        if (-not (Test-Path -LiteralPath $bakDir)) {
            New-Item -ItemType Directory -Force -Path $bakDir | Out-Null
        }
        Copy-Item -LiteralPath $Dst -Destination $bakPath -Force
        $script:backupCreated = $true
    }

    $dstDir = Split-Path -Parent $Dst
    if (-not (Test-Path -LiteralPath $dstDir)) {
        New-Item -ItemType Directory -Force -Path $dstDir | Out-Null
    }
    Copy-Item -LiteralPath $Src -Destination $Dst -Force
    Write-Output "[UPDATED] $Label -> $Dst"
    return $true
}

$petsChanged = $false
$uiScriptChanged = $false
$relayChanged = $false

# 1. Pets -> omp-pet/pets AND omp-pet-packs
if (-not $SkipPets) {
    $petsRepoDir = Join-Path $repoRoot "pets"
    if (Test-Path -LiteralPath $petsRepoDir) {
        Get-ChildItem -LiteralPath $petsRepoDir -Directory | ForEach-Object {
            $petName = $_.Name
            foreach ($fileName in @("pet.json", "spritesheet.png")) {
                $src = Join-Path $_.FullName $fileName
                $c1 = Sync-FileSafe $src (Join-Path $OmpRoot "omp-pet\pets\$petName\$fileName") "pet/$petName/$fileName (live)"
                $c2 = Sync-FileSafe $src (Join-Path $OmpRoot "omp-pet-packs\$petName\$fileName") "pet/$petName/$fileName (pack)"
                if ($c1 -or $c2) { $petsChanged = $true }
            }
        }
    }
    # Renderer scripts
    [void](Sync-FileSafe (Join-Path $repoRoot "renderer\render-psyduck.html") (Join-Path $OmpRoot "omp-pet-packs\psyduck-src\render-psyduck.html") "renderer/render-psyduck.html")
    [void](Sync-FileSafe (Join-Path $repoRoot "renderer\generate-psyduck-pet.ps1") (Join-Path $OmpRoot "omp-pet-packs\generate-psyduck-pet.ps1") "renderer/generate-psyduck-pet.ps1")
    [void](Sync-FileSafe (Join-Path $repoRoot "renderer\generate-default-pet.ps1") (Join-Path $OmpRoot "omp-pet-packs\generate-default-pet.ps1") "renderer/generate-default-pet.ps1")
}

# 2. Optional config.json (never overwritten by default)
if ($UpdateConfig) {
    [void](Sync-FileSafe (Join-Path $repoRoot "config\config.example.json") (Join-Path $OmpRoot "omp-pet\config.json") "config.json")
}

# 3. UI patch scripts -> omp-pet-packs/psyduck-src
if (-not $SkipUiPatch) {
    $applyDst = Join-Path $OmpRoot "omp-pet-packs\psyduck-src\apply-custom-ui.ps1"
    $restoreDst = Join-Path $OmpRoot "omp-pet-packs\psyduck-src\restore-factory-ui.ps1"
    if (Sync-FileSafe (Join-Path $repoRoot "ui-patch\apply-custom-ui.ps1") $applyDst "ui-patch/apply-custom-ui.ps1") {
        $uiScriptChanged = $true
    }
    [void](Sync-FileSafe (Join-Path $repoRoot "ui-patch\restore-factory-ui.ps1") $restoreDst "ui-patch/restore-factory-ui.ps1")
}

# 4. Relay scripts -> omp-pet-relay (strictly preserve relay-token.txt, logs, launcher.exe, etc.)
if (-not $SkipRelay) {
    foreach ($f in @("relay.ps1", "keepalive.ps1", "start-relay.ps1", "stop-relay.ps1")) {
        if (Sync-FileSafe (Join-Path $repoRoot "relay\$f") (Join-Path $OmpRoot "omp-pet-relay\$f") "relay/$f") {
            $relayChanged = $true
        }
    }
}

# 4b. Skin files -> omp-pet\skin (served by the relay at /skin/<name>, loaded by the UI patch at startup)
$skinChanged = $false
if (-not $SkipSkin) {
    $skinSrc = Join-Path $repoRoot "skin"
    if (Test-Path -LiteralPath $skinSrc) {
        foreach ($item in Get-ChildItem -LiteralPath $skinSrc -File | Where-Object { $_.Extension -in @(".css", ".js", ".json", ".png", ".webp", ".svg") }) {
            if (Sync-FileSafe $item.FullName (Join-Path $OmpRoot "omp-pet\skin\$($item.Name)") "skin/$($item.Name)") {
                $skinChanged = $true
            }
        }
    }
}

# 5. Apply UI runtime patch if needed (this atomically creates a new slot & restarts OMP-Pet-Relay)
$restartedByUiPatch = $false
if (-not $SkipUiPatch -and ($uiScriptChanged -or $ForceUiPatch)) {
    $applyDst = Join-Path $OmpRoot "omp-pet-packs\psyduck-src\apply-custom-ui.ps1"
    if ($DryRun) {
        Write-Output "[DRY-RUN] Would run $applyDst (builds new content-addressed runtime slot & restarts OMP-Pet-Relay)"
    } else {
        Write-Output "`nApplying custom UI runtime patch via $applyDst ..."
        & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $applyDst
        if ($LASTEXITCODE -ne 0) {
            throw "apply-custom-ui.ps1 failed with exit code $LASTEXITCODE! Live backup is at: $backupRoot"
        }
        $restartedByUiPatch = $true
    }
}

# 6. Restart relay if relay scripts changed and UI patch did not already restart it
if (($relayChanged -or $ForceRelayRestart) -and -not $restartedByUiPatch) {
    $stopScript  = Join-Path $OmpRoot "omp-pet-relay\stop-relay.ps1"
    $startScript = Join-Path $OmpRoot "omp-pet-relay\start-relay.ps1"
    if ($DryRun) {
        Write-Output "[DRY-RUN] Would restart OMP-Pet-Relay via stop-relay.ps1 / start-relay.ps1"
    } else {
        Write-Output "`nRestarting OMP-Pet-Relay..."
        & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $stopScript
        Start-Sleep -Milliseconds 400
        & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $startScript
    }
}

# 7. Skin changed but nothing restarted the pet: restart only the pet window so it reloads the skin.
#    The relay relaunches it (and shows it) on the next OMP heartbeat, within about 5 seconds.
if ($skinChanged -and -not $restartedByUiPatch -and -not ($relayChanged -or $ForceRelayRestart)) {
    if ($DryRun) {
        Write-Output "[DRY-RUN] Would restart the pet window (omp-pet-runtime) to reload the skin"
    } else {
        Write-Output "`nRestarting the pet window to load the new skin..."
        Get-Process -Name "omp-pet-runtime" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    }
}

Write-Output ""
if ($script:backupCreated) {
    Write-Output "Backup saved to: $backupRoot"
}
if (-not $petsChanged -and -not $uiScriptChanged -and -not $relayChanged -and -not $skinChanged -and -not $ForceUiPatch -and -not $ForceRelayRestart) {
    Write-Output "Everything is already up to date. No live files or processes were touched."
} elseif ($DryRun) {
    Write-Output "Dry-run complete. Re-run without -DryRun to apply changes."
} else {
    Write-Output "Deployment complete! If only pet spritesheets changed, run '/pet reload' or switch pets in OMP if needed."
}
