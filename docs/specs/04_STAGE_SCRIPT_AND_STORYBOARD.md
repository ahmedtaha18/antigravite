# Stage 04: Script & Storyboard Matrix (`04_STAGE_SCRIPT_AND_STORYBOARD.md`)

## 1. Component Lock
- **Database:** `PostgreSQL 16` via Prisma models `Scene`, `Shot`, `ShotTake`, `ShotSegment`, `Job`.
- **Queue & AI:** `Redis 7` + `BullMQ` (`worker.ts`, `JobsProcessor`), `AiRegistryService` with dynamic Gemini model discovery (`discoverGeminiFlashModels`).
- **Frontend View:** `StoryboardMatrixView.tsx`.

## 2. Exact Contracts
- `POST /api/v1/projects/:projectId/scripts/breakdown` (alias `storyboard/breakdown`) -> `ScriptBreakdownDto` -> creates `Scene` & `Shot` rows.
- `GET /api/v1/projects/:projectId/scenes`, `GET /api/v1/shots/:shotId/compile-prompt`.
- `GET/POST /api/v1/shots/:shotId/takes`, `PATCH /api/v1/shots/:shotId/takes/:takeId/activate`.
- `POST /api/v1/shots/:shotId/angles`, `POST /api/v1/shots/:shotId/takes/:takeId/extend`, `POST /api/v1/shots/:shotId/takes/:takeId/segments/:segmentIndex/retry`.

## 3. UI Error-Visibility & Reload Persistence
- Missing provider credentials trigger `400 MISSING_PROVIDER_CREDENTIAL` -> opens `MissingCredentialModal`.
- `Bind Asset to Shot` (`POST /shots/:shotId/takes`) binds uploaded Media Bin assets as `HERO CUT` (`USER_UPLOAD`), persisting across `page.reload()`.

## 4. Anti-Shortcut Blacklist
- **BANNED:** Returning hardcoded mock screenplay breakdowns when a live AI key is present.
- **BANNED:** Hardcoded deprecated Gemini model IDs without `/v1beta/models` discovery.

## 5. Isolated Physical Gate Test
- Execute AI Screenplay Breakdown -> assert Scene & Shot cards render (`boundingBox().width > 0`) -> bind uploaded `.mp4` via `Bind Asset to Shot` -> assert `HERO CUT` badge renders -> `await page.reload()` -> assert bound take persists.
