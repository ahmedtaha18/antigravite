# CineCraft Studio — Complete Micro-Control Inventory (`MICRO_FUNCTION_INVENTORY.md`)

Every interactive UI element across `apps/web/src/` with its expected physical DOM mutation, error-visibility guarantee, and `page.reload()` persistence assertion.

---

## 1. Auth & Project Hub (`AuthPage.tsx`, `ProjectsDashboard.tsx`)
| Control | Action | Before -> After DOM / Physics | Error Visibility | Reload Persistence |
| :--- | :--- | :--- | :--- | :--- |
| `Create Studio Account` / `Sign In` toggle | Switch auth mode | Form inputs switch between Register (`Full Name` visible) & Login | Inline error banner | N/A |
| `Register Director Account` / `Sign In` submit | Authenticate | Navigates to `Film Projects & Workstations` dashboard | Full backend/validation error inline | JWT persisted in `localStorage` |
| `New Film Project` button & modal | Create project | Opens modal -> `Create & Launch Studio` enters Studio Header with title | Validation / server error banner | `cinecraft_active_project_id` restores workspace |
| Project card click / Delete | Open / Remove project | Opens Studio or removes card from grid | Inline/toast error | Deleted project absent after `page.reload()` |

## 2. AI Provider Vault & Modals (`CredentialsView.tsx`, `MissingCredentialModal.tsx`)
| Control | Action | Before -> After DOM / Physics | Error Visibility | Reload Persistence |
| :--- | :--- | :--- | :--- | :--- |
| `Add Provider Key` modal -> `Encrypt & Save` | Store key | Key row appears in `Active Provider Credentials` list | `[data-testid="credential-form-error"]` full text | Key row persists after `page.reload()` |
| `Verify` button | Live provider probe (`gemini-2.5-flash` / OpenAI / Anthropic) | Spinner -> `Verified ✓` badge (`[data-testid="credential-verified-badge"]`) OR `Unverified / Failed` badge | `[data-testid="credential-feedback-panel"]` untruncated HTTP/provider error | `lastVerifiedAt` badge persists after `page.reload()` |
| `Sync Balance` button | Sync remaining budget | Spinner -> updates `Bal: $X.XX` + feedback panel | `[data-testid="credential-feedback-panel"]` error | Synced balance persists after `page.reload()` |
| `Delete` (Trash icon) | Remove key | Confirmation -> key row removed from DOM | Toast/inline error | Key remains absent after `page.reload()` |
| `MissingCredentialModal` -> `Save & Activate Key` | Save + live verify | Spinner -> closes ONLY if live probe passes; deletes invalid key on fail | `[data-testid="missing-credential-error"]` full live API error | Verified key persists in Vault |

## 3. Studio Header & Global Drawers (`StudioHeader.tsx`, `SlideOutMediaDrawer.tsx`, `SnapshotModal.tsx`)
| Control | Action | Before -> After DOM / Physics | Error Visibility | Reload Persistence |
| :--- | :--- | :--- | :--- | :--- |
| Stage tabs (`Vault & Casting`, `Media Bin`, `Script & Storyboard`, `NLE Timeline`, `QC & Mastering`, `FinOps, Team & Versions`) | Switch stage | Active stage component mounts (`boundingBox().width > 0`) | N/A | `cinecraft_active_stage` restores active stage |
| Media Bin drawer button -> `+ Add` / Drag | Add clip to timeline | Drawer opens; `+ Add` places clip in `VIDEO_V1`/`AUDIO_A1` & updates `timelineRevision` | Toast error | Placed clip persists after `page.reload()` |
| `Snapshot` button -> `Freeze Snapshot` | Create immutable version | Modal closes; version tag renders in `Milestone Snapshot History` | Toast error | Snapshot persists after `page.reload()` |

## 4. Stage 1 — Vault & Casting (`VaultCastingView.tsx`)
| Control | Action | Before -> After DOM / Physics | Error Visibility | Reload Persistence |
| :--- | :--- | :--- | :--- | :--- |
| Sub-tabs (`Characters`, `Locations`, `Props`, `Voices`) | Switch vault tab | Grid updates to selected entity type | N/A | `cinecraft_vault_tab` restores sub-tab |
| `New Character` / `New Location` / `New Prop` / `New Voice` | Create entity | Card renders visibly in grid (`width > 0`) | Inline/toast error | Card persists after `page.reload()` |
| Delete entity button | Delete entity | Card removed from grid | Toast error | Remains deleted after `page.reload()` |

## 5. Stage 2 — Media Bin (`MediaBinView.tsx`)
| Control | Action | Before -> After DOM / Physics | Error Visibility | Reload Persistence |
| :--- | :--- | :--- | :--- | :--- |
| File upload `<input type="file">` | Upload `.mp4`/`.wav`/`.png` to MinIO | Asset card renders with filename, duration, thumbnail (`<video>`/`<img>`) | `[data-testid="media-bin-error"]` rejects unsupported MIME types | Uploaded cards persist after `page.reload()` |
| Filter tabs (`ALL`, `VIDEO`, `IMAGE`, `AUDIO`) & Search | Filter media grid | Visible card count matches filter predicate | N/A | Grid reloads cleanly |
| `Ingest External URL` form | Ingest URL | Asset card added to grid | `[data-testid="media-bin-error"]` / toast | Persists after `page.reload()` |
| Delete asset button | Delete media | Card removed; timeline handles missing asset gracefully | Toast error | Remains deleted after `page.reload()` |

