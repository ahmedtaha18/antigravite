# Stage 07: FinOps Ledger, Team RBAC & Milestone Snapshots (`07_STAGE_FINOPS_TEAM_AND_VERSIONS.md`)

## 1. Component Lock
- **Database:** `PostgreSQL 16` via Prisma models `CostLog`, `ProjectMember`, `ProjectVersion` (`snapshot Json`).
- **Backend Module:** `ProjectsModule` (`projects.controller.ts`, `projects.service.ts`), `UsageModule`.
- **Frontend Views:** `FinOpsView.tsx`, `SnapshotModal.tsx`.

## 2. Exact Contracts
- `GET /api/v1/usage/projects/:projectId` -> project spend & budget utilization.
- `GET/POST/PATCH/DELETE /api/v1/projects/:id/members` -> RBAC collaborator management.
- `GET/POST /api/v1/projects/:id/versions` -> captures deterministic `ProjectVersion.snapshot` (tracks, clips, scenes, shots, Bible, metadata).
- `POST /api/v1/projects/:id/versions/:versionId/restore` -> transactional `$transaction` restoring `timelineTracks`, `timelineClips`, and project metadata from `snapshot`.

## 3. UI Error-Visibility & Reload Persistence
- `FinOpsView.tsx` persists active sub-tab (`cinecraft_finops_tab`) and reloads versions automatically when `SnapshotModal` closes (`isSnapshotModalOpen`).
- Invited collaborators and created snapshots render visibly in DOM and persist across `page.reload()`.

## 4. Anti-Shortcut Blacklist
- **BANNED:** No-op `restoreVersion` that only updates `updatedAt` without reverting `timelineTracks` and `timelineClips`.

## 5. Isolated Physical Gate Test
- Invite collaborator -> assert visible after `page.reload()`.
- Create Snapshot `v1.0-e2e-approved` -> delete timeline clip -> click `Restore Snapshot` -> `await page.reload()` -> assert deleted timeline clip is restored in DOM.
