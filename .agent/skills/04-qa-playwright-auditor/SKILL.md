---
name: qa-playwright-auditor
description: Bans build-only reports and requires live headless Playwright + API + ffprobe verification against localhost:5173 and localhost:4000 with clean teardown.
---

# 04 — QA & Real-Browser Playwright Auditor

Typechecks and builds (`tsc --noEmit`, `npm run build`) are necessary **pre-checks**, never proof of runtime correctness. Build-only completion reports are strictly banned.

## Mandatory Verification Protocol
1. **Live Stack Readiness:**
   - Verify `GET http://localhost:4000/api/v1/health` returns `200` (`PostgreSQL`, `Redis`, `MinIO / S3` healthy) and `GET http://localhost:5173` returns `200`.
2. **Real Headless Browser Verification (Playwright):**
   - Attach `page.on('pageerror', ...)` and `page.on('console', ...)` listeners; abort on any uncaught runtime error or unexpected `4xx`/`5xx` HTTP response.
   - Drive real desktop mouse interactions (`click()`, `mouse.move()`, `mouse.down()`, `mouse.up()`).
   - Assert **Rule #7 (No Toast-Only Verification)**:
     - **(a)** Created/updated elements render visibly (`boundingBox().width > 0 && height > 0`).
     - **(b)** Downstream previews/counters update immediately.
     - **(c)** State survives `await page.reload()`.
3. **Media & FFprobe Integrity:**
   - Verify rendered `.mp4` / `.wav` / `.png` outputs via `HTTP 200` retrieval from MinIO S3 and real `ffprobe` inspection (`durationSec > 0`, valid streams).
4. **Clean Teardown:**
   - Delete all temporary E2E test users, projects, credentials, and watch-folder test files after verification.

## Helper
- See [scripts/audit-helper.md](./scripts/audit-helper.md) for the standard Playwright + API verification harness pattern.
