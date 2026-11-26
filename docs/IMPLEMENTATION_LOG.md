# Implementation Log

Chronological record of completed steps from [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md), including changed files and verification results.

> **Note:** Created as `IMPLEMENTATION_LOG.md` (matching `AGENT.md` and `docs/DEVELOPER_LOG.md` Markdown naming).

---

## Entry 0 — Specification, Guardrails & Planning Setup (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`SPEC.md`](SPEC.md) — Refined architecture, WS protocol, CDP ACK/backpressure, EspoCRM DOM contract, idempotent normalizer, concurrency/cancellation rules, and verification checklist.
  - [`../AGENT.md`](../AGENT.md) — Defined engineering standards across Secure, Scalable, Testable, and Lightweight pillars.
  - [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) — Created 12-step incremental execution plan.
  - [`DEVELOPER_LOG.md`](DEVELOPER_LOG.md) — Seeded pre-implementation environment findings and improvement suggestions.
  - [`IMPLEMENTATION_LOG.md`](IMPLEMENTATION_LOG.md) — Initialized implementation tracking log.
- **Verification:** Inspected environment (`node v18.19.1` active, `v22.22.3` available via `nvm`, no `.env` present) and verified all specification/planning documents.

---

## Step 1 — Repo Foundation & Tooling Hygiene (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../.gitignore`](../.gitignore) — Added `/dist`, `.env`, `.env.*`, and `!.env.example`.
  - [`.nvmrc`](../.nvmrc) — Pinned Node `22`.
  - [`../.env.example`](../.env.example) — Added `GEMINI_API_KEY`, `PORT`, `HOST`, `HEADLESS`, and `MAX_SESSIONS` defaults.
  - [`../package.json`](../package.json) — Configured ESM (`"type": "module"`, `"main": "dist/server.js"`), Node `>=22.0.0`, scripts (`dev`, `build`, `start`, `test`, `smoke`, `typecheck`), and minimal runtime/dev dependencies.
  - [`../tsconfig.json`](../tsconfig.json) — Updated to `ES2022` / `NodeNext` / `strict: true` with `outDir: "dist"` and `rootDir: "src"`.
  - Removed placeholder `src/index.ts`.
- **What Was Done:**
  - Installed dependencies under Node `v22.22.3` (`@google/genai@1.52.0`, `playwright@1.65.1`, `express@5.3.0`, `ws@8.23.0`, `dotenv@16.4.7`, `tsx@4.23.15`, `typescript@6.0.3`) with 0 vulnerabilities.
- **Verification:**
  - `npm install` (Node `v22.22.3`): exited 0, added 121 packages, 0 vulnerabilities.
  - `npx tsc --version`: `Version 6.0.3`. (`../src` has no `.ts` files until Step 2; `tsc --noEmit` runs in Step 2.)

---

## Step 2 — Pure Normalizer & Unit Tests (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/crm/normalizer.ts`](../src/crm/normalizer.ts) — Implemented `normalizeEmail`, `normalizeName`, `normalizePhone`, and `normalizeContactFields`.
  - [`../tests/normalizer.test.ts`](../tests/normalizer.test.ts) — Added 9 unit tests across 4 suites covering spoken email tokens, spelled-out letters (3+ tokens), hyphenated/apostrophe/initial preservation, phone formats + extensions, field clearing (`""`), and idempotency.
- **What Was Done:**
  - Built pure, side-effect-free normalizers preserving explicit empty strings (`""`) so form clearing works reliably.
- **Verification:**
  - `npm run typecheck` (`tsc --noEmit`): passed with 0 errors.
  - `npm test` (`tsx --test tests/*.test.ts`): 9/9 tests passed (4 suites, 0 failures).

---

## Step 3 — Core Types, Validators & Action Mutex (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../tsconfig.json`](../tsconfig.json) — Added `"types": ["node"]` (required by TypeScript `6.0.3` for `Buffer` global types).
  - [`../src/types.ts`](../src/types.ts) — Defined `FormState`, `CrmController`, `VoiceSession`, WS event contracts, and tool result types.
  - [`../src/utils/validation.ts`](../src/utils/validation.ts) — Implemented allowlisted tool/WS validators, `isAllowedEspoUrl`, and `isAllowedWsOrigin`.
  - [`../src/utils/mutex.ts`](../src/utils/mutex.ts) — Implemented `AsyncMutex` with FIFO serialization and `AbortSignal` queue cancellation.
  - [`../tests/validation.test.ts`](../tests/validation.test.ts) — Added 6 unit tests covering tool validators, WS JSON validation, URL bounds, and WS Origin checks.
  - [`../tests/mutex.test.ts`](../tests/mutex.test.ts) — Added 2 unit tests covering FIFO serialization and abort-without-unlocking-predecessor behavior.
