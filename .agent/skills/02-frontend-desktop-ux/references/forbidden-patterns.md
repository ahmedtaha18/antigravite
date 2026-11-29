# Forbidden Frontend Patterns

Reject and refactor any occurrence of the following anti-patterns:

1. **Cosmetic / Dead Controls**
   - Buttons like `M` (Mute), `S` (Solo), `0dB`, `Verify`, or `Export` that only toggle local React state without calling the API or affecting `<video>`/`<audio>` playback.
2. **Touch-Only or Brittle Pointer Handlers**
   - Using `onTouchStart` / `onTouchMove` without mouse/pointer equivalents.
   - Registering drag `mousemove` / `mouseup` only on a small child element instead of `window`, causing stuck drags when the cursor leaves the element.
3. **Unauthenticated Raw API Links**
   - `<a href="/api/v1/projects/.../exports/.../download">` or `window.open('/api/v1/...')` — fails with `401 Unauthorized` because JWT Bearer headers are not sent by browser navigation.
   - **Required fix:** Authenticated `fetch` → `res.blob()` → `URL.createObjectURL(blob)` → `<a download>`.
4. **Unwrapped Long Error Banners**
   - Error alerts without `whitespace-pre-wrap break-words max-h-48 overflow-y-auto` (causes horizontal modal overflow on JSON 429/502 payloads).
5. **Broken `<img>` Tags on Nullable URLs**
   - Rendering `<img src={url} />` without verifying `Boolean(url?.trim())` and attaching an `onError` fallback.
