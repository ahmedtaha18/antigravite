# CineCraft Studio

> **Autonomous Generative Cinema Platform & Dual-Mode NLE Workstation**  
> *Transform high-concept cinematic visions into broadcast-ready films with strict visual continuity, multi-track timeline editing, and frame-accurate mastering.*

---

```mermaid
flowchart TB
    subgraph ClientLayer ["1. Frontend Studio Workstation (apps/web)"]
        UI["React 19 + TypeScript + Vite 6 + Tailwind CSS"]
        Stages["6 Unified Stages: Vault | Media Bin | Storyboard | Timeline | Export | FinOps"]
        NLE["Interactive Pointer NLE Timeline (Drag-to-Move, 3px Snapping, Edge-Trimming)"]
    end

    subgraph ApiLayer ["2. Backend Core Platform & Dedicated Workers (apps/api)"]
        Nest["NestJS API Server (Port 4000, API_SERVER_PID)"]
        AuthModule["Argon2 + JWT Access/Refresh Rotation + 3-Tier RBAC"]
        CryptoModule["AES-256-GCM Encrypted Provider Credentials Vault (Fail-Fast)"]
        BibleModule["Cross-Project Production Bible (Characters / Locations / Props)"]
        JobsModule["Redis 7 + BullMQ Async Queue Dispatcher"]
        Worker["Standalone BullMQ Background Worker (worker.ts, BULLMQ_WORKER_PID)"]
        FinOpsModule["FinOps Quota Engine & Multi-Stem Cost Ledger"]
        MasterModule["Hierarchical Chunked FFmpeg Transcoder & Multi-Track xml2js NLE Interchange"]
    end

    subgraph CloudInfra ["3. Local Cloud Infrastructure (Docker Compose)"]
        Postgres[("PostgreSQL 16 (Prisma ORM)")]
        Redis[("Redis 7 (BullMQ & Cache)")]
        MinIO[("MinIO S3 (cinecraft-assets)")]
        FFmpegBin["Bundled FFmpeg & FFprobe (x64)"]
    end

    subgraph AIProviders ["4. Multi-Provider Real AI HTTP Gateways (Law 5 Zero-Mock)"]
        VideoAI["Runway Gen-3 Alpha | Kling 1.5 | Luma Dream Machine"]
        ImageAI["Fal.ai Flux Pro | OpenAI DALL-E 3 | Midjourney/OpenRouter"]
        AudioAI["ElevenLabs Voice | Suno / Udio Score | Cartesia Sonic SFX"]
    end

    UI -->|"Strictly Typed REST API (Port 4000)"| Nest
    Nest -->|"Prisma ORM"| Postgres
    Nest -->|"Enqueue Jobs & Exports"| Redis
    Redis -->|"Consume Tasks (Isolated PID)"| Worker
    Nest -->|"Presigned Uploads & Media Streams"| MinIO
    Worker -->|"Multi-Pass Transcode & Mix"| FFmpegBin
    Worker -->|"Live HTTP Dispatch & Binary S3 Upload"| AIProviders
```

---

## Executive Overview

**CineCraft Studio** is a full-stack, production-grade generative cinema platform engineered for directors, showrunners, and post-production houses. Unlike prototype generative wrappers that yield disconnected video fragments, CineCraft Studio delivers **narrative coherence, style consistency, and frame-accurate timeline mastering**:

* **Style-Adaptive Production Engine:** Automatically enforces visual continuity across shots using 3-angle character turnaround bibles, acoustic environment models, and smart medium presets (e.g. *Cinematic Anamorphic*, *Cyberpunk Anime*, *1940s Noir*).
* **Dual-Mode NLE Workstation:** Instantly auto-assembles generated takes into a rough cut or gives editors full manual control with multi-track video overlays, native `TEXT_CARD` titles, audio keyframe automation, blade splitting, and gap-closing ripple deletion.
* **Hierarchical Chunked Transcoder:** In-process FFmpeg pipeline handles pre-flight QC diagnostic scans, LUT color grading, multi-stem sound ducking, EBU R128 loudness normalization, and native export to MP4 and NLE interchange standards (FCPXML, CMX 3600 EDL).
* **Unified FinOps Engine:** Real-time token and compute cost ledger with pre-flight generation estimates, per-scene budget thresholds, and multi-provider balance monitoring.

---

## Technology Stack

| Layer | Technologies | Role in Platform |
| :--- | :--- | :--- |
| **Frontend Workstation** | React 19, TypeScript, Vite 6, Tailwind CSS, Lucide Icons | Dark-mode NLE workstation, responsive timeline canvas, and real-time audio playback. |
| **Backend Core** | NestJS 10, TypeScript, RxJS, Swagger / OpenAPI | Modular REST API platform with strict DTO validation (`class-validator`). |
| **Persistence & ORM** | PostgreSQL 16, Prisma ORM 6 | Relational schema with foreign keys, cascading deletes, and immutable JSON version snapshots. |
| **Task Queue & Async** | Redis 7, BullMQ | Resilient, distributed job queue managing long-running AI generation and render tasks. |
| **Media Vault** | MinIO (S3-compatible Object Storage) | Presigned uploads, streaming media chunks, and asset versioning. |
| **Rendering Engine** | Fluent-FFmpeg, `@ffmpeg-installer/ffmpeg`, `@ffprobe-installer/ffprobe` | Server-side video conformance, LUT color grading, audio stems mixing, and master delivery. |
| **Security & Cryptography** | Argon2, `@nestjs/jwt`, Node `crypto` (AES-256-GCM) | Password hashing, JWT token rotation, and zero-leak API key encryption at rest. |

