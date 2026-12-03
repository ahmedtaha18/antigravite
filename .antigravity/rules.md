# CineCraft Studio — Permanent Architectural Constitution & Zero-Regression Guardrails

Every task and code modification in `cinecraft-studio/` MUST obey these non-negotiable engineering laws:

## 1. Golden Path Lock (Zero-Regression Mandate)
- **Never mutate or break existing working behavior** when adding new features.
- Implement every new capability as an **additive, isolated layer** with automatic fallback to the proven working path if the new layer encounters upstream errors, empty responses, or rate limits.
- **Read-First Audit:** Before modifying any existing service or component (`apps/api/src/modules/storyboard/storyboard.service.ts`, `apps/api/src/modules/ai-engine/ai-registry.service.ts`, `apps/api/src/modules/watch-ingest/watch-ingest.service.ts`, `apps/api/src/modules/credentials/credentials.service.ts`, `apps/web/src/components/vault/VaultCastingView.tsx`, etc.), read the full relevant block first and map all callers/consumers so no existing inputs, DTOs, routes, or UI states regress.
- **Strict DTO & Routing Hygiene:** Declare explicit `class-validator` decorators on all DTO properties (`ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`), and place static controller routes before parameterized `:id` routes.
- **Non-Destructive Persistence:** Never modify `apps/api/prisma/schema.prisma` destructively or run destructive migrations. Keep all new API response fields optional for backward compatibility.

## 2. Real-World Failure Simulation & Defensive I/O
- Never assume external free-tier APIs or local file watchers succeed on the first try:
  - Always validate binary magic bytes & non-empty file size (`> 5 KB` for generated portraits/frames where applicable, and non-empty verified magic bytes on watch-ingest) before persisting images to MinIO S3 or updating Prisma URLs.
  - Always ignore incomplete browser download artifacts (`*.crdownload`, `*.part`, `*.tmp`, `*.download`, `*.opdownload`) and wait for file stability before ingesting.
  - Always apply staggered delays (`>= 1500ms` between multi-take requests) and multi-tier fallback chains on image/LLM/TTS generation so upstream IP rate limits never produce blank cards.

## 3. Mandatory Regression Contract & Verification Gate
- Every new feature MUST include a **Jest regression test** in `apps/api/src/modules/pipeline/autonomous-pipeline.spec.ts` proving BOTH the new feature AND that existing features still pass under simulated failure conditions.
- No task may be marked complete until ALL of the following exit with code `0` and zero console/page errors:
  1. `apps/api`: `npx tsc --noEmit`, `npm run build`, and `npx jest` (all suites passing)
  2. `apps/web`: `npx tsc --noEmit` and `npm run build`
  3. Live server health check (`http://localhost:4000/api/v1/health` & `http://localhost:5173`) + cleanup of any temporary `.mjs` test scripts and temporary test DB records.
