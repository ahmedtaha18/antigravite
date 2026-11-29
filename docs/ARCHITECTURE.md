# CineCraft Studio: System Architecture & Security Whitepaper

> **Document Version:** 1.0.0 (Production Master)  
> **Platform Classification:** Autonomous Generative Cinema & Dual-Mode NLE Workstation  
> **Target Audience:** Systems Architects, Principal Engineers, Security Officers, and Pipeline Technical Directors  

---

## 1. Monorepo Topology & Modular Isolation

CineCraft Studio is structured as an enterprise TypeScript monorepo with strict architectural boundaries between the backend API core, the workstation frontend, and the local cloud service mesh:

```
cinecraft-studio/
├── apps/
│   ├── api/                     # Backend Core Platform (NestJS 10 + Prisma)
│   │   ├── prisma/              # Relational Schema & Migration History
│   │   └── src/
│   │       ├── main.ts          # HTTP API Server Entry Point (API_SERVER_PID)
│   │       ├── worker.ts        # Standalone BullMQ Worker Entry Point (BULLMQ_WORKER_PID)
│   │       ├── worker.module.ts # Headless Worker Module (Processors: Jobs & Export)
│   │       ├── common/          # Crypto, Filters, Guards, Interceptors
│   │       └── modules/         # Isolated Business & Rendering Modules
│   │           ├── auth/        # Argon2, JWT Pair, RBAC
│   │           ├── credentials/ # Encrypted API Keys Vault (Fail-fast validation)
│   │           ├── projects/    # Projects & Workspace Graph
│   │           ├── vaults/      # Production Bible (Characters/Locations/Props)
│   │           ├── media/       # Universal Media Bin & Presigned S3
│   │           ├── ai-engine/   # Multi-Provider Adapters & Consistency Engine (Runway, Suno, Cartesia)
│   │           ├── storyboard/  # Scenes, Shots, Multi-Takes, Coverage Generator
│   │           ├── timeline/    # Multi-Track NLE Engine & Subtitle Generators
│   │           ├── export/      # Pre-flight QC, FFmpeg Transcoder & Multi-Track xml2js FCPXML
│   │           ├── usage/       # FinOps Cost Engine & Ledger
│   │           ├── jobs/        # Redis + BullMQ Asynchronous Dispatcher & JobsProcessor
│   │           └── storage/     # AWS S3 / MinIO Object Storage Service
│   └── web/                     # Frontend Studio Workstation (React 19 + Vite 6)
│       ├── src/
│       │   ├── components/      # 6 Studio Stages, Interactive Pointer NLE Timeline
│       │   ├── context/         # AuthContext & StudioContext
│       │   ├── lib/             # Strictly Typed API Client (api.ts)
│       │   └── types/           # Production Enums & Response Interfaces
│       └── test/                # Vitest Component & Workflow Test Suites (14+ tests)
├── docker-compose.yml           # PostgreSQL 16, Redis 7, MinIO S3
├── start-studio.bat             # Production Launcher (Socket polling, migrations)
├── stop-studio.bat              # Graceful PID Termination & Container Teardown
└── scripts/
    ├── live-e2e-audit.mjs       # Autonomous 8-Stage E2E Audit Script
    └── reset-workspace.bat      # Pristine Workspace Reset Tool
```

### The "Zero-Touch" Architectural Isolation Principle
To prevent cascading regressions during rapid feature iteration, each phase is isolated in its own NestJS module with explicit public service contracts:
* Modules communicate exclusively through typed service injection or Redis message queues.
* Database mutations are strictly transactional (`prisma.$transaction`) to preserve referential integrity across complex multi-entity operations (such as auto-assembling a rough cut or splitting a clip).
* Database BigInt values (`fileSizeBytes`) are automatically polyfilled at the process level to serialize into safe JSON numbers for browser clients.

---

## 2. Database Schema & Entity Relationship Architecture

The data architecture is implemented on PostgreSQL 16 using Prisma ORM. Below is the relational model:

