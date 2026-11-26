# Developer Log

Ongoing record of technical concerns, architectural trade-offs, suggestions, and improvement ideas surfaced while planning and executing [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md).

---

## Entry 0 — Initial Environment & Pre-Implementation Findings (2026-11-26)

### Observations & Concerns
1. **Node Version Mismatch in Default Shell:**
   * Current shell `node -v` is `v18.19.1`, whereas [`SPEC.md`](SPEC.md) and [`../AGENT.md`](../AGENT.md) require **Node.js v22+**. Node `v22.22.3` is already installed under `nvm` (`~/.nvm/versions/node/v22.22.3`).
   * **Action:** Add `.nvmrc` (`22`) in Step 1 and run all commands under Node 22.
2. **`../.gitignore` Missing Sensitive & Build Paths:**
   * Current [`../.gitignore`](../.gitignore) omits `.env` and `/dist` (it only lists `/out-tsc`).
   * **Action:** Update `../.gitignore` in Step 1 before any `.env` or build output is created.
3. **TypeScript `^6.0.3` & ESM Compatibility:**
   * [`../package.json`](../package.json) currently specifies `"typescript": "^6.0.3"` with placeholder [`src/index.ts`](src/index.ts) and legacy [`../tsconfig.json`](../tsconfig.json) (`es2016` / `commonjs`).
   * **Concern:** Verify during Step 1 that `tsx`, `@google/genai`, `express`, and `ws` type definitions compile cleanly under TypeScript `^6.0.3` with `NodeNext`.
4. **Missing `.env` / `GEMINI_API_KEY`:**
   * No `.env` file currently exists in the repository. Steps 1–9 can be fully built and tested via unit tests (`node:test`) and Playwright smoke tests without a key, but Steps 10–12 live Gemini Live checks require `GEMINI_API_KEY`.
5. **Public Demo Volatility (`demo.us.espocrm.com`):**
   * Because the EspoCRM demo resets periodically and is shared with other visitors, smoke tests should generate unique synthetic suffixes (e.g., timestamped names/emails) so duplicate warnings are deterministic when testing duplicate handling vs. clean creation.

### Suggestions & Ways to Improve
1. **Use Dedicated `/ws/voice` and `/ws/screen` Endpoints (Recommended):**
   * Splitting audio/control and CDP JPEG frames onto separate WebSocket paths eliminates head-of-line blocking when large frames burst and avoids custom 1-byte binary multiplexing overhead on the client.
2. **Decouple `normalizer.ts` and `actions.ts` Early:**
   * Validating selectors in Step 4 (`smoke-crm.ts`) before building the full server and UI prevents discovering EspoCRM DOM changes late in the build.
3. **Future Improvement (Post-MVP):**
   * If moving beyond a local demo, consider a pool of pre-warmed `BrowserContext`s in `SessionManager` and optional token-based WS auth alongside `Origin` checks.

---

## Step 1 — Repo Foundation & Tooling Hygiene (2026-11-26)
### Concerns / Risks Observed
- **`npm install` under sandbox:** Registry access requires running outside the sandbox (`BypassSandbox: true`); local builds, tests, and `tsc` stay sandboxed.
- **Express v5 & `@google/genai@1.52.0` + TS 6.0.3:** Newly installed Express `5.3.0`, `@google/genai` `1.52.0`, and TypeScript `6.0.3` have minor API/type differences from older v4/v5 releases; inspect `@google/genai` `.d.ts` files before implementing Step 8.
### Suggestions / Improvements
- Keep `tsx --test tests/*.test.ts` for fast TS unit test execution using Node's native `node:test` runner without requiring a separate test compilation step.

---

## Step 2 — Pure Normalizer & Unit Tests (2026-11-26)
### Concerns / Risks Observed
- **Spoken number words inside extensions or non-US phone numbers:** Current phone normalization formats 7-digit, 10-digit, 11-digit (`1-...`), and `+` E.164 numbers cleanly, while assuming numeric extension digits after `ext`/`extension` (spoken words before `ext` are converted, e.g., `four two` works if converted before regex extraction).
### Suggestions / Improvements
- Future improvement: if international non-US spacing is desired, `libphonenumber-js` could be considered later, though current pure regex formatting keeps dependencies at zero per the Lightweight pillar.

---

