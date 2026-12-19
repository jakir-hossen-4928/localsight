$ErrorActionPreference = 'Stop'
$ProjectRoot = $PSScriptRoot
$Frontend = Join-Path $ProjectRoot 'frontend'
$Python = Join-Path $ProjectRoot '.venv\Scripts\python.exe'
$Manifest = Join-Path $Frontend 'package.json'
$Lockfile = Join-Path $Frontend 'package-lock.json'
$Dashboard = 'http://127.0.0.1:8000'

if (-not (Test-Path -LiteralPath $Python -PathType Leaf)) {
    throw 'Existing .venv Python was not found. Restore the project environment before running the launcher.'
}
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue) -or -not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
    throw 'Install Node.js with npm from https://nodejs.org/ and reopen PowerShell.'
}
if (-not (Test-Path -LiteralPath $Manifest) -or -not (Test-Path -LiteralPath $Lockfile)) {
    throw 'Frontend package.json or package-lock.json is missing.'
}

Push-Location -LiteralPath $Frontend
try {
    $DependencyStamp = 'node_modules/.vision-lock-sha256'
    $LockHash = (Get-FileHash -LiteralPath $Lockfile -Algorithm SHA256).Hash
    if (-not (Test-Path -LiteralPath 'node_modules/.bin/vite.cmd') -or
        -not (Test-Path -LiteralPath $DependencyStamp) -or
        ((Get-Content -LiteralPath $DependencyStamp -Raw).Trim() -ne $LockHash)) {
        & npm.cmd ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Frontend dependency installation failed.' }
        Set-Content -LiteralPath $DependencyStamp -Value $LockHash -Encoding Ascii
    }
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath 'dist/index.html' -PathType Leaf)) {
        throw 'Frontend build failed or did not produce frontend/dist/index.html.'
    }
}
finally {
    Pop-Location
}

function Test-Dashboard {
    try {
        $Status = Invoke-RestMethod -Uri "$Dashboard/api/status" -TimeoutSec 2
        if (-not $Status.camera) { return $false }
        $HomePage = Invoke-WebRequest -Uri $Dashboard -UseBasicParsing -TimeoutSec 2
        if ($HomePage.Content -notmatch 'id="root"' -or $null -eq $Status.detector.active_models) {
            throw 'An older dashboard server owns port 8000. Stop that LocalSight process and run this launcher again.'
        }
        return $true
    }
    catch {
        if ($_.Exception.Message -like 'An older dashboard server*') { throw }
        return $false
    }
}

if (-not (Test-Dashboard)) {
    $Logs = Join-Path $ProjectRoot 'runs'
    if (-not (Test-Path -LiteralPath $Logs)) { New-Item -ItemType Directory -Path $Logs | Out-Null }
    $ProcessOptions = @{
        FilePath = $Python
        ArgumentList = @('-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000')
        WorkingDirectory = $ProjectRoot
        WindowStyle = 'Hidden'
        PassThru = $true
        RedirectStandardOutput = Join-Path $Logs 'uvicorn.stdout.log'
        RedirectStandardError = Join-Path $Logs 'uvicorn.stderr.log'
    }
    $Server = Start-Process @ProcessOptions
    $Ready = $false
    for ($Attempt = 0; $Attempt -lt 40 -and -not $Server.HasExited; $Attempt++) {
        if (Test-Dashboard) { $Ready = $true; break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $Ready) {
        throw "FastAPI did not become ready. See $Logs\uvicorn.stderr.log."
    }
    Write-Host "Started FastAPI (launcher PID $($Server.Id)). Server logs are in $Logs."
}

Write-Host "LocalSight is ready at $Dashboard" -ForegroundColor Green
Start-Process $Dashboard
