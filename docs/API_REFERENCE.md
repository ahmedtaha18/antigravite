# CineCraft Studio: REST API Specification & Reference

> **Base URL:** `http://localhost:4000/api/v1`  
> **Interactive Swagger UI:** `http://localhost:4000/api/v1/docs`  
> **Protocol:** HTTP/1.1 with JSON request/response bodies  
> **Authentication:** Bearer JWT in `Authorization` header (`Bearer <accessToken>`)  

---

## 1. Authentication & Session Module (`/auth`)

### Register User
* **Method & Route:** `POST /auth/register`
* **Access:** Public
* **Request Body:**
  ```json
  {
    "email": "director@cinecraft.internal",
    "password": "Password123!",
    "name": "Jane Director"
  }
  ```
* **Response (`201 Created`):**
  ```json
  {
    "user": { "id": "uuid", "email": "director@cinecraft.internal", "name": "Jane Director", "role": "DIRECTOR" },
    "accessToken": "eyJhbGciOi...",
    "refreshToken": "eyJhbGciOi..."
  }
  ```

### Login
* **Method & Route:** `POST /auth/login`
* **Access:** Public
* **Request Body:** `{ "email": "...", "password": "..." }`
* **Response (`200 OK`):** `{ "user": {...}, "accessToken": "...", "refreshToken": "..." }`

### Refresh Access Token
* **Method & Route:** `POST /auth/refresh`
* **Access:** Public
* **Request Body:** `{ "refreshToken": "..." }`
* **Response (`200 OK`):** `{ "accessToken": "...", "refreshToken": "..." }`

### Get Current Profile
* **Method & Route:** `GET /auth/me`
* **Access:** Authenticated (`Bearer <token>`)
* **Response (`200 OK`):** User object with id, email, name, role, and timestamps.

---

## 2. Encrypted Provider Credentials Vault (`/credentials`)

### List Credentials
* **Method & Route:** `GET /credentials`
* **Access:** Authenticated
* **Response (`200 OK`):** Array of credentials with masked keys (`fk-...e2e9`), balance, and status.

### Store / Update Credential
* **Method & Route:** `POST /credentials`
* **Access:** Authenticated
* **Request Body:**
  ```json
  {
    "provider": "FAL_AI",
    "apiKey": "fk-real-secret-key-never-leaked",
    "nickname": "Production Fast Key",
    "initialBalanceUsd": 50.00,
    "lowBalanceAlertUsd": 5.00
  }
  ```
* **Response (`201 Created`):** Stored credential record with masked key hint.

### Verify Credential Probe
* **Method & Route:** `POST /credentials/:id/verify`
* **Access:** Authenticated
* **Response (`200 OK`):** `{ "status": "ACTIVE", "verifiedAt": "2026-11-24T..." }`

### Delete Credential
* **Method & Route:** `DELETE /credentials/:id`
* **Access:** Authenticated
* **Response (`200 OK`):** `{ "deleted": true }`

---

## 3. Projects & Production Bible Vaults

### List Production Presets
* **Method & Route:** `GET /presets`
* **Access:** Authenticated
* **Response (`200 OK`):** Array of presets (e.g. `CINEMATIC_ANAMORPHIC`, `CYBERPUNK_ANIME`, `1940S_FILM_NOIR`, `DOCUMENTARY_REALISM`, `FANTASY_EPIC`).

### Create Project
* **Method & Route:** `POST /projects`
* **Access:** Authenticated
* **Request Body:**
  ```json
  {
    "title": "Neon Horizon",
    "logline": "A rogue synthetic operative infiltrates the skydeck.",
    "productionMedium": "CINEMATIC_ANAMORPHIC",
    "aspectRatio": "2.39:1",
    "targetFps": 24,
    "targetDurationSec": 120
  }
  ```
* **Response (`201 Created`):** Project entity with automatically initialized tracks (`V1`, `A1`, `A2`, `A3`).

### Get Project Workspace Graph
* **Method & Route:** `GET /projects/:projectId/workspace`
* **Access:** Authenticated
* **Response (`200 OK`):** Deep nested tree containing project metadata, members, bible vaults, scenes, and timeline tracks.

### Production Bible: Characters
* `POST /vault/characters` — Create character with turnaround images (`frontReferenceUrl`, `sideReferenceUrl`, `backReferenceUrl`) and prompt tags.
* `GET /vault/characters` — List all characters owned by the user.
* `POST /projects/:projectId/characters/:characterId` — Link character to project.
* `DELETE /projects/:projectId/characters/:characterId` — Unlink character from project.

### Production Bible: Locations & Props
* `POST /vault/locations` — Create location with `acousticEnvironment` (`CYBERPUNK_RAIN_URBAN`, etc.).
* `POST /vault/props` — Create prop with visual tags and importance weight.
* `POST /projects/:projectId/locations/:locationId` — Link location to project.
* `POST /projects/:projectId/props/:propId` — Link prop to project.

---

## 4. Universal Media Bin & S3 Ingestion (`/projects/:projectId/media`)

### Presign Direct Upload URL
* **Method & Route:** `POST /projects/:projectId/media/presign-upload`
* **Access:** Authenticated
* **Request Body:**
  ```json
  {
    "filename": "practical_b_roll.mp4",
    "contentType": "video/mp4",
    "fileSizeBytes": 15420000
  }
  ```
