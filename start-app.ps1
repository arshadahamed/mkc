# Runs MKC Back Office in production mode (much faster than `npm run dev`).
# Builds first when the code changed since the last build, then serves on the configured port.
#   .\start-app.ps1                 # port from .env.local (APP_PORT) or 3002, output in this window
#   .\start-app.ps1 -Port 3002
#   .\start-app.ps1 -Log            # output to logs\app-YYYY-MM-DD.log (used by auto-start tasks)
#   .\start-app.ps1 -SkipBuild      # start existing .next production build without checking timestamps
# Works in Windows PowerShell 5.1 and PowerShell 7. Calls Node directly, so it also works from Task Scheduler.
param(
  [int]$Port = 0,
  [switch]$Log,
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

# Read non-secret port & dashboard path from .env.local if -Port was not explicitly passed.
$envLocal = Join-Path $PSScriptRoot ".env.local"
$envPort = 3002
$dashboardPath = "/dashboard"
if (Test-Path -LiteralPath $envLocal) {
  foreach ($line in Get-Content -LiteralPath $envLocal -ErrorAction SilentlyContinue) {
    if ($line -match '^\s*APP_PORT\s*=\s*(\d+)\s*$') {
      $candidate = [int]$matches[1]
      if ($candidate -ge 1 -and $candidate -le 65535) { $envPort = $candidate }
    } elseif ($line -match '^\s*APP_DASHBOARD_PATH\s*=\s*(/[A-Za-z0-9/_-]*)\s*$') {
      $dashboardPath = $matches[1].TrimEnd("/")
      if (-not $dashboardPath) { $dashboardPath = "/dashboard" }
    }
  }
}
if ($Port -le 0) { $Port = $envPort }

$logDir = Join-Path $PSScriptRoot "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir ("app-{0}.log" -f (Get-Date -Format "yyyy-MM-dd"))
$pidFile = Join-Path $logDir ("server-{0}.pid" -f $Port)

if ($Log) {
  # Keep two weeks of logs.
  Get-ChildItem -LiteralPath $logDir -Filter "app-*.log" -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending | Select-Object -Skip 14 | Remove-Item -Force -ErrorAction SilentlyContinue
}

function Say([string]$message) {
  $line = "{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $message
  if ($Log) { Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8 } else { Write-Host $line -ForegroundColor Cyan }
}

# Node writes UTF-8; read it as UTF-8 so symbols in Next's messages survive (no-op without a console).
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

# Runs node with the given arguments; output goes to the log (UTF-8, line by line) when -Log is set.
function Invoke-Node([string[]]$arguments) {
  if ($Log) {
    & node @arguments 2>&1 | ForEach-Object { Add-Content -LiteralPath $logFile -Value ("{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), "$_") -Encoding UTF8 }
  } else {
    & node @arguments
  }
  return $LASTEXITCODE
}

try {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js was not found on PATH. Install Node.js 20 LTS or newer." }
  if (-not (Test-Path -LiteralPath $envLocal)) {
    throw "Missing .env.local in $PSScriptRoot. Copy .env.example to .env.local and configure your database and SESSION_SECRET first."
  }
  $next = Join-Path $PSScriptRoot "node_modules\next\dist\bin\next"
  if (-not (Test-Path -LiteralPath $next)) { throw "Dependencies are missing. Run 'npm ci' or 'npm install' in $PSScriptRoot first." }

  # After a restart, give a local SQL Server up to 2 minutes to come up (skipped when none is installed here).
  $sql = Get-Service -Name "MSSQL*" -ErrorAction SilentlyContinue | Where-Object { $_.StartType -eq "Automatic" }
  if ($sql) {
    $deadline = (Get-Date).AddMinutes(2)
    while (($sql | Where-Object { $_.Status -ne "Running" }) -and (Get-Date) -lt $deadline) {
      Start-Sleep -Seconds 5
      $sql = $sql | ForEach-Object { Get-Service -Name $_.Name }
    }
  }

  # Build when there is no build yet, or source/config changed since the last build.
  $buildId = Join-Path $PSScriptRoot ".next\BUILD_ID"
  $needsBuild = -not (Test-Path -LiteralPath $buildId)
  if (-not $needsBuild -and -not $SkipBuild) {
    $built = (Get-Item -LiteralPath $buildId).LastWriteTime
    $changed = Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot "src") -Recurse -File | Where-Object { $_.LastWriteTime -gt $built } | Select-Object -First 1
    $pkgChanged = (Get-Item -LiteralPath (Join-Path $PSScriptRoot "package.json")).LastWriteTime -gt $built
    $cfgPath = Join-Path $PSScriptRoot "next.config.ts"
    $cfgChanged = (Test-Path -LiteralPath $cfgPath) -and ((Get-Item -LiteralPath $cfgPath).LastWriteTime -gt $built)
    if ($changed -or $pkgChanged -or $cfgChanged) { $needsBuild = $true }
  }
  if ($needsBuild) {
    Say "Building production bundle (code or config changed since the last build)..."
    if ((Invoke-Node @($next, "build")) -ne 0) { throw "Build failed; the app was not started." }
  }

  # Wait up to a minute for the port (e.g. an old copy shutting down), then give up so Task Scheduler can retry.
  $deadline = (Get-Date).AddMinutes(1)
  while ((Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 5 }
  $inUse = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($inUse) { throw "Port $Port is already in use by process $($inUse.OwningProcess). Run stop-busy-tunnel.bat or stop that process first." }

  Set-Content -LiteralPath $pidFile -Value $PID -Encoding ASCII
  Say "Starting MKC Back Office on http://localhost:${Port}${dashboardPath} (and this PC's network address)."
  # Omit -H 0.0.0.0 so Node binds dual-stack (::), answering IPv4 (127.0.0.1, LAN) AND IPv6 ([::1] for cloudflared localhost).
  $code = Invoke-Node @($next, "start", "-p", "$Port")
  Say "MKC Back Office stopped (exit code $code)."
  exit $code
} catch {
  Say "ERROR: $($_.Exception.Message)"
  exit 1
} finally {
  if (Test-Path -LiteralPath $pidFile) {
    $recorded = (Get-Content -Raw -LiteralPath $pidFile -ErrorAction SilentlyContinue)
    if ($recorded -and $recorded.Trim() -eq "$PID") {
      Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
    }
  }
}
