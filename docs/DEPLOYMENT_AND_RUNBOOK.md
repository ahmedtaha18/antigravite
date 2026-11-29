# CineCraft Studio: Production Deployment & Operations Runbook

> **Target Platform:** Linux / macOS / Windows Production Host  
> **Containerization:** Docker Compose / Kubernetes  

---

## 1. Production Hardening Checklist

Before deploying CineCraft Studio for external teams or broadcast productions, execute this security and resource hardening checklist:

```
[ ] 1. Generate strong 32-byte hexadecimal ENCRYPTION_MASTER_KEY
[ ] 2. Replace default JWT_SECRET and JWT_REFRESH_SECRET with high-entropy keys
[ ] 3. Enable TLS/HTTPS termination via Reverse Proxy (Nginx / Cloudflare / Traefik)
[ ] 4. Restrict MinIO S3 Console (Port 9001) access to internal VPN
[ ] 5. Allocate sufficient CPU/RAM for concurrent FFmpeg transcoding
[ ] 6. Configure automated PostgreSQL pg_dump and MinIO replication
```

### Cryptographic Key Generation
Generate cryptographic keys using Node.js native `crypto`:
```bash
# 32-byte AES-256-GCM Master Key
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 64-byte JWT Signing Keys
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

---

## 2. Docker Compose Infrastructure Specification

The local cloud infrastructure is defined in `docker-compose.yml`:

| Container Name | Base Image | Internal Port | Host Port | Volume Mount |
| :--- | :--- | :--- | :--- | :--- |
| `cinecraft-postgres` | `postgres:16-alpine` | `5432` | `5432` | `postgres_data:/var/lib/postgresql/data` |
| `cinecraft-redis` | `redis:7-alpine` | `6379` | `6379` | `redis_data:/data` |
| `cinecraft-minio` | `minio/minio:latest` | `9000`, `9001` | `9000`, `9001` | `minio_data:/data` |

### Starting and Stopping Services
```bash
# Start all containers in detached mode
docker compose up -d

# Check real-time container logs
docker compose logs -f

# Check container health and memory utilization
docker stats

# Clean shutdown
docker compose down
```

---

## 3. Database Backup & Disaster Recovery

### PostgreSQL Backup (`pg_dump`)
```bash
# Create timestamped SQL backup
docker exec -t cinecraft-postgres pg_dump -U cinecraft -d cinecraft_db > backup_cinecraft_$(date +%Y%m%d_%H%M%S).sql
```

### PostgreSQL Restore
```bash
# Restore from SQL backup
docker exec -i cinecraft-postgres psql -U cinecraft -d cinecraft_db < backup_cinecraft_20261124.sql
```

### MinIO S3 Asset Backup (AWS CLI / MinIO Client `mc`)
```bash
# Mirror MinIO bucket to local backup folder
mc alias set local http://localhost:9000 minio_admin minio_secure_password
mc mirror local/cinecraft-assets /var/backups/cinecraft-assets-mirror
```

---

## 4. Operational Troubleshooting Runbook

### Issue 1: `EADDRINUSE: address already in use :::4000` or `:::5173`
* **Root Cause:** A previous session of `npm run start:dev` or `npm run dev` was closed without terminating the background Node process.
* **Resolution:**
  - Run `stop-studio.bat` (which automatically finds listening PIDs and executes `taskkill /f /pid <PID>`).
  - Or manually inspect and terminate:
    ```cmd
    netstat -ano | findstr ":4000"
    taskkill /f /pid <PID>
    ```

### Issue 2: Direct Video Streaming Returns `403 Forbidden`
* **Root Cause:** MinIO bucket policy was not initialized or reset.
* **Resolution:** The `StorageService` automatically reapplies the public read policy on startup. You can also reapply it via MinIO Client (`mc`):
  ```bash
  mc anonymous set download local/cinecraft-assets
  ```

### Issue 3: Express `Do not know how to serialize a BigInt`
* **Root Cause:** A newly created entity returned `fileSizeBytes` without passing through the polyfilled JSON serializer.
* **Resolution:** Verify that `apps/api/src/main.ts` contains the global polyfill:
  ```ts
  (BigInt.prototype as any).toJSON = function () {
    const intVal = Number(this);
    return Number.isSafeInteger(intVal) ? intVal : this.toString();
  };
  ```

### Issue 4: AI Generation Worker Fails with `Missing Provider Key`
* **Root Cause:** No active API key has been registered in the Credentials Vault for the requested provider (e.g. `FAL_AI`, `RUNWAY`, `ELEVENLABS`).
* **Resolution:** Open the **Settings (Key Vault)** view in the Web Workstation (`/settings`) or dispatch `POST /api/v1/credentials` with a valid API key. The platform immediately updates the status to `ACTIVE`.
