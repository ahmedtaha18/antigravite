# THE CRAFTSMAN CONSTITUTION v7.0 (Final Master Render, FinOps Enforcement & Broadcast Interchange Standard)

**Project:** CineCraft Studio  
**Status:** Permanent, Non-Negotiable Engineering Law  

---

## Article I — Original Blueprint & Schema Fidelity
Always inspect original repo docs, `apps/api/prisma/schema.prisma`, `docker-compose.yml`, and `package.json` before modifying any module. Zero substitution of `PostgreSQL 16`, `MinIO S3`, `Redis 7 + BullMQ`, `FFmpeg / FFprobe`, `EBU R128`, or `FCPXML`.

## Article II — Zero Mocks, Zero Stubs, Zero Local Fake Servers
Never use local mock HTTP servers, fake render progress bars without real files, or hardcoded FinOps/EDL/FCPXML outputs. Every export and snapshot must execute against the live Docker/Node stack and survive `page.reload()`.

## Article III — Media & Storage Integrity (`MinIO S3 + FFprobe`)
Always resolve fresh readable MinIO URLs on fetch (never expired `403` links), probe every uploaded/bound/normalized/rendered asset with real `ffprobe` (`durationSec`, `width`, `height`, `fps`, `codec`), preserve UTF-8 Arabic/English filenames, and enforce referential guards (`HTTP 409`) before physical MinIO + DB deletion.

## Article IV — Capability-Separated AI, FinOps Accounting & Google Flow Workflow
Strictly separate `TEXT` (excluding `-tts`, `-image`, `-embedding`, `-robotics`, `-computer-use`, `imagen-`, `veo-`), `IMAGE`, `AUDIO`, and `VIDEO` discovery/routing with `503`/`429` exponential backoff, real FinOps ledger recording, and 1-click Google Flow `Copy Prompt` + `Upload/Bind .mp4`.

## Article V — Deterministic NLE Timecode & Non-Overlapping Math
Maintain flush sequential `Auto-Assemble` timecodes, real `Blade`/`Lift`/`Ripple` math, and playhead sync at `00:00:00:00`.

## Article VI — Universal Physical & Functional Causality (Zero Cosmetic Controls Across the Entire Studio)
1. **NO UI control (button, toggle, slider, dropdown, lock, or export action) in ANY view may exist as a cosmetic React state toggle.** Every single control MUST prove its real physical/domain effect on the underlying media, engine, database, or downloadable artifact:
   - **Stage 07 FinOps Ledger & Hard Budget Guard:** Cost metrics must aggregate real PostgreSQL `AiGenerationJob`/ledger records; saving a Project Budget Cap must persist across `page.reload()` AND enforce a real backend guard (`HTTP 402`/`403`/`400`) blocking AI dispatches that exceed the cap with a full untruncated banner.
   - **Stage 07 Master Export (`MP4` / `ProRes`):** Must execute real `ffmpeg` assembly over the project's `TimelineClip`s (honoring `trimStartSec`/`trimEndSec`, active `masteringProfile` Color LUT / Letterbox / Target LUFS, and subtitles), upload the rendered master to MinIO S3, validate it with real `ffprobe` (`durationSec > 0`, valid video/audio streams), and expose a working `HTTP 200` download link persisting across `page.reload()`.
   - **Stage 07 `FCPXML` & `EDL` Interchange:** Must serialize real PostgreSQL `TimelineClip` names, timecodes, and tracks into valid downloadable XML/EDL artifacts in MinIO S3 (`HTTP 200` with verified clip names and XML/EDL structure—never empty stubs).
   - **Stage 07 Snapshots & Collaboration/Lock Controls:** Creating a Project Snapshot must persist a real point-in-time record in PostgreSQL across `page.reload()`, and any timeline/project lock or team role action must enforce real backend persistence and API mutation guards.
2. Every control's state and effect must persist in PostgreSQL across `page.reload()`.

## Article VII — Cross-View State Consistency
Vault -> Storyboard -> NLE Timeline -> QC & Mastering -> Final Export must operate as one unbroken, database-persisted production pipeline.

## Article VIII — Zero Silent Failures & Zero Console/500 Errors
Every validation/API error must render untruncated in the UI; every Playwright gate must fail immediately on ANY uncaught `pageerror`, `console.error`, or unexpected `HTTP 500`.

## Article IX — Single-Stage Visual Checkpoint Gate
Execute ONE stage at a time, capture full-page screenshots in `stage-XX-checkpoints/` asserting real DOM + physical/file/DB causality + `page.reload()` persistence, clean up temporary E2E records/S3 objects, and **STOP** for final human visual certification.
