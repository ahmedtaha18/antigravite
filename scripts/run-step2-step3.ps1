$ErrorActionPreference = "Stop"
$PSScriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $PSScriptRoot
$apiDir = Join-Path $repoRoot "apps\api"
$webDir = Join-Path $repoRoot "apps\web"
$auditScript = Join-Path $PSScriptRoot "live-e2e-audit.mjs"

Write-Host "Freeing any stale processes on ports 4000 and 5173..."
Get-NetTCPConnection -LocalPort 4000,5173 -ErrorAction SilentlyContinue | ForEach-Object { 
    Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue 
}

Write-Host "Starting API Core (Port 4000)..."
$apiProc = Start-Process -FilePath "node" -ArgumentList "dist/main.js" -WorkingDirectory $apiDir -PassThru -NoNewWindow

Write-Host "Starting Web Studio (Port 5173)..."
$webProc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c npx vite --port 5173" -WorkingDirectory $webDir -PassThru -NoNewWindow

try {
    Write-Host "Waiting for API Core to report healthy..."
    $retries = 35
    $apiOk = $false
    while ($retries -gt 0) {
        Start-Sleep -Seconds 1
        try {
            $h = Invoke-RestMethod -Uri "http://localhost:4000/api/v1/health" -Method Get -TimeoutSec 2
            if ($h.status -eq "healthy") {
                Write-Host "API Health Response:" ($h | ConvertTo-Json -Compress)
                $apiOk = $true
                break
            }
        } catch {}
        $retries--
    }
    if (-not $apiOk) { throw "API failed to report healthy within 35s" }

    Write-Host "Waiting for Web Studio to be ready at http://localhost:5173..."
    $webRetries = 25
    $webOk = $false
    while ($webRetries -gt 0) {
        Start-Sleep -Seconds 1
        try {
            $w = Invoke-WebRequest -Uri "http://localhost:5173" -Method Get -UseBasicParsing -TimeoutSec 2
            if ($w.StatusCode -eq 200) {
                Write-Host "Web Studio Status: 200 OK (Content Length: $($w.Content.Length))"
                $webOk = $true
                break
            }
        } catch {}
        $webRetries--
    }
    if (-not $webOk) { throw "Web failed to return 200 OK within 25s" }

    Write-Host ""
    Write-Host "====================================================================="
    Write-Host "  STEP 2 VERIFIED: BOTH SERVERS LIVE AND HEALTHY"
    Write-Host "====================================================================="
    Write-Host ""

    Write-Host "====================================================================="
    Write-Host "  STEP 3: EXECUTING FULL 8-STAGE LIVE E2E AUDIT PROBE"
    Write-Host "====================================================================="
    & node $auditScript
    if ($LASTEXITCODE -ne 0) { throw "E2E Probe failed with non-zero exit code: $LASTEXITCODE" }

    Write-Host ""
    Write-Host "====================================================================="
    Write-Host "  STEP 3 VERIFIED: 100% OF LIVE E2E STAGES PASSED"
    Write-Host "====================================================================="
}
finally {
    Write-Host "Stopping temporary server processes..."
    try { Stop-Process -Id $apiProc.Id -Force -ErrorAction SilentlyContinue } catch {}
    try { Stop-Process -Id $webProc.Id -Force -ErrorAction SilentlyContinue } catch {}
    Get-NetTCPConnection -LocalPort 4000,5173 -ErrorAction SilentlyContinue | ForEach-Object { 
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue 
    }
    Write-Host "Temporary server processes stopped."
}
