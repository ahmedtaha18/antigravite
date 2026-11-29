# CineCraft Studio — Sprint Backlog

> **Definition of Done (DoD):** No User Story below may be marked `[x] Done` until all tasks are complete, `tsc --noEmit` & `npm run build` pass (`exit 0`), and `04-qa-playwright-auditor` verifies every Acceptance Criterion (AC) in headless Playwright against live `http://localhost:5173` and `http://localhost:4000` with clean teardown.

---

## Epic 1: NLE Timeline Interactive Track Controls (`M` / `S` / `dB` / Delete)
- [x] **US-1.1: Interactive Track Mute (`M`), Solo (`S`), Gain (`dB`), and Delete Controls** *(Done)*
  - **Story:** As an Editor, I want to click `M` (Mute), `S` (Solo), adjust `dB` gain, and delete custom tracks on the NLE Timeline so that audio/video playback responds immediately and persists in PostgreSQL.
  - **Acceptance Criteria (AC):**
    - Clicking `M` toggles track mute via `PATCH /projects/:projectId/timeline/tracks/:trackId`, updates `<video>`/`<audio>` `muted` state, and survives `page.reload()`.
    - Clicking `S` toggles track solo via `PATCH` and mutes non-solo audio tracks during playback, surviving `page.reload()`.
    - Adjusting `dB` gain (`-` / `+`) updates `trackGainDb` via `PATCH` and scales media `volume`, surviving `page.reload()`.
    - Deleting a custom track calls `DELETE` and removes it from the DOM and PostgreSQL.
  - **Tasks:**
    - [x] Verify track header buttons (`M`, `S`, `dB`, `Delete`) in `TimelineView.tsx` and API persistence.
    - [x] Verify real Playwright mouse clicks and `page.reload()` persistence.

---

## Epic 2: Mouse-First Media Bin `+ Add` & Timeline Drag-Drop
- [x] **US-2.1: Desktop Mouse-First Media Bin `+ Add` and Drag-Drop onto Timeline Tracks** *(Done)*
  - **Story:** As an Editor, I want to click `+ Add` in the Slide-Out Media Drawer or drag-and-drop Media Bin assets directly onto NLE tracks with a standard laptop mouse/trackpad so clips are placed accurately and persist.
  - **Acceptance Criteria (AC):**
    - Clicking `+ Add` on a Media Bin item places a clip on the matching track (`VIDEO_V1` or `AUDIO_A1`) via `POST /projects/:projectId/timeline/clips`.
    - Dragging a clip horizontally or trimming handles with standard `mousedown` / `mousemove` / `mouseup` updates `startTimelineSec` / `endTimelineSec` and persists via `PATCH`.
    - Placed/moved clips render visibly (`boundingBox().width > 0`) and survive `page.reload()`.
  - **Tasks:**
    - [x] Audit `SlideOutMediaDrawer.tsx` and `TimelineView.tsx` drag/pointer handlers for laptop mouse/trackpad compatibility.
    - [x] Verify `+ Add` and mouse drag/trim in Playwright.

---

## Epic 3: Authenticated `.SRT` Subtitle Export (Blob Download)
- [x] **US-3.1: Authenticated `.SRT` Subtitle Download via Fetch + Blob** *(Done)*
  - **Story:** As an Editor, I want to export timeline subtitles as an `.srt` file via an authenticated `fetch` + `Blob` download so protected API routes never fail with `HTTP 401` in the browser.
  - **Acceptance Criteria (AC):**
    - Clicking `Export .SRT` calls `GET /api/v1/projects/:projectId/timeline/subtitles/export-srt` with `Authorization: Bearer <token>`.
    - Response is converted to a `Blob` (`text/plain`) and downloaded cleanly without opening a raw unauthenticated `/api/...` tab.
  - **Tasks:**
    - [x] Audit `handleExportSrt` in `TimelineView.tsx` and `api.ts` for authenticated `Blob` download.
    - [x] Verify Playwright `download` event + valid `.srt` payload.

---

