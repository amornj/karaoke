$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
New-Item -ItemType Directory -Path dist -Force | Out-Null
$env:UNVOCAL_BUILD = Join-Path (Get-Location) 'dist\unvocal-0.5.0'
node scripts/build-unvocal.mjs
if ($LASTEXITCODE) { throw 'Unvocal build failed.' }
Compress-Archive -Path dist\unvocal-0.5.0\* -DestinationPath dist\unvocal-0.5.0.zip -Force
Write-Host 'Created dist\unvocal-0.5.0.zip (manifest.json is at the ZIP root).'