- **What Was Done:**
  - Built strict payload/origin validators and boundary interfaces (`CrmController`, `VoiceSession`) for dependency-injected testing.
  - Caught and fixed a subtle `AsyncMutex` bug during testing where an aborted waiter could release the next waiter before the active predecessor completed (`Promise.all([previous, currentDone])` keeps ordering strict).
- **Verification:**
  - `npm run typecheck` (`tsc --noEmit`): passed with 0 errors.
  - `npm test`: 17/17 tests passed (7 suites, 0 failures).

---

## Step 4 — EspoCRM Selectors & Live Selector Smoke Test (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/crm/selectors.ts`](../src/crm/selectors.ts) — Added verified EspoCRM Backbone.js SPA selectors (`fields`, `viewFields`, `streamTabButton`, `streamNoteInput`, `streamPostButton`, modals, validation errors).
  - [`../scripts/smoke-crm.ts`](../scripts/smoke-crm.ts) — Added live synthetic smoke test creating a Contact, verifying `#Contact/view/<id>`, activating the Stream tab (`button[data-tab="1"]`), and posting a Stream note.
  - [`../src/types.ts`](../src/types.ts), [`../src/crm/normalizer.ts`](../src/crm/normalizer.ts), [`../tests/normalizer.test.ts`](../tests/normalizer.test.ts), [`../tests/validation.test.ts`](../tests/validation.test.ts), [`SPEC.md`](SPEC.md) — Removed non-existent `title` field on Contact and updated selectors to match live EspoCRM DOM.
- **What Was Done:**
  - Installed Playwright Chromium `v1255` and probed `https://demo.us.espocrm.com/#Contact/create` and `#Contact/view/<id>` live.
  - Corrected 3 DOM contract mismatches caught by live inspection (`title` absent, `phoneNumber` selectize dropdown preceding `input.phone-number`, and Stream panel starting tab-hidden behind `button[data-tab="1"]`).
- **Verification:**
  - `npm run typecheck` + `npm test`: passed (0 TS errors, 17/17 tests passed).
  - `npm run smoke` (against `https://demo.us.espocrm.com/`): exited 0, `{ "ok": true, "outcome": "saved", "recordId": "c7ba3bb2969b12b2b", "streamPosted": true }`.

---

## Step 5 — Playwright Browser Controller & CDP Screencast (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/crm/browser.ts`](../src/crm/browser.ts) — Implemented `PlaywrightCrmController` (`CrmController`), shared Chromium browser helper + isolated `BrowserContext`, idempotent `ensureLoggedIn()`, `isAllowedEspoUrl` navigation guard, CDP `Page.startScreencast` + immediate `Page.screencastFrameAck`, batched CSS-class highlighting via structured `page.evaluate` args, Backbone `input`/`change`/`blur` dispatch, live DOM `readFormState()`, `Promise.race` `saveContact()` with direct duplicate-modal click, `addStreamNote()` with Stream tab activation, and deterministic `dispose()`.
  - [`../scripts/smoke-crm.ts`](../scripts/smoke-crm.ts) — Updated smoke test to exercise `PlaywrightCrmController` and verify CDP screencast frame delivery.
- **What Was Done:**
  - Caught and fixed an esbuild/`tsx` `keepNames` issue (`ReferenceError: __name is not defined` inside `page.evaluate()` callbacks that declared named inner helper functions) by keeping `page.evaluate()` callbacks inline without inner helper declarations.
- **Verification:**
  - `npm run typecheck`: passed with 0 errors.
  - `npm run smoke`: exited 0 against `https://demo.us.espocrm.com/` (`130` CDP screencast frames captured, all 5 fields read back, saved to `#Contact/view/2fedced74d9e49c0d`, Stream note posted).

---

## Step 6 — CRM Tool Actions & Mocked Unit Tests (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/crm/actions.ts`](../src/crm/actions.ts) — Implemented `CrmActionRunner` wrapping `CrmController` and `AsyncMutex` for all 4 tools (`navigate_to_create_contact`, `update_contact_fields`, `save_contact`, `add_stream_note`), validation, normalization, `""` clearing, post-save in-place editing, `tool_event`/`state_update` emission, and `cancelCalls(ids)`.
  - [`../tests/actions.test.ts`](../tests/actions.test.ts) — Added 3 mocked `CrmController` tests covering full create/duplicate/post-save-edit/clear/stream flow, unknown-field validation errors, and `cancelCalls` suppression.