## Step 3 — Core Types, Validators & Action Mutex (2026-11-26)
### Concerns / Risks Observed
- **TypeScript `6.0.3` Default `types` Behavior:** TypeScript 6 no longer auto-includes `@types/node` globals (`Buffer`) unless `"types": ["node"]` is explicitly listed in `../tsconfig.json`.
- **Aborted Waiters in Async Mutexes:** Releasing a waiter's own `finally` gate immediately upon `AbortSignal` can let a subsequent waiter overlap an active task; chaining `Promise.all([previous, currentDone])` prevented that race.
### Suggestions / Improvements
- Keep `AsyncMutex` abort checks strictly pre-execution (between wait completion and `fn()`), while active Playwright calls finish cleanly or check `signal.aborted` between discrete field operations.

---

## Step 4 — EspoCRM Selectors & Live Selector Smoke Test (2026-11-26)
### Concerns / Risks Observed
- **Live EspoCRM DOM Diverged from Initial Spec in 3 Places:**
  1. `input[data-name="title"]` does not exist on `demo.us.espocrm.com/#Contact/create` (`firstName`, `lastName`, `email`, `phone`, and `description` are present; job title can be captured in `description`).
  2. Inside `div[data-name="phoneNumber"]`, the first `input[type="text"]` is the selectize phone-type dropdown (`Mobile`/`Office`), NOT the phone number field; targeting `div[data-name="phoneNumber"] input.phone-number` is mandatory.
  3. On `#Contact/view/<id>`, `.panel-stream` is initially `tab-hidden` (`data-tab="1"`), so `button[data-tab="1"]` must be clicked before `textarea[data-name="post"]` becomes visible, and `.panel-stream button.post` starts `.disabled` until an `input` event fires.
### Suggestions / Improvements
- Early live smoke verification in Step 4 caught all three selectors before building `browser.ts`, `actions.ts`, or `prompt.ts`. Keep `npm run smoke` as a mandatory check before any demo run.

---

## Step 5 — Playwright Browser Controller & CDP Screencast (2026-11-26)
### Concerns / Risks Observed
- **`tsx` / esbuild `keepNames` Inside `page.evaluate()`:** Declaring named inner helper functions inside `page.evaluate(() => { const fn = ... })` causes esbuild to emit `__name(fn, ...)` which throws `ReferenceError: __name is not defined` in the browser page context.
### Suggestions / Improvements
- Keep all `page.evaluate()` callbacks free of inner named function expressions so both `tsx` (dev) and `tsc` (prod) behave identically.

---

## Step 6 — CRM Tool Actions & Mocked Unit Tests (2026-11-26)
### Concerns / Risks Observed
- **Cancellation Boundary Timing:** `cancelCalls(ids)` immediately aborts queued tasks before execution; if a Playwright tool call has already started its final Save click, letting the single in-flight click settle or aborting between field writes avoids leaving half-submitted modals.
### Suggestions / Improvements
- Injecting `CrmController` made the entire CRM orchestration layer testable in ~35 ms with zero browser overhead.

---

## Step 7 — Agent System Prompt & Tool Declarations (2026-11-26)
### Concerns / Risks Observed
- **Model Audio Context & Spoken Job Titles:** Since `demo.us.espocrm.com` Contact has no `title` input, Rule 3 explicitly guides the LLM to place spoken job titles into `description` rather than failing or dropping them.
### Suggestions / Improvements
- Schema parity tests (`../tests/prompt.test.ts`) guard against prompt/validator drift whenever fields change.

---

## Step 8 — Gemini Live Session Adapter (2026-11-26)
### Concerns / Risks Observed
- **`ttfaMs` Turn Boundary Accuracy:** Server-side VAD controls when user speech ends; `turnStartMs` tracks `inputTranscription.finished` (falling back to latest `inputTranscription` chunk or `sendToolResponses`/`sendTextTurn`) so `ttfaMs` stays meaningful for both voice and text turns.
### Suggestions / Improvements
- Filtering `cancelledToolCallIds` inside `GeminiLiveSession.sendToolResponses` in addition to `CrmActionRunner` provides defense-in-depth against sending responses for cancelled calls.

---

## Step 9 — Session Manager & Express/WS Bridge Server (2026-11-26)
### Concerns / Risks Observed
- **Sandbox Loopback Socket Restriction:** Binding/connecting to `127.0.0.1` inside `../tests/server.test.ts` fails with `EPERM` inside the sandbox and must run outside the sandbox (`BypassSandbox: true`).
### Suggestions / Improvements
- Passing `publicDir` / `resolvePublicDir()` handles both `tsx src/server.ts` and `node dist/server.js` cleanly without needing an extra asset-copy step during `npm run build`.

---