## Epic 4: 8-Stage + Golden Path `.mp4` Playwright E2E Audit
- [x] **US-4.1: Full Golden Path E2E Audit (`Auth → Vault → Media Bin → Storyboard → NLE Timeline → FFmpeg MP4 → ffprobe → QC → Snapshot`)** *(Done)*
  - **Story:** As a Producer, I want an automated headless Playwright E2E audit verifying the live stack end-to-end with real `.mp4` rendering and `ffprobe` validation so zero regressions ship.
  - **Acceptance Criteria (AC):**
    - Zero `pageerror`, zero `console.error`, zero unexpected `4xx`/`5xx` HTTP responses.
    - Real `.mp4` rendered via FFmpeg, retrieved from MinIO S3 (`HTTP 200`), and validated with `ffprobe` (`duration > 0`).
    - All temporary E2E test users, projects, and files cleaned up after audit.
  - **Tasks:**
    - [x] Run Playwright E2E + Golden Path `.mp4` + `ffprobe` verification script against `http://localhost:5173` and `http://localhost:4000`.
    - [x] Update `BACKLOG.md` statuses after `04-qa-playwright-auditor` passes.


---

## Epic 5: Complete 8-Stage Studio Polish & Zero-Dead-UI Verification
- [x] **US-5.1: Auth, Project Hub & Global Navigation** *(Done)*
  - **Story:** As a Director, I want registration, login, project creation/deletion, switching between projects, and global navigation tabs to work via standard desktop mouse clicks and persist across `page.reload()`.
  - **Acceptance Criteria (AC):**
    - Registering/logging in persists session across `page.reload()`.
    - Creating, switching, and deleting `e2e_audit_*` projects persists in PostgreSQL across `page.reload()`.
    - All 6 stage navigation tabs (`Vault & Casting`, `Media Bin`, `Script & Storyboard`, `NLE Timeline`, `QC & Mastering`, `FinOps, Team & Versions`) switch cleanly with zero console/network errors.
  - **Tasks:**
    - [x] Verify Auth, Project Hub CRUD, and stage navigation in Playwright with `page.reload()`.

- [x] **US-5.2: AI Provider Vault & Free-Tier Resilience** *(Done)*
  - **Story:** As a Director, I want adding/verifying/syncing/deleting credentials to work reliably, with Gemini `Verify` and `Probe` persisting `Verified` status in DB across reloads, and free Google Gemini (`gemini-2.5-flash`) working out-of-the-box without paid Runway/ElevenLabs keys.
  - **Acceptance Criteria (AC):**
    - Fix Gemini `Verify` timeout vs. `Probe` state mismatch so passing `Probe` or extended-timeout `Verify` persists `Verified` status in DB across `page.reload()`.
    - Adding, editing, syncing balance, and deleting credentials persist across `page.reload()`.
    - Free-tier `gemini-2.5-flash` is used by default without requiring paid keys.
  - **Tasks:**
    - [x] Inspect and fix `Verify` vs `Probe` persistence/timeout mismatch in `credentials.service.ts` and `CredentialsView.tsx`.
    - [x] Verify Credential Vault CRUD + Verify/Probe persistence in Playwright with `page.reload()`.

- [x] **US-5.3: Stage 1 — Vault & Casting** *(Done)*
  - **Story:** As a Director, I want creating, editing, and deleting Characters, Locations, and Look Bible / Props / Voice entries (including null-safe image/reference uploads) to persist across `page.reload()`.
  - **Acceptance Criteria (AC):**
    - Character, Location, and Prop/Look Bible CRUD persist in PostgreSQL across `page.reload()`.
    - Image/reference uploads work with null-safe handling and zero `4xx`/`5xx` errors.
  - **Tasks:**
    - [x] Audit `VaultCastingView.tsx` and `vaults` backend DTOs/services.
    - [x] Verify CRUD + `page.reload()` persistence in Playwright.

