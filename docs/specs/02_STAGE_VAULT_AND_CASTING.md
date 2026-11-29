# Stage 02: Production Bible Vault & Casting (`02_STAGE_VAULT_AND_CASTING.md`)

## 1. Component Lock
- **Database:** `PostgreSQL 16` via Prisma models `Character`, `Location`, `Prop`, `VoiceProfile`, linked to `Project` via implicit relational tables (`_CharacterToProject`, `_LocationToProject`, `_PropToProject`).
- **Backend Module:** `VaultsModule` (`vaults.controller.ts`, `vaults.service.ts`).
- **Frontend View:** `VaultCastingView.tsx`.

## 2. Exact Contracts
- `GET/POST /api/v1/vaults/characters`, `POST /api/v1/vaults/characters/:id/link/:projectId`
- `GET/POST /api/v1/vaults/locations`, `POST /api/v1/vaults/locations/:id/link/:projectId`
- `GET/POST /api/v1/vaults/props`
- `GET/POST /api/v1/vaults/voices`

## 3. UI Error-Visibility & Reload Persistence
- Sub-tab selection (`characters` | `locations` | `props` | `voices`) persists in `localStorage` (`cinecraft_vault_tab`).
- Created Character, Location, Prop, and Voice cards render visibly in their grids (`boundingBox().width > 0`) and persist after `page.reload()`.

## 4. Anti-Shortcut Blacklist
- **BANNED:** Storing vault entities in React-only state or localStorage mocks.
- **BANNED:** Silent form submission failures without visible error feedback.

## 5. Isolated Physical Gate Test
- Create Character, Location, Prop, and Voice Profile via UI -> assert DOM card `boundingBox().width > 0` -> `await page.reload()` -> assert all entities remain visibly rendered in their respective tabs.
