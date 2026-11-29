# Agile Vertical-Slice Completion Checklist (DoD)

Every User Story in `BACKLOG.md` MUST satisfy every box below before being marked `[x] Done`:

- [ ] **0. Agile Story & Acceptance Criteria**
  - User Story mapped to an **Epic** in `BACKLOG.md` with explicit **Acceptance Criteria (AC)** and **Tasks**.
  - Any external integration preceded by a time-boxed **Spike** verifying live endpoint/payload behavior.
- [ ] **1. Schema & Migrations (`DB`)**
  - Inspected `apps/api/prisma/schema.prisma` for exact field names and relations.
  - Applied non-destructive schema sync (`npx prisma migrate dev` or `npx prisma db push` + `npx prisma generate`) if models changed.
- [ ] **2. Backend Contract (`API`)**
  - DTO properties explicitly decorated with `class-validator` rules compatible with `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`.
  - Real persistence in PostgreSQL and real binary storage in MinIO S3 (zero mocks/stubs).
- [ ] **3. Frontend Integration (`UI`)**
  - Strictly typed request/response methods in `apps/web/src/lib/api.ts` and interfaces in `apps/web/src/types/index.ts`.
  - Real DOM rendering with error banners (`whitespace-pre-wrap break-words`) and zero dead buttons.
- [ ] **4. Real Mouse Click & Trackpad UX**
  - Tested with standard desktop mouse events (`click`, `mousedown`/`mousemove`/`mouseup`).
  - Downstream views/previews sync immediately without manual tab switching.
- [ ] **5. QA Auditor Sign-Off (`04-qa-playwright-auditor`)**
  - `npx tsc --noEmit` and `npm run build` pass (`exit 0`) in both `apps/api` and `apps/web`.
  - Verified against live `:4000` and `:5173` servers in headless Playwright with zero console/4xx/5xx errors and persists across `page.reload()`.
