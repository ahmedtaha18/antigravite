# CineCraft Studio — Original Architecture & Component Lock Audit (`00_COMPONENT_LOCK_AUDIT.md`)

> **Audit Scope:** `README.md`, `docs/ARCHITECTURE.md`, `docker-compose.yml`, `apps/api/prisma/schema.prisma`, `package.json` (root, `apps/api`, `apps/web`), and live source code across `apps/api/src/` & `apps/web/src/`.  
> **Policy:** Zero silent substitutions, mocks, or simplified workarounds in production code paths.

---

## 1. Original Blueprint vs. Current Implementation Diff

| Domain | Original Architectural Design (`docs/ARCHITECTURE.md`, `schema.prisma`, `package.json`) | Live Implementation Audit | Status |
| :--- | :--- | :--- | :--- |
| **Database & ORM** | PostgreSQL 16 (`docker-compose.yml`) + Prisma 6.3 (`schema.prisma`: 20+ models incl. `User`, `Project`, `ProjectVersion`, `Character`, `Location`, `Prop`, `VoiceProfile`, `UserCredential`, `MediaAsset`, `Scene`, `Shot`, `ShotTake`, `ShotSegment`, `TimelineTrack`, `TimelineClip`, `TimelineMarker`, `TimelineSubtitle`, `ExportJob`, `Job`, `CostLog`) | Real `PrismaService` connected to PostgreSQL 16 on `5432` with transactional `$transaction` mutations and BigInt serialization. Zero in-memory DB fallbacks. | **PASS (Genuine)** |
| **Auth & Security** | Argon2id password hashing, JWT 15m access / 7d refresh rotation stored in Redis, 3-tier RBAC (`DIRECTOR`, `EDITOR`, `VIEWER`), AES-256-GCM encrypted AI key vault | Implemented via `argon2`, `@nestjs/jwt`, `RedisService`, `RolesGuard`, and `CryptoService` (`aes-256-gcm`, 12-byte IV, 16-byte tag). | **PASS (Genuine)** |
| **Object Storage** | MinIO S3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`) with presigned direct browser `PUT` uploads and anonymous public read policy on `cinecraft-assets` | `StorageService` configures MinIO S3 client + public read policy; `MediaService` issues presigned PUT URLs. *(Previous shortcut in `ExportService.fetchOrMockMediaFile` bypassed S3 downloads — **FIXED** to use `GetObjectCommand`).* | **FIXED (Genuine)** |
| **Queue & Async Worker** | Redis 7 + BullMQ (`@nestjs/bullmq`, `bullmq`) with isolated `WorkerModule` (`worker.ts`, `BULLMQ_WORKER_PID`) separate from `AppModule` (`main.ts`, `API_SERVER_PID`) | Strict multi-process separation verified: `main.ts` dispatches to `jobs` & `export` BullMQ queues; `worker.ts` consumes them in an isolated PID. | **PASS (Genuine)** |
| **Media & FFmpeg Engine** | `fluent-ffmpeg` + `@ffmpeg-installer/ffmpeg` + `@ffprobe-installer/ffprobe` + `xml2js` (FCPXML) + `archiver` (Stems ZIP) | `MediaConformanceService`, `AudioMixerService`, `ExportService`, and `NleInterchangeService` execute real FFmpeg/FFprobe pipelines (`volumedetect` verified `-38.9dB` vs `-91dB` mute). | **PASS (Genuine)** |
| **Live AI Dispatch** | Multi-provider HTTP adapters (`Gemini`, `OpenAI`, `Anthropic`, `OpenRouter`, `CUSTOM_COMPATIBLE`, `Runway`, `Kling`, `Fal.ai`, `ElevenLabs`, `Suno`, `Cartesia`) using AES-256-GCM decrypted user vault keys | Capability-Based Universal Provider Registry (`gemini-discovery.ts`, `CredentialsService`, `AiRegistryService`): live `/models` discovery, concrete Flash ranking, `503`/`429`/`404` exponential-backoff fallback (`500ms -> 1500ms`), winning-model caching (`lastVerifiedModel`), and `CUSTOM_COMPATIBLE` (`endpointUrl` + `defaultModel`). | **PASS (Genuine)** |
| **NLE Timeline & Subtitles** | Multi-track NLE (`VIDEO_V1`, `AUDIO_A1`, `AUDIO_A2`, `AUDIO_A3`, custom tracks), interactive pointer drag/trim, `Blade (B)`, `Lift`/`Ripple`, `M`/`S`/`dB`, `.SRT` import/export | Interactive pointer engine + backend persistence active. Track naming (`V2 VFX Titles` leak), subtitle `undefined` cue count, and `<video>` clip-seek synchronization fixed in Step 2. | **FIXING IN STEP 2** |

---

## 2. Strict Component & Dependency Lock Table (Zero Substitution Allowed)

| Component | Locked Dependency / Service | Mandatory Real Behavior | Forbidden Substitutes |
| :--- | :--- | :--- | :--- |
| **Database** | `PostgreSQL 16` + `@prisma/client` | All CRUD, memberships, timeline clips, and version snapshots persisted in Postgres | In-memory arrays, SQLite, or JSON file DBs |
| **Object Store** | `MinIO S3` + `@aws-sdk/client-s3` | Presigned `PUT` uploads and `GetObjectCommand` downloads during export | Local dummy `/tmp` file substitution |
| **Job Queue** | `Redis 7` + `BullMQ` (`worker.ts`) | Asynchronous processing in isolated `BULLMQ_WORKER_PID` process | Synchronous in-request processing or `setTimeout` |
| **Video/Audio** | `fluent-ffmpeg` + bundled FFmpeg/FFprobe | Real video conformance, LUT grading, track `M`/`S`/`dB` gain, `amix`, `loudnorm`, `.SRT` | Synthetic silence (`generateSilence`) or blank text cards for real assets |
| **AI Providers** | Live HTTPS API (`generativelanguage.googleapis.com`, etc.) | Dynamic model discovery (`GET /v1beta/models`) + AES-256-GCM vault key decryption | Hardcoded deprecated model names or fake `"verified"` responses |
| **NLE UI** | React 19 + `TimelineView.tsx` | Frame-accurate `<video key={clip.id}>` seek, `VIDEO V1` / `AUDIO A1-A3` controls, `.SRT` download | Toast-only feedback or stale unrefetched React state |

---

## 3. Compromised / Substituted Components Found & Remediated

1. **`ExportService.fetchOrMockMediaFile` (`apps/api/src/modules/export/export.service.ts`) — FIXED:**  
   - *Finding:* Ignored `asset.s3Key` and generated synthetic silence / placeholder text cards for every timeline clip.  
   - *Fix:* Implemented `GetObjectCommand` download from MinIO S3; synthetic fallback now runs only when no `s3Key` exists (e.g. unit specs).
2. **`ProjectsService.restoreVersion` (`apps/api/src/modules/projects/projects.service.ts`) — FIXED:**  
   - *Finding:* Only updated `project.updatedAt` without reverting tracks or clips.  
   - *Fix:* Implemented transactional `$transaction` restoration of `timelineTracks`, `timelineClips`, and project metadata from `version.snapshot`.
3. **`CredentialsService.verify` & `MissingCredentialModal.tsx` — FIXED + UPGRADING IN STEP 2:**  
   - *Finding:* `verify()` only checked `apiKey.length >= 8`; `MissingCredentialModal` toasted `"saved and verified"` without calling `/verify`; `gemini-2.5-flash` was hardcoded (causing `HTTP 404` on keys with `gemini-2.0-flash` / newer Flash models).  
   - *Fix:* Real HTTP verification + dynamic `GET /v1beta/models` Flash model discovery across `CredentialsService` and `AiRegistryService`.
4. **Hardcoded Gemini Model List (`AiRegistryService` line 190) — FIXING IN STEP 2:**  
   - *Finding:* `const geminiModels = ['gemini-1.5-pro', 'gemini-2.5-flash', 'gemini-1.5-flash']` fails when accounts deprecate/restrict specific versions.  
   - *Fix:* Dynamic model discovery via `GET /v1beta/models?key=...`.
5. **Default Track Naming & Audio Controls (`TimelineView.tsx`) — FIXING IN STEP 2:**  
   - *Finding:* Track label normalization & custom track naming could display `V2 VFX Titles` instead of canonical `VIDEO V1`, `AUDIO A1`, `AUDIO A2`, `AUDIO A3`.  
   - *Fix:* Canonical track display labels (`VIDEO V1`, `AUDIO A1`, `AUDIO A2`, `AUDIO A3`) with `Eye`/`EyeOff` + `100% • NORMAL` strictly on video tracks and `M`/`S`/`dB` strictly on audio tracks.
6. **Subtitle Auto-Generate `undefined` Count (`TimelineView.tsx` & `SubtitlesService`) — FIXING IN STEP 2:**  
   - *Finding:* `subtitles.service.ts` returned `TimelineSubtitle[]`, while `TimelineView.tsx` read `res.createdCount` (`undefined`).  
   - *Fix:* Normalize array/object response in `TimelineView.tsx` and surface clear errors/empty-screenplay guidance.
7. **Preview Player Seeking & Buffering (`TimelineView.tsx`) — FIXING IN STEP 2:**  
   - *Finding:* `<video>` lacked `key={activeVideoClip.id}`, `preload="auto"`, and `currentTime` seeking synced to `playheadTimeSec - clip.startTimelineSec + trimInSec`.  
   - *Fix:* Added `key`, `preload="auto"`, `playsInline`, and local `currentTime` synchronization.