```mermaid
erDiagram
    User ||--o{ ProjectMember : "participates in"
    User ||--o{ UserCredential : "owns encrypted keys"
    User ||--o{ Character : "creates in Bible"
    User ||--o{ Location : "creates in Bible"
    User ||--o{ Prop : "creates in Bible"
    User ||--o{ VoiceProfile : "creates in Bible"
    
    Project ||--o{ ProjectMember : "has members"
    Project ||--o{ MediaAsset : "contains media"
    Project ||--o{ Scene : "structured into"
    Project ||--o{ TimelineTrack : "master timeline"
    Project ||--o{ TimelineMarker : "review markers"
    Project ||--o{ TimelineSubtitle : "subtitles"
    Project ||--o{ ExportJob : "generates exports"
    Project ||--o{ UsageLog : "logs compute cost"
    Project ||--o{ ProjectVersion : "snapshots"

    Scene ||--o{ Shot : "broken down into"
    Shot ||--o{ ShotTake : "has multi-takes"
    ShotTake ||--o{ ShotSegment : "surgical segments"
    ShotTake }o--|| MediaAsset : "references render"

    TimelineTrack ||--o{ TimelineClip : "holds clips"
    TimelineClip }o--o| MediaAsset : "links media"

    Project }o--o{ Character : "links bible assets"
    Project }o--o{ Location : "links bible assets"
    Project }o--o{ Prop : "links bible assets"
```

### Key Architectural Highlights
1. **Cross-Project Production Bible:** `Character`, `Location`, and `Prop` belong to the `User` (`userId`), allowing an overarching production asset to be reused across episodic projects without duplication. A project joins characters through the implicit relational table `_ProjectCharacters`.
2. **Multi-Take Chaining:** `ShotTake` supports hierarchical extensions via `parentTakeId`. When a director extends a 5-second video into an 8-second video, the system preserves the lineage and active take selection.
3. **Surgical Segments:** `ShotSegment` enables micro-patching: if frame 48 to 72 contains a minor visual anomaly, an editor can dispatch a refined prompt for only that sub-segment without re-generating the entire shot.
4. **Deterministic Version Snapshots:** `ProjectVersion` serializes the entire workspace graph (scenes, shots, timeline tracks, and clips) into an immutable JSON snapshot (`v1.0.0-gold-master`), enabling instant rollback or historical comparison.

---

## 3. Security Architecture & Threat Defense

### Authentication & Token Rotation
* **Password Hashing:** Passwords are hashed with **Argon2id** using optimized memory cost and parallelism parameters.
* **Dual-Token Architecture:**
  - **Access Tokens:** Short-lived (15 minutes), signed with `JWT_SECRET`, containing `sub`, `email`, and system `role`.
  - **Refresh Tokens:** Long-lived (7 days), signed with `JWT_REFRESH_SECRET`, stored hashed in Redis.
  - **Rotation on Use:** Calling `POST /api/v1/auth/refresh` invalidates the old refresh token and issues a new pair, neutralizing token replay attacks.

### Role-Based Access Control (RBAC)
Every route is guarded by `JwtAuthGuard` and `RolesGuard`. Role permissions are hierarchical:
* **`DIRECTOR` (Owner):** Full project CRUD, team member management, FinOps quota override, master export rendering, and snapshot tagging.
* **`EDITOR`:** Storyboard editing, multi-take generation, NLE timeline track/clip operations, blade splitting, and draft rendering. Cannot alter project membership or billing credentials.
* **`VIEWER`:** Read-only access to storyboard matrix, playback of conformed timeline clips, and inspection of QC reports.

### Encrypted AI Credentials Vault (Zero-Leak Architecture)
To support multi-provider AI generation without vendor lock-in, CineCraft Studio allows users to store custom API keys (OpenAI, Gemini, Anthropic, ElevenLabs, Runway, Kling, Fal.ai, etc.).
* **Encryption Algorithm:** Keys are encrypted at rest using **AES-256-GCM** via Node.js native `crypto`.
* **Key Derivation:** An initialization vector (IV, 12 bytes) and authentication tag (16 bytes) are generated per encryption operation:
  $$\text{Ciphertext} = \text{AES-256-GCM}_{K}(\text{Plaintext}, \text{IV})$$
* **Zero Plaintext Egress:** The API never returns plaintext API keys in any endpoint response. Responses contain only the provider type, nickname, creation timestamp, and a cryptographically masked hint (e.g. `fk-...9a2f`).

