param([string]$Python = "", [switch]$SkipModel)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

if (-not (Test-Path -LiteralPath '.venv\Scripts\python.exe')) {
    $candidate = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe'
    if ($Python) { & $Python -m venv .venv }
    elseif (Test-Path -LiteralPath $candidate) { & $candidate -m venv .venv }
    elseif (Get-Command py -ErrorAction SilentlyContinue) { & py -3.12 -m venv .venv }
    else { throw 'Install Python 3.12 from python.org, then rerun setup.ps1, or pass -Python C:\path\to\python.exe.' }
    if ($LASTEXITCODE -ne 0) { throw 'Could not create a Python 3.12 virtual environment.' }
}
$pythonExe = Join-Path (Get-Location) '.venv\Scripts\python.exe'
& $pythonExe -c "import sys; assert sys.version_info[:2] == (3, 12), 'Please use Python 3.12 for this pinned environment'"
if ($LASTEXITCODE -ne 0) { throw 'The existing virtual environment is not Python 3.12.' }
& $pythonExe -m pip install --upgrade pip
if ($LASTEXITCODE -ne 0) { throw 'pip update failed.' }
& $pythonExe -m pip install torch==2.10.0 torchaudio==2.10.0 --index-url https://download.pytorch.org/whl/cu128
if ($LASTEXITCODE -ne 0) { throw 'CUDA PyTorch installation failed.' }
& $pythonExe -m pip install -r requirements.txt
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
if (-not $SkipModel) {
    & $pythonExe -m server.benchmark --runs 2
    if ($LASTEXITCODE -ne 0) { throw 'GPU/model verification failed. See the error above.' }
}
Write-Host "`nSetup complete. Run .\scripts\start.ps1, then load the extension folder in Chrome." -ForegroundColor Green
