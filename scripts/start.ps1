param([switch]$Cpu)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$pythonExe = Join-Path (Get-Location) '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $pythonExe)) { throw 'Run .\scripts\setup.ps1 first.' }
if ($Cpu) { & $pythonExe -m server.app --device cpu }
else { & $pythonExe -m server.app }
