@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM ============================================================================
REM Gracefully stops ONLY the MKC Back Office server on the configured APP_PORT
REM (default 3002) and its managed Cloudflare tunnel (default "busy").
REM Leaves other ports (e.g. 3000) and other tunnels untouched.
REM ============================================================================

set "APP_DIR=%~dp0"
set "APP_PORT=3002"
set "CLOUDFLARE_TUNNEL_MODE=token"
set "CLOUDFLARE_TUNNEL_NAME=busy"
set "CLOUDFLARE_TOKEN_FILE="
set "CLOUDFLARE_CONFIG_FILE="
set "QUIET=0"
if /I "%~1"=="/quiet" set "QUIET=1"

if exist "%APP_DIR%.env.local" (
  for /f "usebackq eol=# tokens=1,* delims==" %%K in ("%APP_DIR%.env.local") do (
    set "K=%%~K"
    set "V=%%~L"
    if /I "!K!"=="APP_PORT" if not "!V!"=="" set "APP_PORT=!V!"
    if /I "!K!"=="CLOUDFLARE_TUNNEL_MODE" if not "!V!"=="" set "CLOUDFLARE_TUNNEL_MODE=!V!"
    if /I "!K!"=="CLOUDFLARE_TUNNEL_NAME" if not "!V!"=="" set "CLOUDFLARE_TUNNEL_NAME=!V!"
    if /I "!K!"=="CLOUDFLARE_TOKEN_FILE" if not "!V!"=="" set "CLOUDFLARE_TOKEN_FILE=!V!"
    if /I "!K!"=="CLOUDFLARE_CONFIG_FILE" if not "!V!"=="" set "CLOUDFLARE_CONFIG_FILE=!V!"
  )
)

set "TUNNEL_NAME=%CLOUDFLARE_TUNNEL_NAME%"
set "TOKEN_FILE=%CLOUDFLARE_TOKEN_FILE%"
if not defined TOKEN_FILE set "TOKEN_FILE=%USERPROFILE%\.cloudflared\%TUNNEL_NAME%.token"
set "CONFIG_FILE=%CLOUDFLARE_CONFIG_FILE%"
if not defined CONFIG_FILE set "CONFIG_FILE=%USERPROFILE%\.cloudflared\config.yml"
set "LOG_DIR=%APP_DIR%logs"
set "SERVER_PID_FILE=%LOG_DIR%\server-%APP_PORT%.pid"
set "TUNNEL_PID_FILE=%LOG_DIR%\tunnel-%TUNNEL_NAME%.pid"

if "%QUIET%"=="0" echo Stopping MKC Back Office on port %APP_PORT% and Cloudflare tunnel "%TUNNEL_NAME%"...

powershell -NoProfile -Command ^
  "function Stop-Gracefully([int]$targetPid) {" ^
  "  $p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue;" ^
  "  if (-not $p) { return }" ^
  "  try { if ($p.MainWindowHandle -ne 0) { $null = $p.CloseMainWindow(); $null = $p.WaitForExit(5000) } } catch {}" ^
  "  if (-not $p.HasExited) { Stop-Process -Id $targetPid -Force -ErrorAction SilentlyContinue }" ^
  "}" ^
  "$port = %APP_PORT%;" ^
  "$serverPidFile = '%SERVER_PID_FILE%';" ^
  "$tunnelPidFile = '%TUNNEL_PID_FILE%';" ^
  "$mode = '%CLOUDFLARE_TUNNEL_MODE%';" ^
  "$tName = '%TUNNEL_NAME%';" ^
  "$tokFile = '%TOKEN_FILE%';" ^
  "$cfgFile = '%CONFIG_FILE%';" ^
  "$conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue;" ^
  "foreach ($c in $conns) {" ^
  "  $pid0 = $c.OwningProcess;" ^
  "  $p = Get-CimInstance Win32_Process -Filter \"ProcessId=$pid0\" -ErrorAction SilentlyContinue;" ^
  "  if ($p -and $p.ParentProcessId) {" ^
  "    $pp = Get-CimInstance Win32_Process -Filter \"ProcessId=$($p.ParentProcessId)\" -ErrorAction SilentlyContinue;" ^
  "    if ($pp -and $pp.CommandLine -match ('start-app\.ps1.*' + $port)) { Stop-Gracefully $pp.ProcessId }" ^
  "  }" ^
  "  Stop-Gracefully $pid0;" ^
  "}" ^
  "if (Test-Path -LiteralPath $serverPidFile) {" ^
  "  $spid = (Get-Content -Raw -LiteralPath $serverPidFile -ErrorAction SilentlyContinue).Trim();" ^
  "  if ($spid -match '^\d+$') { Stop-Gracefully ([int]$spid) }" ^
  "  Remove-Item -LiteralPath $serverPidFile -Force -ErrorAction SilentlyContinue;" ^
  "}" ^
  "$stoppedTunnel = $false;" ^
  "if (Test-Path -LiteralPath $tunnelPidFile) {" ^
  "  $tpid = (Get-Content -Raw -LiteralPath $tunnelPidFile -ErrorAction SilentlyContinue).Trim();" ^
  "  if ($tpid -match '^\d+$') {" ^
  "    $tp = Get-Process -Id ([int]$tpid) -ErrorAction SilentlyContinue;" ^
  "    if ($tp -and $tp.ProcessName -eq 'cloudflared') { Stop-Gracefully $tp.Id; $stoppedTunnel = $true }" ^
  "  }" ^
  "  Remove-Item -LiteralPath $tunnelPidFile -Force -ErrorAction SilentlyContinue;" ^
  "}" ^
  "$cfProcs = Get-CimInstance Win32_Process -Filter \"Name='cloudflared.exe'\" -ErrorAction SilentlyContinue;" ^
  "if ($mode -ieq 'config') {" ^
  "  $cfProcs | Where-Object { $_.CommandLine -and ($_.CommandLine.Contains($cfgFile) -or $_.CommandLine -match ('\brun\s+' + [regex]::Escape($tName) + '(\s|$)')) } | ForEach-Object { Stop-Gracefully $_.ProcessId }" ^
  "} else {" ^
  "  $tok = if (Test-Path -LiteralPath $tokFile) { (Get-Content -Raw -LiteralPath $tokFile -ErrorAction SilentlyContinue).Trim() } else { $env:CLOUDFLARE_BUSY_TOKEN };" ^
  "  $cfProcs | Where-Object { $_.CommandLine -and ($_.CommandLine.Contains($tokFile) -or ($tok -and $_.CommandLine.Contains($tok))) } | ForEach-Object { Stop-Gracefully $_.ProcessId }" ^
  "}"

if "%QUIET%"=="0" echo Done. Port %APP_PORT% and tunnel "%TUNNEL_NAME%" stopped.
endlocal
exit /b 0