- **What Was Done:**
  - Centralized tool execution behind `AsyncMutex` and `CrmController` DI so concurrent calls never race and barge-in cancellations never emit a `toolResponse`.
- **Verification:**
  - `npm run typecheck`: passed with 0 errors.
  - `npm test`: 20/20 tests passed (8 suites, 0 failures).

---

## Step 7 — Agent System Prompt & Tool Declarations (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/voice/prompt.ts`](../src/voice/prompt.ts) — Implemented `SYSTEM_INSTRUCTION` (Behavior Rules 1–6) and `TOOL_DECLARATIONS` using `@google/genai` `Type` and `FunctionDeclaration`.
  - [`../tests/prompt.test.ts`](../tests/prompt.test.ts) — Added 3 schema-alignment tests verifying tool names, `CONTACT_FIELD_KEYS` parity, required fields, and rules 1–6.
- **What Was Done:**
  - Aligned prompt rules and `update_contact_fields` schema strictly with the 5 verified Contact fields (`firstName`, `lastName`, `email`, `phone`, `description`), instructing the model to place spoken job titles/extra context into `description`.
- **Verification:**
  - `npm run typecheck`: passed with 0 errors.
  - `npm test`: 23/23 tests passed (9 suites, 0 failures).

---

## Step 8 — Gemini Live Session Adapter (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/voice/gemini-live.ts`](../src/voice/gemini-live.ts) — Implemented `GeminiLiveSession` (`VoiceSession`) wrapping `@google/genai` `ai.live.connect()` for `gemini-3.8-live` with `Modality.AUDIO`, `inputAudioTranscription`/`outputAudioTranscription`, `toolCall`/`toolCallCancellation` suppression, `interrupted` + `bargeInCount`, `ttfaMs` latency calculation, `sendTextTurn` (`sendClientContent`), and `dispose()`.
  - [`../tests/gemini-live.test.ts`](../tests/gemini-live.test.ts) — Added 2 mocked-transport unit tests verifying audio/transcription/latency/barge-in events and `toolCallCancellation` response suppression.
- **What Was Done:**
  - Verified exact `@google/genai@1.52.0` Live API signatures from `genai.d.ts` and exposed an injectable `connectFn` so session behavior is unit-tested without live API calls.
- **Verification:**
  - `npm run typecheck`: passed with 0 errors.
  - `npm test`: 25/25 tests passed (10 suites, 0 failures).

---

## Step 9 — Session Manager & Express/WS Bridge Server (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/session.ts`](../src/session.ts) — Implemented `Session` (1:1 voice/screen WS attachment, idle timer, `256 KB` `bufferedAmount` screencast backpressure drop, `AbortController`, deterministic `dispose()`) and `SessionManager` (`MAX_SESSIONS` enforcement).
  - [`../src/server.ts`](../src/server.ts) — Implemented `createAppServer` (`127.0.0.1` bind, WS `Origin` validation rejecting invalid origins with `403`, `/ws/voice` + `/ws/screen` upgrade routing, `/api/health`, production static resolution for `../src/public`).
  - [`../tests/server.test.ts`](../tests/server.test.ts) — Added mocked integration test verifying `/api/health`, static `index.html`, `403` origin rejection, `MAX_SESSIONS` cap, `/ws/voice` text->tool->response flow, `/ws/screen` binary JPEG delivery, and deterministic teardown on socket close.
- **What Was Done:**
  - Paired `/ws/voice` and `/ws/screen` via `sessionId` query parameter so video frames never head-of-line-block live audio.
- **Verification:**
  - `npm run typecheck` + `npm run build`: passed with 0 errors (`../dist/server.js` emitted).
  - `tsx --test tests/server.test.ts`: 1/1 suite passed (76 ms); all 25 prior unit tests remain green.

---

## Step 10 — Frontend Shell, Live Canvas, Inspector & Text Fallback (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/public/index.html`](../src/public/index.html) — Built split-screen layout (360px sidebar with controls, PII notice, error/reconnect banner, text fallback, Live Inspector, and fluid CRM `<canvas>` viewport).
  - [`../src/public/styles.css`](../src/public/styles.css) — Added responsive engineering UI styling, slot change pulse highlights, and tool status badges.
  - [`../src/public/app.js`](../src/public/app.js) — Implemented `/ws/screen` `createImageBitmap` canvas renderer, `/ws/voice` telemetry/transcript/error/reconnect handlers, and text-chat fallback (`{ type: "text_input", text }`).
