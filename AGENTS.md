# AGENTS.md — CineCraft Studio Engineering Constitution

All AI coding agents operating inside `cinecraft-studio/` must enforce these rules on every prompt:

## 1. Golden Path Lock (Zero-Regression Mandate)
- Never mutate or break existing working behavior (`VOX-ABSOLUTE-ZENITH`, `AETHER-CHARACTER-FOUNDRY V7`, `AETHER-SELF-HEALING-ENGINE V5`, `AETHER-AUDITION-RELIABILITY-ENGINE V2`, `AETHER-BRIDGE-AUTO-ATTACH-V2`, 4-tier image waterfall, 15-min circuit breaker, 90s LLM timeout).
- Implement new capabilities as additive, isolated layers with automatic fallback to the proven working path on upstream errors, empty responses, or rate limits.
- Always read the full relevant block of `storyboard.service.ts`, `ai-registry.service.ts`, `watch-ingest.service.ts`, `credentials.service.ts`, and `VaultCastingView.tsx` before editing, and map all callers/consumers.

## 2. Real-World Failure Simulation & Defensive I/O
- Validate binary magic bytes & non-empty file size (`> 5 KB` on generated media where applicable; non-empty verified magic bytes on watch-ingest) before persisting to MinIO S3 or updating Prisma URLs.
- Ignore incomplete browser download artifacts (`*.crdownload`, `*.part`, `*.tmp`) and wait for file stability before ingesting.
- Apply staggered delays and multi-tier fallback chains on multi-request image generation so upstream rate limits never produce blank cards.

## 3. Mandatory Regression Contract & Verification Gate
- Add a Jest regression test in `apps/api/src/modules/pipeline/autonomous-pipeline.spec.ts` for every new feature, proving both the new behavior and non-regression under simulated failure conditions.
- Do not mark any task complete until all checks exit `0` with zero console/page errors:
  1. `apps/api`: `npx tsc --noEmit`, `npm run build`, and `npx jest`
  2. `apps/web`: `npx tsc --noEmit` and `npm run build`
  3. Live server health check (`:4000` & `:5173`) + cleanup of temporary `.mjs` test scripts.
