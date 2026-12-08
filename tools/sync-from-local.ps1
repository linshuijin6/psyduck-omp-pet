<#
.SYNOPSIS
    Read-only export from the live local OMP pet directories into this repository.
    Does NOT touch or restart any running pet or relay process, and excludes all secrets/logs/binaries.
#>
param(
    [string]$OmpRoot = (Join-Path $env:USERPROFILE ".omp")
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot

function Copy-IfPresent {
    param([string]$Src, [string]$Dst)
    if (Test-Path -LiteralPath $Src) {
        $parent = Split-Path -Parent $Dst
        if (-not (Test-Path -LiteralPath $parent)) {
            New-Item -ItemType Directory -Force -Path $parent | Out-Null
        }
        Copy-Item -LiteralPath $Src -Destination $Dst -Force
        Write-Output "Synced: $Dst"
    }
}

# Config example
Copy-IfPresent (Join-Path $OmpRoot "omp-pet\config.json") (Join-Path $repoRoot "config\config.example.json")

# Pets
$petsDir = Join-Path $OmpRoot "omp-pet\pets"
if (Test-Path -LiteralPath $petsDir) {
    Get-ChildItem -LiteralPath $petsDir -Directory | ForEach-Object {
        $petName = $_.Name
        Copy-IfPresent (Join-Path $_.FullName "pet.json") (Join-Path $repoRoot "pets\$petName\pet.json")
        Copy-IfPresent (Join-Path $_.FullName "spritesheet.png") (Join-Path $repoRoot "pets\$petName\spritesheet.png")
    }
}

# UI patch scripts
Copy-IfPresent (Join-Path $OmpRoot "omp-pet-packs\psyduck-src\apply-custom-ui.ps1") (Join-Path $repoRoot "ui-patch\apply-custom-ui.ps1")
Copy-IfPresent (Join-Path $OmpRoot "omp-pet-packs\psyduck-src\restore-factory-ui.ps1") (Join-Path $repoRoot "ui-patch\restore-factory-ui.ps1")

# Renderer & generators
Copy-IfPresent (Join-Path $OmpRoot "omp-pet-packs\psyduck-src\render-psyduck.html") (Join-Path $repoRoot "renderer\render-psyduck.html")
Copy-IfPresent (Join-Path $OmpRoot "omp-pet-packs\generate-psyduck-pet.ps1") (Join-Path $repoRoot "renderer\generate-psyduck-pet.ps1")
Copy-IfPresent (Join-Path $OmpRoot "omp-pet-packs\generate-default-pet.ps1") (Join-Path $repoRoot "renderer\generate-default-pet.ps1")
Copy-IfPresent (Join-Path $OmpRoot "omp-pet-packs\psyduck-src\bubble-ui-preview.png") (Join-Path $repoRoot "renderer\previews\bubble-ui-preview.png")

# Relay scripts (strictly excluding relay-token.txt, logs, pid, status.json, lock, launcher.exe)
foreach ($f in @("relay.ps1", "keepalive.ps1", "start-relay.ps1", "stop-relay.ps1")) {
    Copy-IfPresent (Join-Path $OmpRoot "omp-pet-relay\$f") (Join-Path $repoRoot "relay\$f")
}

# Extension reference files
Copy-IfPresent (Join-Path $OmpRoot "agent\extensions\omp-pet\package.json") (Join-Path $repoRoot "extension\package.json")
Copy-IfPresent (Join-Path $OmpRoot "agent\extensions\omp-pet\dist\index.js") (Join-Path $repoRoot "extension\dist\index.js")
Copy-IfPresent (Join-Path $OmpRoot "agent\extensions\omp-pet\docs\ANIMATION_TIMING.md") (Join-Path $repoRoot "extension\docs\ANIMATION_TIMING.md")

Write-Output "`nDone. Local running pet and relay were NOT modified."