- **What Was Done:**
  - Built zero-build Vanilla HTML/CSS/ES-module frontend with incremental transcript appending and clean bitmap lifecycle (`bitmap.close()`).
- **Verification:**
  - `node --check src/public/app.js`: exited 0.
  - `npm run build` (`tsc`): exited 0.

---

## Step 11 — Frontend AudioWorklet Capture & Interruptible Playback (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/public/pcm-processor.js`](../src/public/pcm-processor.js) — Implemented `PcmCaptureProcessor` (`AudioWorkletProcessor`) dynamically resampling native hardware `sampleRate` to `16 kHz` Int16 PCM in `960`-sample (`60 ms`) transferable chunks with RMS calculation and mute support.
  - [`../src/public/app.js`](../src/public/app.js) — Wired `getUserMedia` (with `echoCancellation`, `noiseSuppression`, `autoGainControl`), `AudioWorkletNode` capture, mic level meter + mute toggle, and gapless `24 kHz` `AudioBufferSourceNode` queue with immediate `stop()` on `{ type: "interrupt" }`.
  - [`../tests/server.test.ts`](../tests/server.test.ts) — Added HTTP `200` static asset assertions for `/`, `/styles.css`, `/app.js`, and `/pcm-processor.js` using default `resolvePublicDir()`.
- **What Was Done:**
  - Completed full-duplex Web Audio capture and interruptible playback queue without forcing hardware `sampleRate` on `AudioContext` so browser AEC works natively.
- **Verification:**
  - `node --check src/public/app.js && node --check src/public/pcm-processor.js`: exited 0.
  - `npm run typecheck && npm run build`: exited 0.
  - Unit tests (`25/25`) and `../tests/server.test.ts` (`1/1`) passed.

---

## Step 12 — README & Final Acceptance Verification (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../README.md`](../README.md) — Added architecture overview, Node 22 + `.env` setup instructions, script reference, public-demo no-PII warning, and 60-second evaluator test script.
- **What Was Done:**
  - Completed full build, unit, integration, production static-serving, and live EspoCRM Playwright + CDP screencast verification.
- **Verification:**
  - `npm run typecheck` (`tsc --noEmit`): exited 0.
  - `npm run build` (`tsc`) & `node --check` on `../src/public/app.js` and `src/public/pcm-processor.js`: exited 0.
  - `npm test` (`tsx --test tests/*.test.ts`): **26/26 tests passed** (11 suites, 0 failures).
  - `node dist/server.js` production check: `GET /api/health` -> `200`, `GET /` -> `200`.
  - `npm run smoke` (live `https://demo.us.espocrm.com/`): exited 0, saved `#Contact/view/0d05d85b3ae5fb10c`, posted Stream note, captured `128` CDP screencast frames.
  - **Note on Live Gemini Voice E2E:** No `.env` / `GEMINI_API_KEY` is configured in this workspace; Gemini Live audio & barge-in paths are verified via mocked SDK/WS tests and ready for live testing once `GEMINI_API_KEY` is added to `.env`.

---

## Bugfix — Resolve `about:blank` Viewport on Session Start (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/crm/browser.ts`](../src/crm/browser.ts) — Added `await this.ensureLoggedIn(page)` inside `startScreencast()` so Playwright navigates to and logs into `https://demo.us.espocrm.com/` immediately on session start instead of sitting on `about:blank`.
  - [`../src/session.ts`](../src/session.ts) — Cached `lastFrame` for immediate replay when `/ws/screen` attaches, and skipped `url_update` emission when `frame.url === 'about:blank'`.
  - [`../tests/server.test.ts`](../tests/server.test.ts) — Added assertions covering `about:blank` URL suppression and cached frame replay on `/ws/screen` attachment.
- **Verification:**
  - `npm run typecheck` + `npm run build`: exited 0.
  - `npm test`: **26/26 tests passed** (11 suites, 0 failures).
  - `npm run smoke`: exited 0 (`125` CDP screencast frames captured, saved `#Contact/view/24086bb33d6f0ca61`, Stream note posted).

---

## Dev Script Improvement — Enable `tsx watch` Auto-Reload (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../package.json`](../package.json) — Updated `"dev"` script to `"tsx watch src/server.ts"`.
  - [`../README.md`](../README.md) — Updated `npm run dev` description to note auto-reload.
- **Verification:**
  - `npm run typecheck`: exited 0.

---

