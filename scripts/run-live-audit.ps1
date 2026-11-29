$ErrorActionPreference = "Stop"

Write-Host "====================================================================="
Write-Host "  BOOTING CINECRAFT API CORE FOR LIVE AUDIT..."
Write-Host "====================================================================="

$apiDir = Join-Path $PSScriptRoot "..\apps\api"
$auditScript = Join-Path $PSScriptRoot "live-e2e-audit.mjs"

# Start NestJS API process in background
$proc = Start-Process -FilePath "node" -ArgumentList "dist/main.js" -WorkingDirectory $apiDir -PassThru -NoNewWindow

try {
    Write-Host "Waiting for API Core to become healthy at http://localhost:4000/api/v1/health..."
    $retries = 30
    $healthy = $false
    while ($retries -gt 0) {
        Start-Sleep -Seconds 1
        try {
            $resp = Invoke-RestMethod -Uri "http://localhost:4000/api/v1/health" -Method Get -TimeoutSec 2
            if ($resp.status -eq "healthy") {
                $healthy = $true
                break
            }
        } catch {
            # Still booting
        }
        $retries--
    }

    if (-not $healthy) {
        throw "NestJS API Core failed to become healthy within 30 seconds."
    }

    Write-Host "[OK] NestJS API Core is live and healthy! Starting E2E audit probe..." -ForegroundColor Green
    Write-Host ""

    # Execute Live E2E Audit Script
    & node $auditScript
    $exitCode = $LASTEXITCODE

    if ($exitCode -ne 0) {
        throw "Live E2E Audit failed with exit code $exitCode"
    }

    Write-Host ""
    Write-Host "[OK] Full-Stack Live Audit probe finished successfully." -ForegroundColor Green
}
finally {
    Write-Host ""
    Write-Host "Stopping temporary API Core test process (PID $($proc.Id))..."
    try {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    } catch {}
    Write-Host "[OK] API process stopped."
}