* **Response (`200 OK`):** `{ "uploadUrl": "http://localhost:9000/...", "storageKey": "projects/.../media/...", "publicUrl": "..." }`

### Confirm Uploaded Media
* **Method & Route:** `POST /projects/:projectId/media/confirm` *(Alias: `/confirm-upload`)*
* **Access:** Authenticated
* **Request Body:**
  ```json
  {
    "filename": "practical_b_roll.mp4",
    "storageKey": "projects/.../media/...",
    "fileSizeBytes": 15420000,
    "mimeType": "video/mp4",
    "durationSec": 8.5,
    "width": 1920,
    "height": 1080,
    "fps": 24
  }
  ```
* **Response (`201 Created`):** `MediaAsset` record available in the Media Bin.

---

## 5. Storyboard & Multi-Take Generation (`/scenes`, `/shots`)

### Create Scene & Shot
* `POST /projects/:projectId/scenes` — Create scene with sound cues and narrative summary.
* `POST /scenes/:sceneId/shots` — Create shot with camera blocking (focal length, 180° camera position, lighting).

### Generate Multi-Angle AI Coverage
* **Method & Route:** `POST /shots/:shotId/generate-coverage`
* **Access:** Authenticated
* **Request Body:**
  ```json
  {
    "angles": ["WIDE_ESTABLISHING", "MEDIUM_CLOSE_UP", "OVER_THE_SHOULDER"],
    "promptOverride": "Dr. Sarah Chen checks her neural drive in heavy neon rain."
  }
  ```
* **Response (`201 Created`):** Dispatches asynchronous BullMQ jobs; returns take placeholders.

### Activate Cut Take & Continuous Chaining
* `PATCH /shots/:shotId/takes/:takeId/activate` — Sets take as the primary cut choice.
* `POST /takes/:takeId/extend` — Extends video duration seamlessly with `parentTakeId` chaining.
* `POST /shots/:shotId/takes/import` *(Alias: `/import-take`)* — Binds an external MediaAsset as a shot take.

---

## 6. Dual-Mode Multi-Track NLE Timeline (`/timeline`)

### Auto-Assemble Rough Cut
* **Method & Route:** `POST /projects/:projectId/timeline/auto-assemble`
* **Access:** Authenticated
* **Response (`200 OK`):**
  ```json
  {
    "assembledClipsCount": 6,
    "masterDurationSec": 24.5
  }
  ```

### Track Management
* `POST /projects/:projectId/timeline/tracks` — Add custom video (`VIDEO_V2_OVERLAY`) or audio track.
* `PATCH /projects/:projectId/timeline/tracks/:trackId` *(Alias: `/timeline/tracks/:id`)* — Update mute, solo, track gain, or lock.
* `DELETE /projects/:projectId/timeline/tracks/:trackId` *(Alias: `/timeline/tracks/:id`)* — Delete track and contents.

### Clip Editing & Blade Tool
* `POST /timeline/tracks/:trackId/clips` — Place media clip or native `TEXT_CARD` title.
* `POST /timeline/clips/:clipId/split` — **Blade Tool**: splits clip at `splitAtSec` into two distinct contiguous clips.
* `DELETE /timeline/clips/:clipId?ripple=true` — Deletes clip; ripples downstream clips left to close gaps.

### Subtitle Automation
* `POST /projects/:projectId/timeline/subtitles/auto-generate` — Auto-generates subtitle cues from dialogue takes.
* `POST /projects/:projectId/timeline/subtitles/import-srt` — Ingests external `.srt` file.

---

## 7. Master Export & Transcoding (`/export`)

### Pre-Flight Diagnostic QC Scan
* **Method & Route:** `GET /projects/:projectId/export/qc-check`
* **Response (`200 OK`):**
  ```json
  {
    "isReadyForExport": true,
    "issues": [],
    "totalDurationSec": 24.5,
    "videoTracksCount": 2,
    "audioTracksCount": 3
  }
  ```

### Dispatch Master Render
* **Method & Route:** `POST /projects/:projectId/export/render`
* **Request Body:**
  ```json
  {
    "preset": "DRAFT_480P_FAST",
    "colorGradePreset": "MATRIX_TEAL_ORANGE",
    "loudnessNorm": "EBU_R128",
    "burnSubtitles": false
  }
  ```
* **Response (`201 Created`):** Queues render job; generates master MP4 downloadable via S3.

### NLE Interchange & Audio Stems
* `POST /projects/:projectId/export/nle` — Generates `timeline.fcpxml` and `timeline.edl`.
* `POST /projects/:projectId/export/stems` — Generates multi-track `stems_bundle.zip` (Dialogue, Music, SFX).

---

## 8. FinOps Quota Engine & Version Snapshots (`/usage`, `/snapshots`)

### User Global Overview & Project Ledger
* `GET /usage/overview` — Aggregated spending across all projects and provider distribution.
* `GET /projects/:projectId/usage` — Itemized multi-stem cost ledger for the active project.
* `GET /usage/estimate?provider=FAL_AI&units=5&modelName=flux-pro` — Real-time pre-flight cost estimate.

### Immutable Version Snapshots
* `POST /projects/:projectId/snapshots` — Creates tagged version (e.g. `v1.0.0-gold-master`).
* `GET /projects/:projectId/snapshots` — Lists chronological snapshot history.
