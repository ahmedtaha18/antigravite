@echo off
setlocal enabledelayedexpansion
title CineCraft Studio - Shutdown Manager

echo =====================================================================
echo                 CINECRAFT STUDIO - SHUTDOWN MANAGER                  
echo =====================================================================
echo.

echo [1/2] Terminating active Node.js processes on ports 4000, 5173, and background workers...

:: Terminate API on port 4000
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":4000" ^| findstr "LISTENING"') do (
    echo   - Stopping API process on PID %%a...
    taskkill /f /pid %%a >nul 2>&1
)

:: Terminate Web on port 5173
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":5173" ^| findstr "LISTENING"') do (
    echo   - Stopping Web process on PID %%a...
    taskkill /f /pid %%a >nul 2>&1
)

:: Terminate BullMQ worker processes
echo   - Stopping BullMQ Worker processes...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*worker*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1

echo [OK] Application servers and background workers stopped.
echo.

echo [2/2] Shutting down Docker containers (PostgreSQL, Redis, MinIO)...
docker compose down

echo.
echo =====================================================================
echo   CineCraft Studio has been cleanly stopped.
echo =====================================================================
echo.
timeout /t 3 /nobreak >nul 2>&1