- [x] **US-5.4: Stage 2 — Media Bin** *(Done)*
  - **Story:** As an Editor, I want uploading local `.mp4`, `.png`, `.wav`/`.mp3` files, filtering by type, previewing media in modal/player, and deleting assets to work cleanly with zero dead UI.
  - **Acceptance Criteria (AC):**
    - Uploading `.mp4`, `.png`, `.wav` files persists in MinIO S3 & PostgreSQL across `page.reload()`.
    - Filter tabs (`ALL`, `VIDEO`, `IMAGE`, `AUDIO`), search, preview playback, and delete work cleanly with zero dead UI.
  - **Tasks:**
    - [x] Audit `MediaBinView.tsx` for preview/filter/delete causality.
    - [x] Verify upload, filter, preview, delete + `page.reload()` in Playwright.

- [x] **US-5.5: Stage 3 — Script & Storyboard** *(Done)*
  - **Story:** As a Director, I want screenplay input, AI Breakdown via `gemini-2.5-flash`, Scene/Shot CRUD, Prompt Compiler, Multi-Take panel, and assigning local Media Bin `.mp4`/`.wav` assets directly to shots to work seamlessly without paid API blockers.
  - **Acceptance Criteria (AC):**
    - Screenplay breakdown (`gemini-2.5-flash` or local fallback), Scene/Shot CRUD, Prompt Compiler, and local `.mp4`/`.wav` asset assignment to shots persist across `page.reload()`.
  - **Tasks:**
    - [x] Audit `StoryboardMatrixView.tsx` and `storyboard` DTOs/services.
    - [x] Verify Scene/Shot CRUD, Prompt Compiler, local asset assignment + `page.reload()` in Playwright.

- [x] **US-5.6: Stage 4 — NLE Timeline** *(Done)*
  - **Story:** As an Editor, I want real causality on all track controls (`M`, `S`, dB gain, add/delete/rename tracks), desktop mouse `+ Add` & window-attached drag-and-drop/edge-trim from Media Drawer, `Blade (B)`, `Lift (Del)`, `Ripple (Shift+Del)`, preview playback, `.SRT` auto-generate/import/authenticated `Blob` export, and `Auto-Assemble Cut` to work seamlessly.
  - **Acceptance Criteria (AC):**
    - All track controls (`M`, `S`, dB, add/rename/delete), `+ Add`, mouse drag/trim, `Blade`, `Lift`, `Ripple`, preview playback, `.SRT` import/authenticated `Blob` export, and `Auto-Assemble Cut` work with zero raw `/api/...` links and persist across `page.reload()`.
  - **Tasks:**
    - [x] Audit all NLE Timeline controls and verify in Playwright with `page.reload()`.

- [x] **US-5.7: Stage 5 — QC & Mastering** *(Done)*
  - **Story:** As a Finishing Editor, I want EBU R128 / QC checks, real `FFmpeg` master `.mp4` render, job progress/cancel tracking, and downloading a valid `.mp4` via authenticated `Blob` download (no raw `/api/...` links).
  - **Acceptance Criteria (AC):**
    - EBU R128 loudness scan, QC checks, FFmpeg `.mp4` render, and authenticated `Blob` `.mp4` download work cleanly (`ffprobe` confirms valid video/audio streams & duration).
  - **Tasks:**
    - [x] Audit `ExportMasteringView.tsx` download link (ensure authenticated `Blob` download if using raw link).
    - [x] Verify QC, render, and `Blob` `.mp4` download in Playwright.

- [x] **US-5.8: Stage 6 — FinOps, Team & Versions** *(Done)*
  - **Story:** As a Producer, I want FinOps cost/usage metrics, Team member listing/invites, and creating/restoring Project Versions/Snapshots to work with zero `4xx`/`5xx` responses and persist across reloads.
  - **Acceptance Criteria (AC):**
    - FinOps budget cap update, Team tab, and Snapshot creation/listing persist across `page.reload()` with zero `4xx`/`5xx` errors.
  - **Tasks:**
    - [x] Audit `FinOpsView.tsx` and `finops` backend endpoints.
    - [x] Verify FinOps budget update, Team tab, and Snapshot creation + `page.reload()` in Playwright.
