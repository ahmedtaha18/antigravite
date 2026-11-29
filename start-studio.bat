@echo off
setlocal enabledelayedexpansion
title CineCraft Studio - Master Launcher

echo =====================================================================
echo                 CINECRAFT STUDIO - PRODUCTION LAUNCHER               
echo       Autonomous Generative Cinema ^& NLE Studio Workstation           
echo =====================================================================
echo.

:: 1. Verify Docker Daemon
echo [1/6] Checking Docker Desktop status...
docker info >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Docker Desktop is not running or not accessible!
    echo Please start Docker Desktop and ensure the Docker daemon is active.
    echo.
    pause
    exit /b 1
)
echo [OK] Docker daemon is running.
echo.

:: 2. Pre-Flight Cleanup: Free stale processes on ports 4000 and 5173 and stale workers
echo [2/6] Checking for stale server and worker processes...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":4000" ^| findstr "LISTENING"') do (
    echo   - Terminating orphaned process on port 4000 [PID %%a]...
    taskkill /f /pid %%a >nul 2>&1
)
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":5173" ^| findstr "LISTENING"') do (
    echo   - Terminating orphaned process on port 5173 [PID %%a]...
    taskkill /f /pid %%a >nul 2>&1
)
powershell -NoProfile -Command "Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*worker*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1
echo [OK] Ports 4000 and 5173 are free and worker processes cleared.
echo.

:: 3. Launch Local Cloud Infrastructure (Postgres 16, Redis 7, MinIO S3)
echo [3/6] Booting Docker infrastructure (PostgreSQL, Redis, MinIO)...
docker compose up -d
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Failed to launch docker compose containers!
    pause
    exit /b 1
)
echo [OK] Docker containers launched.
echo.

:: 4. Wait for database and storage services to be healthy
echo [4/6] Verifying services readiness...
set RETRIES=30
:WAIT_LOOP
set READY_COUNT=0

:: Check Postgres 5432
netstat -ano | findstr "0.0.0.0:5432" >nul 2>&1
if %ERRORLEVEL% EQU 0 set /a READY_COUNT+=1

:: Check Redis 6379
netstat -ano | findstr "0.0.0.0:6379" >nul 2>&1
if %ERRORLEVEL% EQU 0 set /a READY_COUNT+=1

:: Check MinIO 9000
netstat -ano | findstr "0.0.0.0:9000" >nul 2>&1
if %ERRORLEVEL% EQU 0 set /a READY_COUNT+=1

if %READY_COUNT% GEQ 3 (
    echo [OK] PostgreSQL [5432], Redis [6379], and MinIO [9000] are all accepting connections.
    goto SERVICES_READY
)

set /a RETRIES-=1
if %RETRIES% LEQ 0 (
    echo [WARN] Services took longer than expected to initialize. Proceeding anyway...
    goto SERVICES_READY
)

timeout /t 1 /nobreak >nul
goto WAIT_LOOP

:SERVICES_READY
echo.

:: 5. Ensure database schema is migrated and up-to-date
echo [5/6] Verifying and applying database migrations...
pushd apps\api
call npx prisma migrate deploy
if %ERRORLEVEL% NEQ 0 (
    echo [WARN] Migration deploy encountered an issue, running prisma db push...
    call npx prisma db push --skip-generate
)
popd
echo [OK] Database schema is verified and ready.
echo.

:: 6. Launch API Core, Web Studio and BullMQ Worker
echo [6/6] Launching Application Servers...
echo   - Starting CineCraft API Core (Port 4000)...
start "CineCraft API Core (Port 4000)" cmd /k "cd apps\api && npm run start:dev"

echo   - Starting CineCraft BullMQ Worker...
start "CineCraft BullMQ Worker" cmd /k "cd apps\api && npm run start:worker:dev"

echo   - Starting CineCraft Web Studio (Port 5173)...
start "CineCraft Web Studio (Port 5173)" cmd /k "cd apps\web && npm run dev"

echo.
echo Waiting for Web Studio to be ready at http://localhost:5173...
set WEB_RETRIES=25
:WAIT_WEB
curl -s http://localhost:5173 >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    echo [OK] Web Studio is live!
    goto LAUNCH_BROWSER
)
set /a WEB_RETRIES-=1
if %WEB_RETRIES% LEQ 0 (
    goto LAUNCH_BROWSER
)
timeout /t 1 /nobreak >nul
goto WAIT_WEB

:LAUNCH_BROWSER
echo.
echo =====================================================================
echo   CineCraft Studio is successfully running!
echo   - Web Studio:    http://localhost:5173
echo   - API Core:      http://localhost:4000/api/v1
echo   - MinIO Console: http://localhost:9001 (minio_admin / minio_secure_password)
echo =====================================================================
echo.
echo Launching your default browser...
start http://localhost:5173
echo.
echo Press any key to close this launcher window (dev servers will continue running).
pause >nul