## Step 10 — Frontend Shell, Live Canvas, Inspector & Text Fallback (2026-11-26)
### Concerns / Risks Observed
- **Gemini Live Incremental Transcriptions:** `inputTranscription` and `outputTranscription` chunks arrive incrementally during a turn; appending deltas into the active turn bubble until `isFinal` prevents earlier words from being overwritten.
### Suggestions / Improvements
- Calling `bitmap.close()` immediately after `drawImage` on `<canvas>` keeps browser GPU memory flat during high-FPS CDP screencasts.

---

## Step 11 — Frontend AudioWorklet Capture & Interruptible Playback (2026-11-26)
### Concerns / Risks Observed
- **Live Voice E2E Coverage:** No `GEMINI_API_KEY` is present in `.env` during automated implementation; Gemini Live audio + barge-in has been verified via mocked SDK/WS tests and syntax/build checks, while live microphone + Gemini Live audio requires adding `GEMINI_API_KEY` to `.env`.
### Suggestions / Improvements
- Keeping `captureCtx` at the device's native sample rate while resampling inside `pcm-processor.js` avoids disabling hardware echo cancellation on macOS/Chrome.

---

## Step 12 — README & Final Acceptance Verification (2026-11-26)
### Concerns / Risks Observed
- **Live Gemini Session Verification Pending API Key:** All code paths are type-checked, built, unit/integration tested with mocks, and live-tested against `demo.us.espocrm.com`. Running a live voice/text session through `gemini-3.8-live` requires creating `.env` with `GEMINI_API_KEY`.
### Suggestions / Improvements
- If deploying beyond `127.0.0.1` later, add per-client auth tokens on `/ws/voice` and `/ws/screen` and configure `MAX_SESSIONS` appropriately for Chromium memory limits.

---

## Bugfix — `about:blank` Viewport on Session Start (2026-11-26)
### Concerns / Risks Observed
- Starting CDP `Page.startScreencast` on a freshly created Playwright `Page` streamed `about:blank` until the user triggered `navigate_to_create_contact`, leaving the viewport blank on initial connect.
### Suggestions / Improvements
- Navigating and logging in eagerly inside `startScreencast()` plus caching the latest frame in `Session` guarantees EspoCRM renders immediately when a session starts.

---

## Bugfix — Transcript Merging & Missing `cancel_contact` Tool (2026-11-26)
### Concerns / Risks Observed
- **Gemini Live Transcriptions Without `finished: true`:** Gemini Live frequently omits `finished: true` on `inputTranscription` / `outputTranscription` chunks across turns, which caused every user and assistant turn to merge into the first two bubbles.
- **LLM Hallucination When a Requested Action Lacks a Tool:** Without an explicit `cancel_contact` tool, asking to cancel caused the model to claim it cleared the form without calling any tool.
### Suggestions / Improvements
- Always finalize active transcript bubbles defensively on role switch, `toolCall`, `turnComplete`, `generationComplete`, and `interrupted` rather than relying solely on `Transcription.finished`.

---

## Step 13.1 — Pure Cursor Overlay Config & Coordinate Helper (2026-11-26)
### Concerns / Risks Observed
- **Preventing Click Interception:** Any injected cursor or ripple overlay must carry `pointer-events: none` and use fixed viewport coordinates (`translate3d`) so Playwright clicks pass straight through to EspoCRM controls.
### Suggestions / Improvements
- Keeping `computeClickPoint` pure in `src/crm/cursor.ts` allows unit testing clamping edge cases without launching Chromium, while reusing the exact function inside `PlaywrightCrmController`.

---

## Step 13.2 — Integrate Cursor Glide & Click Ripple in `PlaywrightCrmController` (2026-11-26)
### Concerns / Risks Observed
- **Per-Field Glide Latency vs. Barge-In Responsiveness:** Animating cursor glide + ripple per field adds `~230ms` per field (`~1.15s` for 5 fields); checking `signal?.aborted` both before and after `animateCursorToSelector` ensures mid-batch cancellations still abort immediately.
### Suggestions / Improvements
- Building the SVG cursor strictly with `document.createElementNS` and structured `page.evaluate` arguments avoids `innerHTML` and keeps zero string-interpolation injection surface.

---

## Step 13.3 — Live Smoke Verification Against EspoCRM (2026-11-26)
### Concerns / Risks Observed
- None — `pointer-events: none` and fixed viewport clamping prevented any click interception on EspoCRM buttons or composite `phoneNumber`/`emailAddress` inputs.
### Suggestions / Improvements
- Future enhancement: if a user wants faster bulk fills, `CURSOR_GLIDE_MS` and `CURSOR_CLICK_SETTLE_MS` can easily be made configurable via env without changing DOM logic.

