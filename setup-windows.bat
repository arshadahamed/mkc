@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM ============================================================================
REM MKC Trade Center Back Office — One-Click Windows 11 Setup Wizard
REM
REM Use this after copying/pasting the project folder onto a new Windows 11 PC:
REM   1. Checks Node.js, local SQL Server services, and cloudflared
REM   2. Installs Node.js dependencies (npm ci / npm install)
REM   3. Configures .env.local (SQL Server 2008 R2 / 2012-2025, SQL or Windows auth)
REM   4. Tests live read-only SQL Server connectivity (auto-enables Legacy TLS if needed)
REM   5. Configures Cloudflare Tunnel token (%USERPROFILE%\.cloudflared\busy.token)
REM   6. Builds production bundle, runs verification, and launches start-busy-tunnel.bat
REM
REM Usage:
REM   setup-windows.bat                Full interactive setup wizard
REM   setup-windows.bat /config-only   Reconfigure SQL / Cloudflare without reinstalling
REM   setup-windows.bat /test-only     Test current SQL Server & Cloudflare config
REM ============================================================================

set "APP_DIR=%~dp0"
cd /d "%APP_DIR%"

title MKC Trade Center Back Office - Windows 11 Setup Wizard

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo ============================================================================
  echo   Node.js 20 LTS or newer is required before running setup.
  echo ============================================================================
  echo.
  echo   Install Node.js LTS easily by opening Command Prompt / PowerShell and running:
  echo     winget install OpenJS.NodeJS.LTS
  echo.
  echo   Or download from: https://nodejs.org/
  echo   After installing, close this window and double-click setup-windows.bat again.
  echo.
  pause
  exit /b 1
)

set "NODE_ARGS="
for %%A in (%*) do (
  if /I "%%~A"=="/config-only" set "NODE_ARGS=!NODE_ARGS! --config-only"
  if /I "%%~A"=="--config-only" set "NODE_ARGS=!NODE_ARGS! --config-only"
  if /I "%%~A"=="/test-only" set "NODE_ARGS=!NODE_ARGS! --test-only"
  if /I "%%~A"=="--test-only" set "NODE_ARGS=!NODE_ARGS! --test-only"
  if /I "%%~A"=="/?" set "NODE_ARGS=!NODE_ARGS! --help"
  if /I "%%~A"=="--help" set "NODE_ARGS=!NODE_ARGS! --help"
)

node "%APP_DIR%scripts\setup-windows.mjs" %NODE_ARGS%
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if not "%EXIT_CODE%"=="0" (
  echo [ERROR] Setup exited with code %EXIT_CODE%. Review the messages above.
)
pause
endlocal
exit /b %EXIT_CODE%
