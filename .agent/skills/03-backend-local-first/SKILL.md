---
name: backend-local-first
description: Enforces 100% NestJS route & DTO parity, free-tier default models (gemini-2.5-flash), and seamless local-first media fallback when paid APIs are unconfigured.
---

# 03 — Backend & Local-First Resilience

All backend work in `apps/api/src/` must maintain strict API contract parity, free-tier compatibility, and uninterrupted local-first media workflows.

## 1. 100% Route & DTO Parity
- `apps/api/src/main.ts` enforces `ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true })`.
- Every property sent by `apps/web/src/lib/api.ts` MUST be explicitly declared with `class-validator` decorators in the corresponding NestJS DTO (`@IsString()`, `@IsOptional()`, `@IsArray()`, etc.), or requests will fail with `400 Bad Request`.
- Frontend types in `apps/web/src/types/index.ts` must match controller responses exactly.

## 2. Free-Tier Default Models (`gemini-2.5-flash`)
- For `GEMINI` text discovery and script/Bible generation (`discoverGeminiModels` / `executeTextGeneration`), prioritize concrete free-tier-eligible Flash models (`gemini-2.5-flash`) ahead of unstable aliases or paid-only tiers.
- Never hardcode deprecated model IDs; use live `/v1beta/models` capability discovery and per-capability health cooldowns (`TEXT`, `IMAGE`, `AUDIO`, `VIDEO`) so `IMAGE` 429 exhaustion never disables `TEXT`.

## 3. Local-First Resilience (Zero Paid-API Lock-In)
- All production stages (`Vault & Casting`, `Media Bin`, `Storyboard`, `NLE Timeline`, `QC & Mastering`, `FFmpeg Export`) MUST work seamlessly with local uploaded assets (`.mp4`, `.wav`, `.mp3`, `.png`, `.jpg`, `.webp`) stored in **MinIO S3** and **Watch-Folder** auto-ingest (`/api/v1/ingest/*`) even when paid image/video generation APIs are unconfigured or rate-limited.
- Never fall back to fake/placeholder SVG images or canned scripts when a live AI endpoint is called without valid keys — fail fast with clear `400`/`502` diagnostics and guide the user to local upload or `External Studio Bridge`.
