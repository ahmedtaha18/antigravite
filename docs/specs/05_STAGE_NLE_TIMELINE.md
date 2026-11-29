# Stage 05: Multi-Track NLE Timeline & Subtitles (`05_STAGE_NLE_TIMELINE.md`)

## 1. Component Lock
- **Database:** `PostgreSQL 16` via Prisma models `TimelineTrack`, `TimelineClip`, `TimelineMarker`, `TimelineSubtitle`.
- **Backend Module:** `TimelineModule` (`timeline.controller.ts`, `timeline.service.ts`, `subtitles.service.ts`).
- **Frontend View:** `TimelineView.tsx`, `SlideOutMediaDrawer.tsx`, `StudioContext.tsx` (`timelineRevision`).

## 2. Exact Contracts
- `GET /api/v1/projects/:projectId/timeline` -> normalized by `api.getTimeline` into `{ tracks, clips, markers, subtitles, durationSec }` with `mediaAsset.publicUrl` & `mediaAsset.assetType` preserved.
- `POST /api/v1/projects/:projectId/timeline/tracks/:trackId/clips`, `PATCH /api/v1/projects/:projectId/timeline/clips/:clipId`, `POST .../split`, `DELETE .../clips/:clipId?ripple=true|false`.
- `POST/PATCH/DELETE /api/v1/projects/:projectId/timeline/tracks` (canonical names: `VIDEO V1`, `AUDIO A1`, `AUDIO A2`, `AUDIO A3`; custom video track: `V2 VFX Titles`).
- `POST /api/v1/projects/:projectId/timeline/subtitles/auto-generate`, `POST .../import-srt`, `GET .../export-srt`.

## 3. UI & Preview Rules
- Video tracks render `Eye`/`EyeOff` visibility toggle + `100% • NORMAL` (no `dB` gain controls). Audio tracks render `M`, `S`, and `+1dB`/`-1dB` gain controls.
- Preview Player uses `<video key={activeVideoClip.id} preload="auto" playsInline>` with `currentTime` synchronized to `(playheadTimeSec - clip.startTimelineSec) + trimInSec`.
- `handleAutoGenerateSubtitles` reports exact integer cue count (never `undefined`).

## 4. Anti-Shortcut Blacklist
- **BANNED:** Dropping `publicUrl` from `TimelineService.getTimeline()`.
- **BANNED:** Toast-only `+ Add` without calling `notifyTimelineChanged()` / `loadTimeline()`.
- **BANNED:** Overwriting `timelineState` with `{ assembledClipsCount }` on `Auto-Assemble Cut`.

## 5. Isolated Physical Gate Test
- `+ Add` `.mp4` & `.wav` -> assert `[data-testid^="timeline-clip-"]` renders in lane & `<video>` active in Preview Player -> test `Zoom In/Out/Fit`, `Play/Pause`, `Blade (B)`, Edge Trim, `Lift (Del)`, Track CRUD, `Eye`/`EyeOff`, `M`/`S`/`dB`, and `Export .SRT` -> verify all persist across `page.reload()`.