## 6. Stage 3 — Script & Storyboard (`StoryboardMatrixView.tsx`)
| Control | Action | Before -> After DOM / Physics | Error Visibility | Reload Persistence |
| :--- | :--- | :--- | :--- | :--- |
| `Breakdown` -> `Execute Scene Breakdown` | AI Screenplay Breakdown | Scene & Shot cards render in matrix (`width > 0`) | Toast/inline error | Scenes & shots persist after `page.reload()` |
| Shot card click | Select shot | Prompt compiler, spatial blocking & takes deck load | N/A | Scene/shot list persists |
| `[data-testid="bind-media-select"]` + `Bind Asset to Shot` | Bind uploaded asset | `HERO CUT` take card renders visibly in Multi-Take deck | Toast error | Bound take persists after `page.reload()` |
| `Render Video Take` / `Keyframe` / `Dialogue TTS` / `Foley` / `3-Angle Coverage` | Dispatch AI job | Tracked job appears in Activity Dock; missing key opens `MissingCredentialModal` | `MissingCredentialModal` or toast error | Completed take persists |

## 7. Stage 4 — NLE Timeline (`TimelineView.tsx`)
| Control | Action | Before -> After DOM / Physics | Error Visibility | Reload Persistence |
| :--- | :--- | :--- | :--- | :--- |
| `Play` / `Pause` (`Space`) | Transport playback | Playhead `translateX` and timecode `00:00:XX:XX` advance | N/A | N/A |
| Timeline canvas click | Scrub playhead | Playhead `X` jumps to click coordinate & updates Preview Player | N/A | N/A |
| `Zoom Out` / Slider / `Zoom In` / `Fit` | Scale timeline | Clip `boundingBox().width` increases/decreases proportionally | N/A | N/A |
| `Blade (B)` (`B` key or button) | Split clip | Clip count `+1`; sum of split durations equals original | Toast error | Split clips persist after `page.reload()` |
| Left/Right trim handles (`[data-testid="trim-handle-left-*"]`, `trim-handle-right-*`) | Trim in/out | Clip `boundingBox().width` & duration label update on pointer drag | Toast error | Trimmed duration persists after `page.reload()` |
| Drag clip body | Move clip | Clip `X` (or `trackId`) updates on drop | Toast error | New position persists after `page.reload()` |
| `Lift (Del)` vs `Ripple (Shift+Del)` | Delete clip | `Lift` leaves gap; `Ripple` shifts trailing clip `X` left | Toast error | Deletion persists after `page.reload()` |
| `+ Track`, `Rename` (Edit icon), `Delete` (Trash icon) | Manage tracks | Track row added / renamed / removed | Toast error | Track changes persist after `page.reload()` |
| Video Track `Eye`/`EyeOff` (`[data-testid="video-visibility-*"]`) | Toggle video visibility | Hides/shows video clip in Preview Player | Toast error | Visibility persists after `page.reload()` |
| Audio Track `M` (Mute), `S` (Solo), `+1dB`/`-1dB` | Audio mix controls | Track button toggles `bg-rose-500`/`bg-amber-500` & dB label; affects FFmpeg `volumedetect` | Toast error | Mute/Solo/Gain persist after `page.reload()` |
| `Subtitles` -> `Auto-Generate`, `Import SRT`, `Export .SRT` | Subtitles CRUD | Burn-in caption previews; `.srt` downloads non-empty file | Toast error | Subtitles persist after `page.reload()` |
| `Auto-Assemble Cut` | Assemble rough cut | Populates `VIDEO_V1` / `AUDIO_A1` from storyboard takes | Toast error | Assembled clips persist after `page.reload()` |

## 8. Stage 5 — QC & Mastering (`ExportMasteringView.tsx`)
| Control | Action | Before -> After DOM / Physics | Error Visibility | Reload Persistence |
| :--- | :--- | :--- | :--- | :--- |
| `Re-run Diagnostic Scan` | Run Pre-Flight QC | Displays `canExport` status, issues list, and error messages | Inline QC diagnostic cards | Re-runs cleanly on reload |
| `Trigger Server-Side Master Render` | Queue FFmpeg render | Polls live until `COMPLETED` & `Download Master` link appears | `[data-testid="export-error-*"]` untruncated error | `COMPLETED` status & link persist after `page.reload()` |
| `Cancel Job` button | Cancel queued/active job | Job transitions to `CANCELLED` | Toast error | `CANCELLED` status persists after `page.reload()` |

## 9. Stage 6 — FinOps, Team & Versions (`FinOpsView.tsx`)
| Control | Action | Before -> After DOM / Physics | Error Visibility | Reload Persistence |
| :--- | :--- | :--- | :--- | :--- |
| Sub-tabs (`FinOps`, `Team Collaborators`, `Milestone Snapshot History`) | Switch tab | Renders spend breakdown, member list, or snapshots | N/A | `cinecraft_finops_tab` restores sub-tab |
| `Add Collaborator` form | Invite user | Collaborator row renders in members list | Toast/inline error | Member persists after `page.reload()` |
| `Restore Snapshot` button | Rollback project | Reverts timeline/scenes to snapshot state | Toast error | Reverted timeline persists after `page.reload()` |
