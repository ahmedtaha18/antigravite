# CineCraft Studio — Original Blueprint vs. Live Implementation Audit (`00_ORIGINAL_BLUEPRINT_AUDIT.md`)

**Status:** Active Architectural Integrity Audit  
**Mandate:** Per `docs/CRAFTSMAN_CONSTITUTION.md`, zero core infrastructure, persistence, queue, media, or AI components may be replaced by mocks, stubs, or in-memory fallbacks.

---

## 1. Infrastructure & Component Lock Table

| Component | Original Blueprint (`README.md`, `docs/ARCHITECTURE.md`, `docker-compose.yml`, `package.json`) | Live Implementation (`cinecraft-studio`) | Status |
| :--- | :--- | :--- | :--- |
| **Database & ORM** | `postgres:16-alpine` (port `5432`) + `@prisma/client` (`apps/api/prisma/schema.prisma`) | Live PostgreSQL 16 Docker container (`cinecraft-postgres`) + Prisma Client (`User`, `Project`, `ProjectMember`, `ProjectVersion`, `Character`, `Location`, `Prop`, `VoiceProfile`, `UserCredential`, etc.) | LOCKED (Real) |
| **Object Storage** | `pgsty/minio:latest` (ports `9000` / `9001`) + `@aws-sdk/client-s3` presigned URLs & `GetObjectCommand` | Live MinIO S3 Docker container (`cinecraft-minio`) + `@aws-sdk/client-s3` presigned uploads & direct streaming (`vaults/presign-upload`, `media/presign-upload`) | LOCKED (Real) |
| **Queue & Cache** | `redis:7-alpine` (port `6379`) + `@nestjs/bullmq` / `bullmq` / `ioredis` | Live Redis 7 Docker container (`cinecraft-redis`) + BullMQ queues (`renderQueue`, generation workers) | LOCKED (Real) |
| **Media Engine** | `fluent-ffmpeg`, `@ffmpeg-installer/ffmpeg`, `@ffprobe-installer/ffprobe`, `archiver`, `xml2js` | Real FFmpeg/FFprobe binary execution for NLE rough cuts, MP4 export, stem mixing, and FCPXML/OTIO/ZIP bundle export | LOCKED (Real) |
| **API Framework** | NestJS 11 (`@nestjs/common`, `@nestjs/core`, `@nestjs/jwt`, `argon2`) | NestJS 11 modular backend (`apps/api/src/modules/*`) with Argon2id password hashing and JWT auth | LOCKED (Real) |
| **Frontend Stack** | React 19, Vite 6, Tailwind CSS 4, `lucide-react` | React 19 + Vite 6 + Tailwind 4 (`apps/web/src/*`) | LOCKED (Real) |
| **AI Provider Vault** | Encrypted `UserCredential` with live provider verification, dynamic model discovery, & multi-model fallback | `UserCredential` (`defaultModel`, `lastVerifiedModel`, `endpointUrl`) + `gemini-discovery.ts` & `ai-registry.service.ts` (upgraded to strict `TEXT` / `IMAGE` / `AUDIO` / `VIDEO` capability separation) | UPGRADING (Stage 02) |

---

## 2. Identified Architectural Gaps & Remediation Plan

1. **AI Capability Discovery (`apps/api/src/common/ai/gemini-discovery.ts`):**
   - **Gap:** Text model discovery previously only excluded `embedding` and `vision`, allowing `-tts`, `-image`, `-robotics`, `-computer-use`, `imagen-`, and `veo-` models to pollute text generation fallback lists.
   - **Fix:** Separate discovery strictly by `TEXT`, `IMAGE`, `AUDIO`, and `VIDEO` capabilities.
2. **Vault & Casting (`VaultCastingView.tsx`, `vaults.controller.ts`, `vaults.service.ts`):**
   - **Gap:** Missing inline untruncated validation/API error banners, AI portrait/concept art generation (`IMAGE` capability -> MinIO), direct MinIO image/audio upload UI, and `Edit`/`Delete` actions on Character, Location, Prop, and Voice cards.
   - **Fix:** Implement full CRUD, MinIO presigned image/audio upload, and live `IMAGE` AI generation with untruncated error reporting.
3. **Script & Storyboard (`StoryboardMatrixView.tsx`):**
   - **Gap:** Hardcoded `Runway (Gen-3 Alpha)` video provider option and missing 1-click Google Flow workflow (`Copy Prompt` + `Upload / Bind Video (.mp4)`).
   - **Fix:** Populate provider dropdown dynamically from active Vault credentials + `"Google Flow / Manual Upload"`, with 1-click prompt copy and `.mp4` bind.
4. **NLE Timeline (`TimelineView.tsx`, `timeline.service.ts`):**
   - **Gap:** Legacy `VIDEO_V1` / `AUDIO_A1..A3` tracks mislabeled as `V2 VFX Titles`, overlapping `autoAssembleRoughCut` placements, and preview desync at `00:00:00:00`.
   - **Fix:** Canonicalize track labels/controls, enforce sequential non-overlapping auto-assembly, and sync preview player at `00:00:00:00`.
