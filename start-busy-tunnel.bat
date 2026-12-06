@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM ============================================================================
REM MKC Trade Center Back Office - Native Windows Production Launcher
REM
REM Starts:
REM   1. MKC Back Office production server (default: http://localhost:3002/dashboard)
REM   2. Cloudflare Tunnel using existing configuration (default: https://busy.mkctc.cc/dashboard)
REM
REM Settings are loaded from .env.local (never printing any secrets to the terminal).
REM
REM Usage:
REM   start-busy-tunnel.bat                 Start server + tunnel & open dashboard
REM   start-busy-tunnel.bat /no-browser     Start without opening browser (Startup / Task Scheduler)
REM   start-busy-tunnel.bat /restart        Gracefully restart configured server & tunnel
REM   start-busy-tunnel.bat /local-only     Start local server only (skip Cloudflare Tunnel)
REM ============================================================================

set "APP_DIR=%~dp0"
cd /d "%APP_DIR%"

REM ---- Defaults (overridden cleanly by non-secret values in .env.local) ----
set "APP_PORT=3002"
set "LOCAL_APP_URL="
set "PUBLIC_APP_URL=https://busy.mkctc.cc"
set "APP_DASHBOARD_PATH=/dashboard"
set "CLOUDFLARE_TUNNEL_MODE=token"
set "CLOUDFLARE_TUNNEL_NAME=busy"
set "CLOUDFLARE_TOKEN_FILE="
set "CLOUDFLARE_CONFIG_FILE="

set "OPEN_BROWSER=1"
set "DO_RESTART=0"
set "LOCAL_ONLY=0"

for %%A in (%*) do (
  if /I "%%~A"=="/no-browser" set "OPEN_BROWSER=0"
  if /I "%%~A"=="/silent" set "OPEN_BROWSER=0"
  if /I "%%~A"=="/restart" set "DO_RESTART=1"
  if /I "%%~A"=="/local-only" set "LOCAL_ONLY=1"
)

REM ---- Load ONLY allowlisted non-secret settings from .env.local ----
if exist "%APP_DIR%.env.local" (
  for /f "usebackq eol=# tokens=1,* delims==" %%K in ("%APP_DIR%.env.local") do (
    set "K=%%~K"
    set "V=%%~L"
    if /I "!K!"=="APP_PORT" if not "!V!"=="" set "APP_PORT=!V!"
    if /I "!K!"=="LOCAL_APP_URL" if not "!V!"=="" set "LOCAL_APP_URL=!V!"
    if /I "!K!"=="PUBLIC_APP_URL" if not "!V!"=="" set "PUBLIC_APP_URL=!V!"
    if /I "!K!"=="APP_DASHBOARD_PATH" if not "!V!"=="" set "APP_DASHBOARD_PATH=!V!"
    if /I "!K!"=="CLOUDFLARE_TUNNEL_MODE" if not "!V!"=="" set "CLOUDFLARE_TUNNEL_MODE=!V!"
    if /I "!K!"=="CLOUDFLARE_TUNNEL_NAME" if not "!V!"=="" set "CLOUDFLARE_TUNNEL_NAME=!V!"
    if /I "!K!"=="CLOUDFLARE_TOKEN_FILE" if not "!V!"=="" set "CLOUDFLARE_TOKEN_FILE=!V!"
    if /I "!K!"=="CLOUDFLARE_CONFIG_FILE" if not "!V!"=="" set "CLOUDFLARE_CONFIG_FILE=!V!"
  )
)

if not defined LOCAL_APP_URL set "LOCAL_APP_URL=http://localhost:%APP_PORT%"
if "%LOCAL_APP_URL:~-1%"=="/" set "LOCAL_APP_URL=%LOCAL_APP_URL:~0,-1%"
if "%PUBLIC_APP_URL:~-1%"=="/" set "PUBLIC_APP_URL=%PUBLIC_APP_URL:~0,-1%"
if not "%APP_DASHBOARD_PATH:~0,1%"=="/" set "APP_DASHBOARD_PATH=/%APP_DASHBOARD_PATH%"

set "LOCAL_URL=%LOCAL_APP_URL%%APP_DASHBOARD_PATH%"
set "PUBLIC_URL=%PUBLIC_APP_URL%%APP_DASHBOARD_PATH%"
set "TUNNEL_NAME=%CLOUDFLARE_TUNNEL_NAME%"
set "TOKEN_FILE=%CLOUDFLARE_TOKEN_FILE%"
if not defined TOKEN_FILE set "TOKEN_FILE=%USERPROFILE%\.cloudflared\%TUNNEL_NAME%.token"
set "CONFIG_FILE=%CLOUDFLARE_CONFIG_FILE%"
if not defined CONFIG_FILE set "CONFIG_FILE=%USERPROFILE%\.cloudflared\config.yml"
set "LOG_DIR=%APP_DIR%logs"
set "TUNNEL_PID_FILE=%LOG_DIR%\tunnel-%TUNNEL_NAME%.pid"

title MKC Trade Center Back Office - localhost:%APP_PORT%

echo.
echo ============================================================================
echo   MKC Trade Center Back Office - Production Startup
echo ============================================================================
echo   App Folder  : %APP_DIR%
echo   Local URL   : %LOCAL_URL%
if "%LOCAL_ONLY%"=="0" (
  echo   Public URL  : %PUBLIC_URL%
  echo   Tunnel      : %TUNNEL_NAME% ^(mode: %CLOUDFLARE_TUNNEL_MODE%^)
) else (
  echo   Tunnel      : Skipped ^(/local-only^)
)
echo ============================================================================
echo.

REM ---- 1. Verify Node.js, .env.local, dependencies, and start-app.ps1 ----
where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js was not found on PATH. Install Node.js 20 LTS or newer and try again.
  goto :fail
)

if not exist "%APP_DIR%.env.local" (
  echo [ERROR] Missing "%APP_DIR%.env.local".
  echo         Copy ".env.example" to ".env.local" and configure SQL Server + SESSION_SECRET first.
  goto :fail
)

if not exist "%APP_DIR%node_modules\next\dist\bin\next" (
  echo [ERROR] Dependencies are not installed in "%APP_DIR%node_modules".
  echo         Open a terminal in "%APP_DIR%" and run: npm ci
  goto :fail
)

if not exist "%APP_DIR%start-app.ps1" (
  echo [ERROR] Missing "%APP_DIR%start-app.ps1".
  goto :fail
)

if not exist "%LOG_DIR%" mkdir "%LOG_DIR%" >nul 2>&1

REM ---- 2. Verify Cloudflare Tunnel prerequisites (unless /local-only) ----
set "CLOUDFLARED="
set "USE_TOKEN_FILE=0"
set "USE_TOKEN_ENV=0"

if "%LOCAL_ONLY%"=="0" (
  for /f "delims=" %%I in ('where cloudflared 2^>nul') do (
    if not defined CLOUDFLARED set "CLOUDFLARED=%%I"
  )
  if not defined CLOUDFLARED if exist "C:\Program Files (x86)\cloudflared\cloudflared.exe" set "CLOUDFLARED=C:\Program Files (x86)\cloudflared\cloudflared.exe"
  if not defined CLOUDFLARED if exist "C:\Program Files\cloudflared\cloudflared.exe" set "CLOUDFLARED=C:\Program Files\cloudflared\cloudflared.exe"

  if not defined CLOUDFLARED (
    echo [ERROR] cloudflared.exe was not found.
    echo         Install Cloudflare Tunnel ^(cloudflared^) or run with /local-only for local access.
    goto :fail
  )

  if /I "%CLOUDFLARE_TUNNEL_MODE%"=="config" (
    if not exist "%CONFIG_FILE%" (
      echo [ERROR] Cloudflare config file not found: "%CONFIG_FILE%"
      echo         Set CLOUDFLARE_CONFIG_FILE in .env.local or switch CLOUDFLARE_TUNNEL_MODE=token.
      goto :fail
    )
  ) else (
    if exist "%TOKEN_FILE%" (
      set "USE_TOKEN_FILE=1"
    ) else if defined CLOUDFLARE_BUSY_TOKEN (
      set "USE_TOKEN_ENV=1"
    ) else (
      echo [ERROR] Cloudflare tunnel token not found.
      echo         Save your "%TUNNEL_NAME%" tunnel token to: "%TOKEN_FILE%"
      echo         Or set the CLOUDFLARE_BUSY_TOKEN environment variable, or run with /local-only.
      goto :fail
    )
  )
)

REM ---- 3. Optional /restart: gracefully stop existing port & managed tunnel ----
if "%DO_RESTART%"=="1" (
  echo [INFO] Stopping existing port %APP_PORT% server and "%TUNNEL_NAME%" tunnel...
  call "%APP_DIR%stop-busy-tunnel.bat" /quiet
  ping -n 3 127.0.0.1 >nul
)

REM ---- 4. Start MKC Back Office production server on configured port ----
powershell -NoProfile -Command "if (Get-NetTCPConnection -LocalPort %APP_PORT% -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"
if errorlevel 1 (
  echo [1/3] Starting MKC Back Office server on port %APP_PORT%...
  start "MKC Back Office Server (localhost:%APP_PORT%)" /D "%APP_DIR%" powershell.exe -NoProfile -ExecutionPolicy Bypass -NoExit -File "%APP_DIR%start-app.ps1" -Port %APP_PORT%
) else (
  echo [1/3] MKC Back Office server is already listening on port %APP_PORT%.
)

REM ---- 5. Wait for /api/health (or /login fallback) to answer HTTP 200 ----
echo [2/3] Waiting for %LOCAL_URL% to become ready...
powershell -NoProfile -Command "$deadline = (Get-Date).AddSeconds(150); $ok = $false; while ((Get-Date) -lt $deadline) { foreach ($u in @('http://127.0.0.1:%APP_PORT%/api/health', 'http://127.0.0.1:%APP_PORT%/login')) { try { $r = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 3; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch {} }; if ($ok) { break }; Start-Sleep -Seconds 2 }; if ($ok) { exit 0 } else { exit 1 }"
if errorlevel 1 (
  echo [ERROR] Server on port %APP_PORT% did not become ready within 150 seconds.
  echo         Check the "MKC Back Office Server (localhost:%APP_PORT%)" window for details.
  goto :fail
)
echo       Server is ready at %LOCAL_URL%

REM ---- 6. Start Cloudflare Tunnel without exposing tokens on the command line ----
if "%LOCAL_ONLY%"=="1" (
  echo [3/3] Skipping Cloudflare Tunnel ^(/local-only mode^).
  goto :ready
)

powershell -NoProfile -Command ^
  "$pidFile = '%TUNNEL_PID_FILE%';" ^
  "$mode = '%CLOUDFLARE_TUNNEL_MODE%';" ^
  "$tName = '%TUNNEL_NAME%';" ^
  "$tokFile = '%TOKEN_FILE%';" ^
  "$cfgFile = '%CONFIG_FILE%';" ^
  "$running = $false;" ^
  "if (Test-Path -LiteralPath $pidFile) {" ^
  "  $saved = (Get-Content -Raw -LiteralPath $pidFile -ErrorAction SilentlyContinue).Trim();" ^
  "  if ($saved -match '^\d+$') {" ^
  "    $proc = Get-Process -Id ([int]$saved) -ErrorAction SilentlyContinue;" ^
  "    if ($proc -and $proc.ProcessName -eq 'cloudflared') { $running = $true }" ^
  "  }" ^
  "}" ^
  "if (-not $running) {" ^
  "  $procs = Get-CimInstance Win32_Process -Filter \"Name='cloudflared.exe'\" -ErrorAction SilentlyContinue;" ^
  "  if ($mode -ieq 'config') {" ^
  "    $match = $procs | Where-Object { $_.CommandLine -and ($_.CommandLine.Contains($cfgFile) -or $_.CommandLine -match ('\brun\s+' + [regex]::Escape($tName) + '(\s|$)')) };" ^
  "    if ($match) { $running = $true }" ^
  "  } else {" ^
  "    $tok = if (Test-Path -LiteralPath $tokFile) { (Get-Content -Raw -LiteralPath $tokFile -ErrorAction SilentlyContinue).Trim() } else { $env:CLOUDFLARE_BUSY_TOKEN };" ^
  "    $match = $procs | Where-Object { $_.CommandLine -and ($_.CommandLine.Contains($tokFile) -or ($tok -and $_.CommandLine.Contains($tok))) };" ^
  "    if ($match) { $running = $true }" ^
  "  }" ^
  "}" ^
  "if ($running) { exit 0 } else { exit 1 }"

if errorlevel 1 (
  echo [3/3] Starting Cloudflare Tunnel "%TUNNEL_NAME%"...
  if /I "%CLOUDFLARE_TUNNEL_MODE%"=="config" (
    powershell -NoProfile -Command ^
      "$p = Start-Process -FilePath '%CLOUDFLARED%' -ArgumentList @('tunnel','--no-autoupdate','--config','%CONFIG_FILE%','run','%TUNNEL_NAME%') -WorkingDirectory '%APP_DIR%' -PassThru;" ^
      "Set-Content -LiteralPath '%TUNNEL_PID_FILE%' -Value $p.Id -Encoding ASCII"
  ) else if "%USE_TOKEN_FILE%"=="1" (
    powershell -NoProfile -Command ^
      "$p = Start-Process -FilePath '%CLOUDFLARED%' -ArgumentList @('tunnel','--no-autoupdate','run','--token-file','%TOKEN_FILE%') -WorkingDirectory '%APP_DIR%' -PassThru;" ^
      "Set-Content -LiteralPath '%TUNNEL_PID_FILE%' -Value $p.Id -Encoding ASCII"
  ) else (
    powershell -NoProfile -Command ^
      "$env:TUNNEL_TOKEN = $env:CLOUDFLARE_BUSY_TOKEN;" ^
      "$p = Start-Process -FilePath '%CLOUDFLARED%' -ArgumentList @('tunnel','--no-autoupdate','run') -WorkingDirectory '%APP_DIR%' -PassThru;" ^
      "Set-Content -LiteralPath '%TUNNEL_PID_FILE%' -Value $p.Id -Encoding ASCII"
  )
  ping -n 4 127.0.0.1 >nul
) else (
  echo [3/3] Cloudflare Tunnel "%TUNNEL_NAME%" is already running.
)

:ready
echo.
echo ============================================================================
echo   MKC Trade Center Back Office is LIVE
echo   Local  : %LOCAL_URL%
if "%LOCAL_ONLY%"=="0" echo   Public : %PUBLIC_URL% ^(via active Cloudflare Tunnel ^& DNS^)
echo   Stop   : Run stop-busy-tunnel.bat
echo ============================================================================
echo.

if "%OPEN_BROWSER%"=="1" (
  start "" "%LOCAL_URL%"
)

endlocal
exit /b 0

:fail
echo.
if "%OPEN_BROWSER%"=="1" pause
endlocal
exit /b 1