## Bugfix — Transcript Turn Finalization & Real `cancel_contact` Tool (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/voice/gemini-live.ts`](../src/voice/gemini-live.ts) — Added `activeUserTranscript`/`activeAssistantTranscript` state and `finalizeTranscript()` on role switches, `toolCall`, `sendTextTurn()`, `interrupted`, `generationComplete`, and `turnComplete`.
  - [`../src/public/app.js`](../src/public/app.js) — Closed opposite role's bubble on transcript, skipped empty `isFinal` bubble creation, reset stale bubble references, and closed bubbles on `tool_event` and `interrupt`.
  - [`../src/types.ts`](../src/types.ts), [`../src/crm/selectors.ts`](../src/crm/selectors.ts), [`../src/crm/browser.ts`](../src/crm/browser.ts), [`../src/crm/actions.ts`](../src/crm/actions.ts), [`../src/voice/prompt.ts`](../src/voice/prompt.ts), [`docs/SPEC.md`](SPEC.md) — Added `cancel_contact` tool (`button[data-action="cancel"], button[data-action="cancelEdit"]` + optional modal confirm) and explicit anti-hallucination prompt rule.
  - [`../tests/actions.test.ts`](../tests/actions.test.ts), [`../tests/prompt.test.ts`](../tests/prompt.test.ts), [`../tests/gemini-live.test.ts`](../tests/gemini-live.test.ts), [`../tests/server.test.ts`](../tests/server.test.ts), [`../scripts/smoke-crm.ts`](../scripts/smoke-crm.ts) — Added multi-turn transcript finalization, `cancel_contact` unit tests, and live `cancelContact()` verification.
- **Verification:**
  - `npm run typecheck`, `npm run build`, and `node --check src/public/app.js`: exited 0.
  - `npm test`: **28/28 tests passed** (11 suites, 0 failures).
  - `npm run smoke` (live `https://demo.us.espocrm.com/`): exited 0 (`"cancelledCleanly": true`, saved `#Contact/view/1da7be7625811da1e`, `"streamPosted": true`, `190` screencast frames).

---

## Step 13.1 — Pure Cursor Overlay Config & Coordinate Helper (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`docs/IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) — Added Steps 13.1–13.4 for the Animated Cursor + Click Ripple feature.
  - [`../src/crm/cursor.ts`](../src/crm/cursor.ts) — Defined cursor/ripple CSS overlay constants, SVG pointer path, timing constants (`CURSOR_GLIDE_MS`, `CURSOR_CLICK_SETTLE_MS`), and pure `computeClickPoint()` viewport clamping helper.
  - [`../tests/cursor.test.ts`](../tests/cursor.test.ts) — Added 4 unit tests verifying center calculation, edge clamping, zero-rect fallback, and `pointer-events: none` rules.
- **Verification:**
  - `npm run typecheck`: exited 0.
  - `tsx --test tests/cursor.test.ts`: 4/4 tests passed.

---

## Step 13.2 — Integrate Cursor Glide & Click Ripple in `PlaywrightCrmController` (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/crm/browser.ts`](../src/crm/browser.ts) — Replaced `highlightSelectors` with `animateCursorToSelector` injecting `#cw-agent-cursor` via `document.createElementNS`, smoothly gliding (`170ms`) to `computeClickPoint(rect, viewport)` before spawning a `.cw-click-ripple` + scale click pulse (`60ms` settle), wired across field updates, Save, Cancel, Edit, and Stream controls with `AbortSignal` checks between fields.
- **Verification:**
  - `npm run typecheck` + `npm run build`: exited 0.
  - `npm test`: **32/32 tests passed** (12 suites, 0 failures).

---

## Step 13.3 — Live Smoke Verification Against EspoCRM (2026-11-26)
- **Status:** Done
- **Files Changed:** None (live verification run).
- **What Was Done:**
  - Verified the animated cursor + click ripple flow end-to-end against `https://demo.us.espocrm.com/` across cancel, 5-field fill, save, and Stream tab + post.
- **Verification:**
  - `npm run smoke`: exited `0` (`"cancelledCleanly": true`, saved `#Contact/view/49e4a441bbb6f9b95`, `"streamPosted": true`, `284` CDP screencast frames).

---

## Step 13.4 — Documentation & Spec Sync (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`docs/SPEC.md`](SPEC.md) — Documented `src/crm/cursor.ts` and the animated cursor + click ripple behavior in Section 3 and Section 5.1.
  - [`docs/IMPLEMENTATION_LOG.md`](IMPLEMENTATION_LOG.md) & [`docs/DEVELOPER_LOG.md`](DEVELOPER_LOG.md) — Recorded Steps 13.3–13.4.
- **Verification:**
  - Re-read updated docs and verified `git status --short`.

