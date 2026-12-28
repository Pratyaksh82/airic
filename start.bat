@echo off
setlocal
title Chetana VivaGuard - AIRIC
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo Please install Node.js 20+ from https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

if not exist ".env.local" (
  echo [INFO] .env.local not found - running with offline evaluation fallback.
)

netstat -ano | findstr /R /C:":5175 .*LISTENING" >nul 2>&1
if not errorlevel 1 (
  echo Chetana VivaGuard is already running on http://localhost:5175
  start "" "http://localhost:5175"
  timeout /t 2 >nul
  exit /b 0
)

echo Starting Chetana VivaGuard on http://localhost:5175 ...
echo Keep this window open while using the app. Press Ctrl+C to stop.
echo.

start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for ($i=0; $i -lt 50; $i++) { try { $c = New-Object Net.Sockets.TcpClient('127.0.0.1', 5175); $c.Close(); Start-Process 'http://localhost:5175'; break } catch { Start-Sleep -Milliseconds 300 } }"

call npm run dev
if errorlevel 1 (
  echo.
  echo [ERROR] Server exited unexpectedly.
  pause
  exit /b 1
)