---

## Step 13.4 — Documentation & Spec Sync (2026-11-26)
### Concerns / Risks Observed
- None.
### Suggestions / Improvements
- `docs/SPEC.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/IMPLEMENTATION_LOG.md`, and `docs/DEVELOPER_LOG.md` are fully synced with the live codebase.

---

## UX Tuning — Slower Cursor Glide & Delayed Text Fill (2026-11-26)
### Concerns / Risks Observed
- **`scrollIntoView({ behavior: 'smooth' })` Timing Skew:** Smooth scrolling had not settled when `getBoundingClientRect()` ran, and a `60ms` post-click pause caused `.fill()` to appear simultaneously with the click on CDP screencast frames.
### Suggestions / Improvements
- Using instant scroll before coordinate measurement, deferring the blue highlight to cursor arrival, and holding `220ms` post-click gives a crisp, readable sequence (`glide 420ms -> click ripple + highlight -> 220ms pause -> text fill`) without blocking real clicks.

---

## Code Modernization & Repo Hygiene Pass (2026-11-26)
### Concerns / Risks Observed
- **ES2025 vs. Node 22.22.3 Runtime Gap:** TypeScript `6.0.3` ships `lib.es2025`, but Node `v22.22.3` lacks `Promise.try` and `RegExp.escape` at runtime; keeping `"target": "ES2024"` guarantees 100% compile/runtime parity on Node 22.
### Suggestions / Improvements
- Enabling `verbatimModuleSyntax` + `noUncheckedIndexedAccess` + `[Symbol.asyncDispose]` aligns the codebase with current TypeScript 6 and Node 22 best practices.

---

## Language Constraint — English-Only Recognition & Typing (2026-11-26)
### Concerns / Risks Observed
- **Accent / Transcription Drift & Smart Quotes:** Even with `languageCodes: ['en-US']`, LLM/transcription outputs can include typographic apostrophes/dashes (`’`, `—`) or occasional non-ASCII glyphs.
### Suggestions / Improvements
- Sanitizing smart quotes/dashes to ASCII equivalents before enforcing `ENGLISH_ASCII_RE` avoids false rejections on valid English names like `O’Connor` while strictly blocking Cyrillic and other non-Latin scripts from being typed into EspoCRM.

---

## Bugfix — `languageCodes` Unsupported in Gemini Developer API (2026-11-26)
### Concerns / Risks Observed
- **`audioTranscriptionConfigToMldev` Rejection:** Although `AudioTranscriptionConfig` declares `languageCodes?: string[]` in `genai.d.ts`, `@google/genai`'s Gemini Developer API converter explicitly throws `languageCodes parameter is not supported in Gemini API.` (Vertex-only field).
### Suggestions / Improvements
- Keep `inputAudioTranscription: {}` and `outputAudioTranscription: {}` while enforcing English via `speechConfig: { languageCode: 'en-US' }`, Rule 1 in `SYSTEM_INSTRUCTION`, and `isEnglishAscii()` in `validation.ts`.

---

## Bugfix — Response & Transcript Duplication (2026-11-26)
### Concerns / Risks Observed
- **Separate `sendToolResponses` Triggers Duplicate Model Replies:** When Gemini emitted two tool calls in a single turn (or separate calls per field), replying individually via `sendToolResponses([single])` triggered two independent assistant audio/text turns with identical phrasing.
- **`generationComplete` Premature Split + Repeated Final Chunks:** Finalizing on `generationComplete` before `turnComplete`, or receiving a repeated `finished: true` chunk, produced back-to-back identical assistant bubbles.
### Suggestions / Improvements
- Batching all non-cancelled calls per `toolCall` message into one `sendToolResponses(responses)` call and instructing the model in Rule 3 to combine fields per turn eliminates duplicate spoken replies.

---

## Navigation Flow Update — Contacts List → Create Contact (2026-11-26)
### Concerns / Risks Observed
- **Hidden Quick-Create Link Collision:** On EspoCRM `#Contact`, an invisible quick-create dropdown anchor (`a[data-action="quickCreate"][href="#Contact/create"]`) appears in the DOM *before* the visible `Create Contact` button (`a[data-name="create"][data-action="create"]`). Targeting `a[data-name="create"][data-action="create"]` explicitly avoids clicking the hidden item.
### Suggestions / Improvements
- Having both a standalone `navigate_to_contacts_list` tool and automatic two-step click-through in `navigate_to_create_contact` supports both *"Go to contacts list"* and *"Walk me through creating a contact"* cleanly.

---