### S3 / MinIO Storage Model
* **Presigned Uploads:** File uploads bypass the application server entirely. Clients request a presigned URL (`POST /media/presign-upload`) and execute an HTTP `PUT` directly to MinIO, preventing large binary payloads from blocking Node.js event loops.
* **Anonymous Read Policy:** Upon initialization, `StorageService` applies an anonymous public read bucket policy to `arn:aws:s3:::cinecraft-assets/*`. This guarantees that browser `<video>` elements and timeline preview monitors stream media assets natively without expiring query strings.

---

## 4. Multi-Provider AI Architecture & Consistency Engine

```mermaid
sequenceDiagram
    participant User as Director / Editor
    participant API as NestJS Storyboard
    participant Engine as AI Consistency Engine
    participant Vault as Production Bible Vault
    participant Queue as Redis / BullMQ
    participant Worker as Generation Worker
    participant Provider as External AI Gateway (Fal.ai / Runway)
    participant MinIO as MinIO S3

    User->>API: Click "Generate Coverage" on Shot
    API->>Vault: Fetch Character (3-angle URLs) & Location Acoustic Profile
    API->>Engine: Compile Style-Adaptive Prompt
    Engine-->>API: Enriched Prompt with Master Style Tags
    API->>Queue: Enqueue Generation Jobs (Wide, CU, OTS)
    Queue->>Worker: Dequeue Job Payload
    Worker->>Provider: Signed HTTPS Request (Encrypted Key)
    Provider-->>Worker: Stream Result / Webhook Callback
    Worker->>MinIO: Write conformed MP4 / WAV Binary
    Worker->>API: Register MediaAsset & Create ShotTake
    API-->>User: Real-Time WebSocket / Polling Notification
```

### Style-Adaptive Prompt Compilation
The `AiRegistryService` compiles raw user prompts into model-specific conditioning prompts by injecting:
1. **Production Medium Presets:** Aspect ratios, focal lengths, shutter angles, and film stock characteristics (e.g. *Cinemascope 2.39:1*, *35mm Kodak 5219*, *Anamorphic Lens Flare*).
2. **Visual Consistency Tags:** Appending Character facial geometry landmarks and turnaround reference image URLs into image-to-image or video conditioning latents.
3. **Acoustic Environment Profiles:** Injecting acoustic models (e.g. *Cyberpunk Rain Urban*, *Echoing Cathedral*) into dialogue TTS and background Foley engines.

---

## 5. Hierarchical Chunked FFmpeg Transcoding Pipeline

CineCraft Studio features an in-process, multi-pass rendering pipeline using bundled static FFmpeg and FFprobe binaries:

```
[Timeline Clips & Audio Tracks]
             │
             ▼
   [1. Pre-Flight Diagnostic QC]  ──► (Check Aspect Ratios, Missing Frames, Broken Audio)
             │
             ▼
   [2. Video Conformance Pass]    ──► (Conform Framerate to 24fps, Rescale, Color Matrix)
             │
             ▼
   [3. LUT & Color Grading]       ──► (Apply 3D Cube LUT: Matrix Teal-Orange, Bleach Bypass)
             │
             ▼
   [4. Audio Stems Normalization] ──► (Track Gain + EQ Presets: Warm Vocal, Treble Boost)
             │
             ▼
   [5. Sidechain Ducking Pass]    ──► (Compress A2 Music / A3 SFX when A1 Dialogue peaks)
             │
             ▼
   [6. EBU R128 Loudness Master]  ──► (Target Integrated -24.0 LUFS, True Peak -1.0 dBTP)
             │
             ▼
   [7. Packaging & Delivery]      ──► (MP4 Web/ProRes + FCPXML + CMX 3600 EDL + Stems ZIP)
```

### Key Audio Features
* **Multi-Stem Ducking:** Automatic sidechain compression dynamically ducks background music (`A2`) and atmospheric sound effects (`A3`) whenever voice dialogue (`A1`) is active.
* **Broadcast Loudness Compliance:** The `loudnorm` filter measures and adjusts program loudness to EBU R128 (-24 LUFS) and ATSC A/85 standards, preventing clipping in broadcast playback.
