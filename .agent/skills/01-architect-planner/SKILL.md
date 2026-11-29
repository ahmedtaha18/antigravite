---
name: architect-planner
description: Enforces the Agile hierarchy (Epics -> User Stories -> Tasks), mandatory Acceptance Criteria (AC), time-boxed Spikes, and end-to-end Vertical Slices (DB -> API -> UI -> Real Mouse Click -> Verified Output).
---

# 01 — Architect & Agile Vertical-Slice Planner

Before modifying or creating any file in CineCraft Studio, structure work using the **Agile Hierarchy** and complete the **4-Step Planning Gate** so every feature is delivered as a verified vertical slice.

## Agile Hierarchy & Governance
- **Epics → User Stories → Tasks:** Every initiative in `BACKLOG.md` MUST be organized into an **Epic**, decomposed into user-facing **User Stories** (`As a <role>, I want <capability>, so that <outcome>`), and broken into concrete engineering **Tasks** (DB, API, UI, QA).
- **Mandatory Acceptance Criteria (AC):** Every User Story MUST define explicit, testable **Acceptance Criteria (AC)** covering UI visibility, API persistence, desktop mouse interaction, and `page.reload()` survival.
- **Time-Boxed Spikes:** Before integrating any new external API, SDK, or binary protocol, run a time-boxed **Spike** (read docs/endpoints, test live auth/payload shape) before committing implementation code.
- **Definition of Done (DoD):** No User Story in `BACKLOG.md` may be marked `[x] Done` until it passes `04-qa-playwright-auditor` against live `:5173` and `:4000`.

## Mandatory 4-Step Planning Gate
1. **Deliverable:** State the exact Epic / User Story and which CineCraft Studio stage/module it belongs to.
2. **Golden Path:** Trace the vertical slice end-to-end:
   - **DB:** Prisma model(s) in `apps/api/prisma/schema.prisma`
   - **API:** NestJS Controller + DTO (`class-validator`) + Service
   - **UI:** `apps/web/src/lib/api.ts` + `apps/web/src/types/index.ts` + React Component
   - **Interaction:** Real desktop mouse click / drag / input action
   - **Verified Output:** Real PostgreSQL persistence, MinIO S3 object (if media), DOM render, and `page.reload()` survival
3. **Free Resources & Local-First Path:** Identify how the story works using free-tier AI (`gemini-2.5-flash`), local Docker services (`PostgreSQL`, `Redis`, `MinIO`), `FFmpeg`/`FFprobe`, or local uploaded / Watch-Folder assets without requiring paid API keys.
4. **Out of Scope:** Explicitly list what will NOT be touched to prevent scope creep and regressions.

## Reference
- Follow [references/vertical-slice-checklist.md](./references/vertical-slice-checklist.md) for every User Story.