---

## Quick Start (Windows One-Click)

### Prerequisites
1. **Windows 10 / 11 (64-bit)**
2. **Node.js 20+** installed
3. **Docker Desktop** installed and running

### One-Click Launch
Clone the repository and run the launcher from the project root:
```cmd
cd cinecraft-studio
start-studio.bat
```
*The launcher checks Docker Desktop, clears port collisions (4000/5173), verifies PostgreSQL, Redis, and MinIO socket readiness, executes Prisma migrations, boots the NestJS API and Vite Web Workstation, and opens your browser automatically.*

### Access Points
* **Web Studio Workstation:** `http://localhost:5173`
* **Backend REST API:** `http://localhost:4000/api/v1`
* **Swagger API Documentation:** `http://localhost:4000/api/v1/docs`
* **MinIO Object Console:** `http://localhost:9001` (`minio_admin` / `minio_secure_password`)

### Shutdown
To cleanly terminate application processes and stop Docker containers:
```cmd
stop-studio.bat
```

### Clean Workspace Reset
To wipe test projects and clear the S3 bucket for a pristine production run:
```cmd
scripts\reset-workspace.bat
```

---

## Manual Developer Setup

If you prefer running services individually:

1. **Install Monorepo Dependencies:**
   ```bash
   cd cinecraft-studio
   npm install
   ```

2. **Boot Infrastructure Containers:**
   ```bash
   docker compose up -d
   ```

3. **Deploy Database Schema:**
   ```bash
   cd apps/api
   npx prisma migrate deploy
   ```

4. **Start NestJS API Core (Port 4000):**
   ```bash
   cd apps/api
   npm run start:dev
   ```

5. **Start Standalone BullMQ Worker:**
   ```bash
   cd apps/api
   npm run start:worker:dev
   ```

6. **Start Web Workstation (Port 5173):**
   ```bash
   cd apps/web
   npm run dev
   ```

---

## Environment Variables Configuration

Copy `.env.example` to `.env` in both the root and `apps/api/`:

| Variable | Default Value | Description |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | Runtime environment mode |
| `PORT` | `4000` | Port for the NestJS API Core |
| `API_PREFIX` | `/api/v1` | Global REST endpoint prefix |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed origin for frontend client requests |
| `DATABASE_URL` | `postgresql://cinecraft:cinecraft_secure_password@localhost:5432/cinecraft_db?schema=public` | PostgreSQL connection string |
| `REDIS_HOST` | `localhost` | Redis server hostname |
| `REDIS_PORT` | `6379` | Redis port |
| `S3_ENDPOINT` | `http://localhost:9000` | S3 API endpoint (MinIO or AWS) |
| `S3_REGION` | `us-east-1` | S3 storage region |
| `S3_ACCESS_KEY` | `minio_admin` | S3 root access key |
| `S3_SECRET_KEY` | `minio_secure_password` | S3 secret key |
| `S3_BUCKET_NAME`| `cinecraft-assets` | Target bucket for all media assets |
| `ENCRYPTION_MASTER_KEY` | `0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef` | 32-byte hexadecimal AES-256-GCM encryption key |
| `JWT_SECRET` | *(Change in production)* | Secret signing key for 15-minute access tokens |
| `JWT_EXPIRES_IN` | `15m` | Lifetime of access tokens |
| `JWT_REFRESH_SECRET` | *(Change in production)* | Secret signing key for 7-day refresh tokens |
| `JWT_REFRESH_EXPIRES_IN`| `7d` | Lifetime of refresh tokens |
| `VITE_API_URL` | `http://localhost:4000/api/v1` | Frontend connection URL (`apps/web/.env`) |

---

## Regression Testing Suite

The repository contains an enterprise testing harness covering backend units, integration workflows, frontend UI components, and builds:

```bash
# Run 78 Backend Jest Unit & Integration Tests (Postgres/Redis must be active)
npm test --prefix apps/api

# Run 11 Frontend Vitest Unit & Component Tests
npm test --prefix apps/web -- --run

# Run Strict Frontend TypeScript Check
npx tsc -p apps/web/tsconfig.json --noEmit

# Run Frontend Production Build
npm run build --prefix apps/web
```

---

## Enterprise Documentation Suite

Detailed architecture whitepapers, API contracts, and operations manuals are available in `/docs`:

1. 🏛️ **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — Architectural whitepaper, zero-touch modular design, database ERD, security model, and FFmpeg rendering pipeline.
2. 🔌 **[docs/API_REFERENCE.md](docs/API_REFERENCE.md)** — Comprehensive REST API reference covering every controller endpoint, DTO, and status code.
3. 🎬 **[docs/STUDIO_OPERATIONS_GUIDE.md](docs/STUDIO_OPERATIONS_GUIDE.md)** — Director & Editor manual detailing all 6 studio stages, keyboard shortcuts, and NLE workflows.
4. 🚀 **[docs/DEPLOYMENT_AND_RUNBOOK.md](docs/DEPLOYMENT_AND_RUNBOOK.md)** — Production deployment guide, backup/restore procedures, and troubleshooting runbook.