## Feature Update — Additional Email (`+`) & Remove Email (`×`) (2026-11-26)
### Concerns / Risks Observed
- **Disabled `+` Button When Primary Email Is Empty:** In EspoCRM's `emailAddress` Backbone view, `button[data-action="addEmailAddress"]` stays `.disabled` until row 0 has a value; `addAdditionalEmail` handles this seamlessly by filling row 0 when empty and clicking `+` only when row 0 is populated.
- **Single-Row Removal Behavior:** Clicking `×` on the last remaining row vs. `count > 1` rows behaves differently; when `count === 1`, clearing the input (`""`) resets the email safely while `count > 1` clicks `removeEmailButton.nth(targetIdx)` and waits for the DOM row count to drop.
### Suggestions / Improvements
- Indexing `animateCursorToSelector` (`options.index`) lets the virtual cursor visibly glide to the exact `+` button, newly created row, or `×` button on multi-row controls.

---

## Bugfix — Non-English ASR Filtering & Multi-Layer Response Deduplication (2026-11-26)
### Concerns / Risks Observed
- **Gemini Developer API Multilingual ASR Drift:** Because `@google/genai` rejects `inputAudioTranscription.languageCodes` on the Gemini Developer API (Vertex AI only), Google's separate ASR stream can occasionally transcribe accented English phrases into Cyrillic (e.g., `"Привет, ВКонтакте."`) even when Gemini's native audio model understood English (`"Create a contact"`). Suppressing non-ASCII transcription chunks keeps Cyrillic hallucinations out of the UI while preserving model audio understanding.
- **Overlapping `toolCall` Turns & Streaming Finalization:** Sequential `toolCall` messages dispatched while the first CRM call awaits the mutex previously flushed two separate `sendToolResponses` calls, generating duplicate spoken/text confirmations whose `isFinal: false` streaming chunks bypassed the single-chunk `appendTranscript` dedupe check.
### Suggestions / Improvements
- Coalescing in-flight `tool_calls` batches in `Session`, tracking `lastFinalizedAssistantText` in `GeminiLiveSession`, deduplicating on finalization in `finalizeTranscriptBubble`, and keeping `addAdditionalEmail()` idempotent prevents duplicate UI bubbles and duplicate CRM rows even if the Live API streams overlapping events.

---

## Bugfix — Lock `USER` Voice Transcript to `en-US` via Browser `SpeechRecognition` (2026-11-26)
### Concerns / Risks Observed
- **Non-English Latin-Script ASR Hallucinations (`"Kontaktliste"`):** Because `@google/genai`'s Gemini Developer API converter rejects `inputAudioTranscription.languageCodes`, server-side ASR always uses auto-language detection and can produce non-English Latin words (e.g., German `"Kontaktliste"` for `"contacts list"`) that pass ASCII filtering.
- **Speaker-Echo Leak into Browser `SpeechRecognition`:** Browser `SpeechRecognition` captures acoustic playback independently of our `AudioWorklet` pipeline, so `isAssistantEcho()` guards against speaker playback leaking back into `USER` bubbles while `activePlaybackSources.size > 0`.
### Suggestions / Improvements
- Keeping Gemini's raw 16 kHz PCM upload and `inputAudioTranscription: {}` intact preserves model audio comprehension, server TTFA latency metrics, and automatic fallback in browsers without Web Speech API support.

---

## Documentation Update — Full-Coverage Evaluator Test Script in `README.md` (2026-11-26)
### Concerns / Risks Observed
- **Demo Duplicate Sensitivity:** EspoCRM's public demo database is shared across users and periodically resets, so triggering `duplicate_warning` deterministically during evaluation works best by creating one synthetic contact and immediately repeating a second create with the same name/email.
### Suggestions / Improvements
- Organizing the evaluator checklist into 12 self-contained scenarios (plus CLI verification) allows testing every implemented tool and edge case sequentially or individually.

---

## UI Layout Update — Move Sidebar & Chat to Right Side (2026-11-26)
### Concerns / Risks Observed
- None — all JavaScript element hooks rely on IDs (`#crmCanvas`, `#transcriptLog`, etc.), so reordering `.viewport` and `.sidebar` leaves logic untouched.
### Suggestions / Improvements
- Keeping the DOM order (`<main>` then `<aside>`) aligned with visual order preserves logical Tab/accessibility flow from EspoCRM viewport to sidebar controls.

---

<!-- Template for subsequent steps:
## Step N — <Title> (YYYY-MM-DD)
### Concerns / Risks Observed
- ...
### Suggestions / Improvements
- ...
-->
