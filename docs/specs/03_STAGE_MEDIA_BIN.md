# Stage 03: Universal Media Bin & MinIO S3 Vault (`03_STAGE_MEDIA_BIN.md`)

## 1. Component Lock
- **Object Storage:** `MinIO S3` (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`), bucket `cinecraft-assets` with public read policy.
- **Database:** `PostgreSQL 16` via Prisma model `MediaAsset` (`BigInt fileSizeBytes`, `s3Key`, `publicUrl`, `assetType`, `stemCategory`).
- **Backend Module:** `MediaModule` (`media.controller.ts`, `media.service.ts`), `StorageModule`.
- **Frontend View:** `MediaBinView.tsx`, `SlideOutMediaDrawer.tsx`.

## 2. Exact Contracts
- `POST /api/v1/projects/:projectId/media/presign-upload` -> `{ uploadUrl, s3Key, publicUrl, bucket }`
- Direct browser HTTP `PUT` to `uploadUrl` (MinIO S3).
- `POST /api/v1/projects/:projectId/media/confirm` -> creates `MediaAsset` in Postgres.
- `POST /api/v1/projects/:projectId/media/ingest-external` -> registers external URL asset.
- `GET /api/v1/projects/:projectId/media` -> lists project assets.

## 3. UI Error-Visibility & Reload Persistence
- `MediaBinView.tsx` validates MIME/extension before upload and renders `[data-testid="media-bin-error"]` with full untruncated reason on unsupported files (e.g. `.txt`) or failed S3 `PUT`.
- Uploaded `.mp4`, `.wav`, and `.png` cards render with `<video>`/`<audio>`/`<img>` previews and persist across `page.reload()`.

## 4. Anti-Shortcut Blacklist
- **BANNED:** Substituting local `/tmp` paths or fake URLs instead of real MinIO S3 `PUT` uploads.
- **BANNED:** Silently accepting unsupported non-media files.

## 5. Isolated Physical Gate Test
1. Upload `.txt` file -> assert `[data-testid="media-bin-error"]` renders visibly.
2. Upload real FFmpeg-generated `.mp4`, `.wav`, and `.png` -> assert HTTP `200` on MinIO `publicUrl`, cards render in DOM, filter tabs (`VIDEO`, `AUDIO`, `IMAGE`, `ALL`) & search work, and cards persist after `page.reload()`.