---

## UX Tuning — Slower Cursor Glide & Delayed Text Fill (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/crm/cursor.ts`](../src/crm/cursor.ts) — Increased `CURSOR_GLIDE_MS` from `170ms` to `420ms` (`420ms` ripple) and `CURSOR_CLICK_SETTLE_MS` from `60ms` to `220ms`.
  - [`../src/crm/browser.ts`](../src/crm/browser.ts) — Switched scroll to `behavior: 'instant'` before reading rect, flushed initial cursor layout (`void cur.offsetWidth`), and deferred applying the blue highlight until arrival/click so the visual sequence is cleanly: glide → click ripple + highlight → text appears.
  - [`docs/SPEC.md`](SPEC.md) — Updated Section 5.1 timing values.
- **Verification:**
  - `npm run typecheck`, `npm run build`, and `npm test` (`32/32` tests passed).

---

## Code Modernization & Repo Hygiene Pass (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../tsconfig.json`](../tsconfig.json), [`docs/SPEC.md`](SPEC.md) — Upgraded target to `ES2024` and enabled `verbatimModuleSyntax`, `noUncheckedIndexedAccess`, `noUnusedLocals`, and `noUnusedParameters`.
  - [`../src/server.ts`](../src/server.ts) — Replaced `fileURLToPath(import.meta.url)` with Node 22 `import.meta.dirname` and `import.meta.filename`.
  - [`../src/utils/mutex.ts`](../src/utils/mutex.ts) — Adopted `Promise.withResolvers<void>()`.
  - [`../src/crm/browser.ts`](../src/crm/browser.ts), [`../src/crm/actions.ts`](../src/crm/actions.ts), [`../src/session.ts`](../src/session.ts), [`../src/voice/gemini-live.ts`](../src/voice/gemini-live.ts) — Used `delay` from `node:timers/promises` with `AbortSignal`, added `cancelAll()`, replaced numeric `readyState` literals with `WebSocket.OPEN`, replaced double cast with `Pick<SdkLiveSession, ...>`, and added `[Symbol.asyncDispose]`.
  - [`../src/crm/normalizer.ts`](../src/crm/normalizer.ts) — Tightened regex capture access for `noUncheckedIndexedAccess`.
  - [`../.gitignore`](../.gitignore), [`../tests/prompt.test.ts`](../tests/prompt.test.ts) — Added `.idea/` to `.gitignore`, unstaged `.idea/` from git index, and updated prompt test title to 5 tools.
- **Verification:**
  - `npm run typecheck` + `npm run build`: exited 0.
  - `npm test`: **32/32 tests passed** (12 suites, 0 failures).
  - `git status --short`: confirmed `.idea/` and `.env` are untracked/ignored.

---

## Language Constraint — English-Only Recognition & Typing (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/voice/gemini-live.ts`](../src/voice/gemini-live.ts) — Set `languageCodes: ['en-US']` on `inputAudioTranscription`/`outputAudioTranscription` and `speechConfig: { languageCode: 'en-US' }`.
  - [`../src/voice/prompt.ts`](../src/voice/prompt.ts), [`docs/SPEC.md`](SPEC.md) — Updated Rule 1 to require English-only recognition, responses, and English ASCII tool inputs.
  - [`../src/utils/validation.ts`](../src/utils/validation.ts) — Added `sanitizeEnglishPunctuation()` and strict `isEnglishAscii()` validation on contact fields, stream notes, and text fallback messages.
  - [`../tests/gemini-live.test.ts`](../tests/gemini-live.test.ts), [`../tests/validation.test.ts`](../tests/validation.test.ts) — Added tests verifying `en-US` Live config hints, smart-punctuation sanitization, and rejection of non-English characters.
- **Verification:**
  - `npm run typecheck` + `npm run build`: exited 0.
  - `npm test`: verified passing.

---

## Bugfix — Remove Unsupported `languageCodes` from Gemini Developer API Config (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/voice/gemini-live.ts`](../src/voice/gemini-live.ts) — Reverted `inputAudioTranscription` and `outputAudioTranscription` to `{}` (kept `speechConfig: { languageCode: 'en-US' }`, English-only prompt rule, and `isEnglishAscii()` validator).
  - [`../tests/gemini-live.test.ts`](../tests/gemini-live.test.ts) — Updated config assertions for `inputAudioTranscription`/`outputAudioTranscription` (`{}`) and `speechConfig.languageCode` (`'en-US'`).
- **Verification:**
  - `npm run typecheck`, `npm run build`, and `npm test`: verified passing.

---

