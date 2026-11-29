# CineCraft Studio — Engineering & Verification Rules

> **Modular Agent Skills Pack:** Every AI model (Gemini, Claude, Copilot) working in this repository MUST read and follow the modular skills in [`.agent/skills/`](./.agent/skills/) before planning, coding, or reporting completion.

## Core Governance Pillars
1. **Vertical Slices Only ([`01-architect-planner`](./.agent/skills/01-architect-planner/SKILL.md)):** Plan in 4 steps (Deliverable, Golden Path, Free Resources, Out of Scope) before writing code. Deliver complete vertical slices (**DB → API → UI → Real Mouse Click → Verified Output**).
2. **Zero Dead UI & Desktop Mouse/Trackpad First ([`02-frontend-desktop-ux`](./.agent/skills/02-frontend-desktop-ux/SKILL.md)):** Every visible button, toggle (`M`, `S`, `0dB`), slider, and link must trigger real backend/media causality. All interactions must work with standard desktop mouse and trackpad events (`onMouseDown`/`onMouseMove`/`onMouseUp` or unified pointer events without touch-only assumptions).
3. **Authenticated Blob Downloads ([`02-frontend-desktop-ux`](./.agent/skills/02-frontend-desktop-ux/SKILL.md)):** Never use raw `<a href="/api/...">` or `window.open('/api/...')` for protected endpoints. Fetch with `Authorization: Bearer <token>`, convert to `Blob`, and trigger `URL.createObjectURL(blob)`.
4. **Free-Tier (`gemini-2.5-flash`) + Local-First Resilience ([`03-backend-local-first`](./.agent/skills/03-backend-local-first/SKILL.md)):** Maintain 100% route & DTO parity (`ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`), default text LLM discovery to free-tier `gemini-2.5-flash`, and support seamless local uploaded assets (`.mp4`, `.wav`, `.mp3`, `.png`) + Watch-Folder auto-ingest when paid APIs are unconfigured.
5. **Real-Browser Playwright Proof of Execution ([`04-qa-playwright-auditor`](./.agent/skills/04-qa-playwright-auditor/SKILL.md)):** Build-only reports are banned. Verify against live `http://localhost:5173` and `http://localhost:4000` with zero console/4xx/5xx errors, real mouse interactions, `ffprobe` media validation, and clean teardown.
6. **Agile Backlog & Definition of Done ([`BACKLOG.md`](./BACKLOG.md)):** All sprint work is tracked in `BACKLOG.md` (`Epics → User Stories → Tasks` with explicit `Acceptance Criteria`). **No User Story in `BACKLOG.md` may be marked `[x] Done` until it passes our Definition of Done (DoD) via `04-qa-playwright-auditor`.**

---

## Mandatory Architectural & Verification Rules

1. **Strict Multi-Process Architecture:** API Core (`apps/api/src/main.ts`), Standalone BullMQ Worker (`apps/api/src/worker.ts`), and Web Studio (`apps/web`) must run as separate processes backed by PostgreSQL, Redis, and MinIO.
2. **No Silent Shortcuts or Mocked Fallbacks:** Never substitute real FFmpeg, BullMQ, Prisma, or AI adapter execution with in-memory or stubbed workarounds.
3. **Strict TypeScript & DTO Parity:** Zero `as any` or `@ts-ignore` in production code; frontend `apps/web/src/lib/api.ts` and `apps/web/src/types/index.ts` must match NestJS controller routes and DTO schemas 100%.
4. **Fail-Fast Secrets & Vault Encryption:** All AI provider keys are encrypted at rest with AES-256-GCM; missing keys fail fast with structured `MISSING_PROVIDER_CREDENTIAL` errors.
5. **Pre-Flight QC Gate:** Export mastering is gated by `TimelineQcService.runPreExportQc` (`canExport: true`).
6. **Clean Teardown & Workspace Hygiene:** Automated audits must clean up all temporary test users, projects, and cascading DB records upon completion.
7. **Rule #7 — No Toast-Only Verification (Mandatory DOM-Render & Reload-Persistence Rule):**
   For every **Create**, **Update**, **Assign**, or **Delete** action across the application, automated and manual verification MUST assert all three of the following:
   - **(a) Visible DOM Rendering:** The actual created/updated/assigned item renders visibly inside its target DOM container (`boundingBox().width > 0` and `height > 0`) — never rely solely on toast notifications or HTTP `200`/`201` responses.
   - **(b) Downstream State Sync:** Downstream previews, counters, badges, and canvas elements (such as the NLE Preview Player, shot asset bindings, and job status lists) update immediately without requiring manual tab switching.
   - **(c) Reload Persistence:** The item and its updated state persist visibly in the DOM after `await page.reload()`.
