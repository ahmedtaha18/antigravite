# CineCraft Studio — Release Notes (`v2.3.0`)

- **Release Tag:** `v2.3.0`
- **Base Release:** Built directly on top of `v2.2.0` (`bcf0831`)
- **Rollback Target:** `v2.2.0` (`bcf0831`) remains intact and unmodified (`git checkout v2.2.0`)

---

## Key Additions in `v2.3.0` vs `v2.2.0`

1. **Governed Location & Prop Prompt Crafting (`✨ Craft Prompt` & `Prompt Tags`):**
   - Added `POST /api/v1/projects/:projectId/vault/assets/craft-prompt` (`CraftVisualAssetPromptDto`, `StoryboardService.craftVisualAssetPrompt`) with 10-minute prompt caching, Arabic translation, safety term normalization (`sanitizeSafetyTriggerTerms`), optional Gemini 2.5 Flash structured JSON prompt crafting, anchor preservation verification, and deterministic foundry fallback.
   - Added `Prompt Tags` inputs (`loc-tags-input`, `prop-tags-input`), `✨ Craft Prompt` buttons (`craft-loc-prompt-btn`, `craft-prop-prompt-btn`), and automatic syncing of auto-crafted prompts in the Location & Prop modals.

2. **Full-Object Prop Framing (`PROP_TAKE_ARCHETYPES`):**
   - Replaced close-up macro prop framing with three uncropped full-object angles:
     - `Take 1: Studio Hero 3/4 Full Shot`
     - `Take 2: Flat-Lay Orthopedic Blueprint`
     - `Take 3: Dramatic Side Profile Full Shot`

3. **Sequential Flow Queue Lock (`flowExecutionQueue`):**
   - Added `flowExecutionQueue` / `enqueueFlowExecution` in `FlowAutopilotService.generateImages()` so concurrent image generation requests serialize cleanly before browser/CDP setup and execution.

4. **Non-Placeholder Filtering & Vision Quality Gate (`AiRegistryService`):**
   - Added `isValidNonPlaceholderAssetBuffer` (`>= 18432` bytes, valid image header, minimum pixel-byte variance check) and `evaluateGeneratedAssetQuality` (`gemini-2.5-flash` Vision gate, skipped in `NODE_ENV=test` or without an active Gemini key) across Tier 2 Pollinations (`flux`, `flux-realism`, `turbo`) and Tier 3 AI Horde fallbacks.