## Bugfix — Deduplicate Tool Responses & Assistant Transcripts (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/types.ts`](../src/types.ts), [`../src/voice/gemini-live.ts`](../src/voice/gemini-live.ts), [`../src/session.ts`](../src/session.ts) — Replaced per-call `tool_call` emission with batched `tool_calls` so multi-call turns send one combined `sendToolResponses()` call; removed premature `generationComplete` transcript finalization and deduplicated repeated final transcription payloads.
  - [`../src/public/app.js`](../src/public/app.js) — Deduplicated repeated final text against the current/previous same-role bubble.
  - [`../src/voice/prompt.ts`](../src/voice/prompt.ts), [`docs/SPEC.md`](SPEC.md) — Updated Rule 3 to batch all fields spoken in one turn into a single `update_contact_fields` call.
  - [`../tests/gemini-live.test.ts`](../tests/gemini-live.test.ts), [`../tests/server.test.ts`](../tests/server.test.ts) — Added batched `tool_calls` and transcript deduplication tests.
- **Verification:**
  - `npm run typecheck`, `npm run build`, `node --check src/public/app.js`, and `npm test`: verified passing.

---

## Navigation Flow Update — Contacts List → Create Contact (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/types.ts`](../src/types.ts), [`../src/crm/selectors.ts`](../src/crm/selectors.ts), [`../src/crm/browser.ts`](../src/crm/browser.ts), [`../src/crm/actions.ts`](../src/crm/actions.ts) — Added `'Contact/list'` view, verified live selectors (`li[data-name="Contact"] a`, `a[data-name="create"][data-action="create"]`), `ensureContactsListView()`, `navigate_to_contacts_list` action, and two-step visible click-through inside `ensureCreateContactView()`.
  - [`../src/voice/prompt.ts`](../src/voice/prompt.ts), [`docs/SPEC.md`](SPEC.md) — Added `navigate_to_contacts_list` declaration and updated Rule 2 guided navigation instructions.
  - [`../tests/actions.test.ts`](../tests/actions.test.ts), [`../tests/prompt.test.ts`](../tests/prompt.test.ts), [`../tests/server.test.ts`](../tests/server.test.ts), [`../scripts/smoke-crm.ts`](../scripts/smoke-crm.ts) — Added unit tests for `navigate_to_contacts_list` and 6-tool schema check, plus live `smoke` verification of `Contact/list` -> `Contact/create`.
- **Verification:**
  - `npm run typecheck`, `npm run build`, `npm test`, and `npm run smoke`: verified passing.

---

## Feature Update — Additional Email (`+`) & Remove Email (`×`) (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/types.ts`](../src/types.ts), [`../src/crm/selectors.ts`](../src/crm/selectors.ts), [`../src/utils/validation.ts`](../src/utils/validation.ts) — Extended `FormState` with `additionalEmails: string[]`, added `addEmailButton`/`removeEmailButton`/`emailInputs` selectors, and added `validateAddEmailArgs` / `validateRemoveEmailArgs`.
  - [`../src/crm/browser.ts`](../src/crm/browser.ts) — Added `index` targeting to `animateCursorToSelector`, updated `readFormState()` for multi-email create/edit/view rows, and implemented `addAdditionalEmail()` and `removeEmail()`.
  - [`../src/crm/actions.ts`](../src/crm/actions.ts), [`../src/voice/prompt.ts`](../src/voice/prompt.ts), [`../src/public/app.js`](../src/public/app.js), [`docs/SPEC.md`](SPEC.md) — Added `add_additional_email` & `remove_email` tools, updated Rule 3, and displayed combined emails in the Live Inspector `email` slot pill.
  - [`../tests/validation.test.ts`](../tests/validation.test.ts), [`../tests/actions.test.ts`](../tests/actions.test.ts), [`../tests/prompt.test.ts`](../tests/prompt.test.ts), [`../tests/server.test.ts`](../tests/server.test.ts), [`../scripts/smoke-crm.ts`](../scripts/smoke-crm.ts) — Added unit tests and live EspoCRM `+` / `×` verification.
- **Verification:**
  - `npm run typecheck`, `npm run build`, `node --check src/public/app.js`, `npm test`, and `npm run smoke`: verified passing.

---

