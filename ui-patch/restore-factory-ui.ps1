$ErrorActionPreference = "Stop"
$winBinRoot = "C:\Users\Ducker\.omp\agent\extensions\omp-pet\bin\win32-x64"
$ptrPath    = Join-Path $winBinRoot "runtime-current.txt"
[IO.File]::WriteAllText($ptrPath, "e8f33de1d566/omp-pet-runtime.exe`n", (New-Object System.Text.UTF8Encoding($false)))

Stop-ScheduledTask -TaskName "OMP-Pet-Relay" -ErrorAction SilentlyContinue
Get-Process -Name "omp-pet-runtime" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400
Start-ScheduledTask -TaskName "OMP-Pet-Relay" -ErrorAction SilentlyContinue
Write-Output "Restored factory UI runtime (e8f33de1d566/omp-pet-runtime.exe)."
