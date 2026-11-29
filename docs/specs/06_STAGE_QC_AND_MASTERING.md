# Stage 06: Pre-Flight QC & FFmpeg Mastering (`06_STAGE_QC_AND_MASTERING.md`)

## 1. Component Lock
- **Queue & Worker:** `Redis 7` + `BullMQ` (`export` queue, `ExportProcessor` in `worker.ts`).
- **Media Engine:** `fluent-ffmpeg` + `@ffmpeg-installer/ffmpeg` + `@ffprobe-installer/ffprobe`, `MediaConformanceService`, `AudioMixerService`, `ExportService`, `NleInterchangeService` (`xml2js`), `archiver`.
- **Storage:** `MinIO S3` (`GetObjectCommand` for input media download; `PutObjectCommand` + `getSignedUrl` for master output).
- **Frontend View:** `ExportMasteringView.tsx`.

## 2. Exact Contracts
- `GET /api/v1/projects/:projectId/timeline/qc` -> `QcReport` (`canExport`, `issues`).
- `POST /api/v1/projects/:projectId/exports` -> `{ exportId, status: 'QUEUED', exportPreset }`.
- `GET /api/v1/projects/:projectId/exports` & `GET /api/v1/exports/:exportId` -> live status/progress + `outputUrl` / `presignedDownloadUrl`.
- `POST /api/v1/exports/:exportId/cancel` -> transitions active job to `CANCELLED`.

## 3. UI Error-Visibility & Reload Persistence
- Submit button disabled with `'Resolve QC Errors Before Master Render'` when `!qcReport.canExport`.
- Active jobs poll every 2.5s until `COMPLETED`/`FAILED`/`CANCELLED`; `Cancel Job` button cancels active jobs; failed jobs render full untruncated `[data-testid="export-error-*"]`.

## 4. Anti-Shortcut Blacklist
- **BANNED:** Generating synthetic silence or placeholder text cards when `asset.s3Key` exists in MinIO.
- **BANNED:** Ignoring track `isMuted` or `trackGainDb` during FFmpeg stem mixing.

## 5. Isolated Physical Gate Test
1. Empty timeline -> QC blocks render visibly.
2. Render MP4 with `AUDIO_A1` unmuted vs. muted -> `ffmpeg -af volumedetect` proves `mutedDb < baselineDb - 10` (`-38.9dB` -> `-91dB`) and `ffprobe` confirms valid `h264` + `aac` streams.