## Bugfix — Non-English ASR Filtering & Multi-Layer Response Deduplication (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/utils/validation.ts`](../src/utils/validation.ts) — Normalized typographic ellipsis (`\u2026`) to ASCII `...` in `sanitizeEnglishPunctuation()`.
  - [`../src/voice/gemini-live.ts`](../src/voice/gemini-live.ts) — Sanitized `inputTranscription`/`outputTranscription` chunks, filtered non-ASCII/Cyrillic ASR hallucinations before emitting `transcript` events, tracked `lastFinalizedAssistantText` (cleared on user turns/barge-in), and suppressed back-to-back duplicate assistant transcript emissions.
  - [`../src/session.ts`](../src/session.ts) — Added `inFlightToolBatches` + `pendingToolResponses` coalescing (with `try/finally` accounting and `cancelledToolIds` exclusion) so overlapping `toolCall` messages flush in a single `sendToolResponses()` call.
  - [`../src/public/app.js`](../src/public/app.js) — Added `finalizeTranscriptBubble(role)` to drop empty bubbles and remove streaming duplicate same-role bubbles on finalization (`isFinal`, role switch, `tool_event`, `interrupt`).
  - [`../src/crm/browser.ts`](../src/crm/browser.ts) — Made `addAdditionalEmail()` case-insensitively idempotent when the requested email already exists in the form rows.
  - [`../src/voice/prompt.ts`](../src/voice/prompt.ts) — Reinforced Rule 1 to never repeat the same confirmation twice in a row.
  - [`../tests/validation.test.ts`](../tests/validation.test.ts), [`../tests/gemini-live.test.ts`](../tests/gemini-live.test.ts), [`../tests/session.test.ts`](../tests/session.test.ts) — Added unit tests covering ellipsis sanitization, Cyrillic ASR suppression, cross-turn assistant deduplication, and overlapping `tool_calls` coalescing with cancellation filtering.
- **Verification:**
  - `npm run typecheck` (`tsc --noEmit`), `npm run build` (`tsc`), and `node --check src/public/app.js`: exited `0`.
  - `npm test` (`tsx --test tests/*.test.ts`): **39/39 tests passed** (13 suites, 0 failures).

---

## Bugfix — Lock `USER` Voice Transcript to `en-US` via Browser `SpeechRecognition` (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/public/app.js`](../src/public/app.js) — Added `SpeechRecognition` / `webkitSpeechRecognition` (`lang = 'en-US'`, `continuous = true`, `interimResults = true`) integrated with `startMic`, `stopMic`, and `toggleMute`; suppressed Gemini's multilingual server `inputTranscription` for voice turns while `browserSttActive` is true (preserving server echoes for `pendingTypedTexts`), added speaker-echo suppression (`isAssistantEcho`) during active playback, and automatically fell back to server `inputTranscription` if `SpeechRecognition` is unsupported or errors out.
- **Verification:**
  - `node --check src/public/app.js`, `npm run typecheck`, and `npm run build`: exited `0`.
  - `npm test` (`tsx --test tests/*.test.ts`): **39/39 tests passed** (13 suites, 0 failures).

---

## Documentation Update — Full-Coverage Evaluator Test Script in `README.md` (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../README.md`](../README.md) — Rewrote the Evaluator Test Script section (`Evaluator Test Script (Full Coverage)`) to cover all 8 CRM tools (`navigate_to_contacts_list`, `navigate_to_create_contact`, `update_contact_fields`, `add_additional_email`, `remove_email`, `save_contact`, `cancel_contact`, `add_stream_note`), phonetic/spelled/phone normalization, animated cursor + ripple highlights, form questions & validation errors, duplicate warnings & `forceDuplicate`, post-save in-place edits, barge-in & off-topic/out-of-scope tangents, mute/text fallback/English-only guard, reconnect/teardown, and CLI verification commands.
- **Verification:**
  - Re-read [`../README.md`](../README.md) to verify formatting, accurate selector/tool names, and consistency with `docs/SPEC.md` and `src/`.

---

## UI Layout Update — Move Sidebar & Chat to Right Side (2026-11-26)
- **Status:** Done
- **Files Changed:**
  - [`../src/public/index.html`](../src/public/index.html) — Reordered `.app-shell` children so `<main class="viewport">` (EspoCRM canvas) renders on the left and `<aside class="sidebar">` (controls, Live Inspector, tool log, and chat transcript) renders on the right.
  - [`../src/public/styles.css`](../src/public/styles.css) — Switched `.sidebar` divider from `border-right` to `border-left`.
- **Verification:**
  - `npm test` (`tsx --test tests/*.test.ts`): verified passing after layout change.

---

<!-- Template for subsequent steps:
## Step N — <Title> (YYYY-MM-DD)
- **Status:** Done | Blocked
- **Files Changed:**
  - ...
- **What Was Done:**
  - ...
- **Verification:**
  - Command(s) run and exact observed result.
-->
