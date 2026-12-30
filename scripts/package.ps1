$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
New-Item -ItemType Directory -Path dist -Force | Out-Null
Compress-Archive -Path extension\* -DestinationPath dist\local-karaoke-extension.zip -Force
Write-Host 'Created dist\local-karaoke-extension.zip (unzip, then Load unpacked in Chrome).'
