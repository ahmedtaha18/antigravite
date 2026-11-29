---
name: frontend-desktop-ux
description: Enforces Zero Dead UI, standard desktop mouse & trackpad compatibility, and authenticated Blob downloads across apps/web.
---

# 02 — Frontend & Desktop UX Standards

All UI work in `apps/web/src/` must prioritize desktop workstation reliability, real interactive causality, and authenticated asset handling.

## 1. Zero Dead UI (Mandatory Causality)
- Every rendered button, toggle, badge-action, and slider (including NLE controls like `M` Mute, `S` Solo, `0dB` gain, `Blade`, `Lift`, `Ripple`, `Bridge`, `Probe`, `Edit`, `Snapshot`) MUST trigger real state + API persistence + observable audio/visual/DOM feedback.
- Never render placeholder controls with `onClick={() => {}}` or toast-only handlers that do not persist or mutate real state.
- Never render broken `<img>` elements: guard with non-empty URL checks and `onError` fallback states.

## 2. Desktop Mouse & Trackpad First
- Interactive timeline scrubbing, clip dragging, trim handles, and modal controls MUST work reliably with standard laptop mice and trackpads (`mousedown`/`mousemove`/`mouseup` or unified Pointer Events without requiring touch-only `TouchEvent` APIs or `setPointerCapture` quirks that swallow mouseup outside the target).
- Attach drag move/end listeners to `window` during active drag operations and always clean them up on `mouseup`/`pointerup`/`blur`.

## 3. Authenticated Blob Downloads (No Raw `/api/...` Links)
- Protected API download routes MUST NEVER be triggered via raw `<a href="/api/v1/...">` or `window.open('/api/v1/...')` (which omit the `Authorization: Bearer <token>` header and fail with `HTTP 401`).
- Always download protected resources via authenticated `fetch` (passing `Authorization: Bearer <token>`), read `await res.blob()`, create an object URL (`URL.createObjectURL(blob)`), trigger a programmatic `<a download>` click, and call `URL.revokeObjectURL(url)`.
- Public/presigned MinIO S3 URLs (`http://localhost:9000/...`) may be linked directly once verified reachable.

## 4. Reference
- Review [references/forbidden-patterns.md](./references/forbidden-patterns.md) before writing any React component.
