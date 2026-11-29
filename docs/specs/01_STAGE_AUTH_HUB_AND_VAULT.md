# Stage 01: Auth, Project Hub & AI Provider Vault (`01_STAGE_AUTH_HUB_AND_VAULT.md`)

## 1. Component Lock
- **Auth & RBAC:** `Argon2id` hashing (`auth.service.ts`), JWT 15m/7d rotation (`RedisService`), `JwtAuthGuard` + `RolesGuard`.
- **Database:** `PostgreSQL 16` via Prisma models `User`, `Project`, `ProjectMember`, `UserCredential`.
- **Encryption:** Node `crypto` `aes-256-gcm` (`CryptoService`).
- **Live AI Verification & Universal Discovery:** `discoverProviderModels` (`GET /v1beta/models?key=...` for Gemini ranking concrete versioned Flash models ahead of `-latest`, `GET /models` for OpenAI/Anthropic/OpenRouter/`CUSTOM_COMPATIBLE`) + `executeWithModelFallback` (`500ms -> 1500ms` exponential backoff on `503`/`429`/`404`) + winning-model caching (`lastVerifiedModel`).
- **Custom Provider Support:** `UserCredential` stores optional `endpointUrl` (Base URL) and `defaultModel` (Model ID) for `CUSTOM_COMPATIBLE` or built-in overrides.

## 2. Exact Contracts
- `POST /api/v1/auth/register` & `POST /api/v1/auth/login` -> `{ user, tokens: { accessToken, refreshToken } }`
- `POST /api/v1/projects` -> creates `Project`, `ProjectMember(DIRECTOR)`, and 4 canonical `TimelineTrack` rows (`VIDEO_V1`, `AUDIO_A1`, `AUDIO_A2`, `AUDIO_A3`).
- `POST /api/v1/credentials` -> stores AES-256-GCM encrypted key + `maskedKeyHint`.
- `POST /api/v1/credentials/:id/verify` -> executes live provider probe; sets `lastVerifiedAt` + `isActive: true` on success, `lastVerifiedAt: null` + `isActive: false` on failure.
- `POST /api/v1/credentials/:id/sync-balance` -> updates `liveRemainingBalanceUsd` & `lastBalanceSyncAt`.

## 3. UI Error-Visibility & Reload Persistence
- `MissingCredentialModal.tsx`: Calls `createCredential` then `verifyCredential` before closing; deletes unverified invalid keys on failure and renders full untruncated `[data-testid="missing-credential-error"]`.
- `CredentialsView.tsx`: Displays persistent `Verified ✓` (`[data-testid="credential-verified-badge"]`) or `Unverified / Failed` badge surviving `page.reload()`, plus full `[data-testid="credential-feedback-panel"]`.
- `StudioContext.tsx` & `App.tsx`: Persist `cinecraft_active_project_id`, `cinecraft_active_stage`, `cinecraft_current_view` in `localStorage`.

## 4. Anti-Shortcut Blacklist
- **BANNED:** Length-only key verification (`apiKey.length >= 8`).
- **BANNED:** Hardcoded deprecated Gemini model IDs (`gemini-2.5-flash` without `/v1beta/models` discovery).
- **BANNED:** Returning plaintext API keys in any response or toasting `"saved and verified"` without calling `/verify`.

## 5. Isolated Physical Gate Test
1. Submit invalid Gemini key in `CredentialsView` & `MissingCredentialModal` -> verify full `HTTP 400` error renders and persists as `Unverified / Failed` after `page.reload()`.
2. Submit valid Gemini key -> verify `Verified ✓` badge renders with discovered Flash model & latency, surviving `page.reload()`.
