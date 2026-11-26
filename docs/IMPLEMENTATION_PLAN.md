# Implementation Plan: `contacts-walker-ai`

**Sources of Truth:** [`docs/SPEC.md`](SPEC.md) · [`AGENT.md`](../AGENT.md)  
**Logging Protocol:** After completing **each step**, record what was built and verification outputs in [`IMPLEMENTATION_LOG.md`](IMPLEMENTATION_LOG.md), and append any suggestions, concerns, trade-offs, or improvement ideas in [`DEVELOPER_LOG.md`](DEVELOPER_LOG.md).

---

### Step 1 — Repo Foundation & Tooling Hygiene
* **Scope:** Update `.gitignore` (add `.env`, `/dist`), add `.nvmrc` (`22`), create `.env.example` (`GEMINI_API_KEY=`, `PORT=3000`, `HOST=127.0.0.1`, `HEADLESS=true`, `MAX_SESSIONS=1`), update `package.json` (`"type": "module"`, `"main": "dist/server.js"`, scripts, strict runtime/dev dependencies), update `tsconfig.json` (`target: "ES2022"`, `module: "NodeNext"`, `moduleResolution: "NodeNext"`), and remove placeholder `src/index.ts`.
* **Verify:** Run `npm install` and `npx tsc --noEmit` under Node 22.

### Step 2 — Pure Normalizer & Unit Tests
* **Scope:** Implement `src/crm/normalizer.ts` (idempotent email, spelled-letter name collapsing for 3+ consecutive single-letter tokens, and phone normalization) and `tests/normalizer.test.ts` using `node:test` + `node:assert/strict`.
* **Verify:** Run `npm test`.

### Step 3 — Core Types, Validators & Action Mutex
* **Scope:** Create `src/types.ts` (`FormState`, WebSocket event contracts, `CrmController` and `VoiceSession` boundary interfaces), `src/utils/validation.ts` (strict allowlisted WS & tool payload validators with length/type caps), and `src/utils/mutex.ts` (per-session serialized async mutex with `AbortSignal`/cancellation support). Add `tests/validation.test.ts` and `tests/mutex.test.ts`.
* **Verify:** Run `npx tsc --noEmit` and `npm test`.

### Step 4 — EspoCRM Selectors & Live Selector Smoke Test
* **Scope:** Create `src/crm/selectors.ts` (EspoCRM Backbone.js SPA selectors and fallback chains from [`docs/SPEC.md`](SPEC.md)) and `scripts/smoke-crm.ts` (non-PII synthetic contact creation, duplicate-modal check, save verification, and Stream post against `https://demo.us.espocrm.com/`).
* **Verify:** Run `npm run smoke` and confirm all selectors resolve live.

### Step 5 — Playwright Browser Controller & CDP Screencast
* **Scope:** Implement `src/crm/browser.ts` (`PlaywrightCrmController`): isolated `BrowserContext`, idempotent `ensureLoggedIn()`, strict `demo.us.espocrm.com` URL guard, CDP `Page.startScreencast` + mandatory `Page.screencastFrameAck`, batched CSS-class highlighting via structured `page.evaluate` arguments, Backbone `input`/`change`/`blur` dispatching, live DOM `readFormState()`, and deterministic `dispose()`.
* **Verify:** Run `npx tsc --noEmit` and re-run `npm run smoke` routed through `PlaywrightCrmController`.

### Step 6 — CRM Tool Actions & Mocked Unit Tests
* **Scope:** Implement `src/crm/actions.ts` for the 4 tools (`navigate_to_create_contact`, `update_contact_fields`, `save_contact`, `add_stream_note`) using injected `CrmController` + per-session mutex: clearing fields via `""`, dismissing open `.modal-dialog` before edits, post-save in-place edit (`button[data-action="edit"]`) instead of creating duplicates, direct modal save when `forceDuplicate: true`, `Promise.race` save outcomes, and cancellation handling. Add `tests/actions.test.ts`.
* **Verify:** Run `npm test`.

### Step 7 — Agent System Prompt & Tool Declarations
* **Scope:** Implement `src/voice/prompt.ts` containing Behavior Rules 1–6 and Gemini JSON tool declarations aligned with `src/crm/actions.ts`. Add schema-alignment checks in `tests/prompt.test.ts`.
* **Verify:** Run `npm test` and `npx tsc --noEmit`.

### Step 8 — Gemini Live Session Adapter
* **Scope:** Implement `src/voice/gemini-live.ts` (`VoiceSession` adapter for `@google/genai` `gemini-3.8-live`): bidirectional audio streaming, `inputAudioTranscription`/`outputAudioTranscription`, `serverContent.interrupted`, `toolCall` + `toolCallCancellation` (never sending `toolResponse` for cancelled `callId`s), `clientContent` text fallback, `ttfaMs` tracking, and `dispose()`. Add mocked tests in `tests/gemini-live.test.ts`.
* **Verify:** Run `npm test` and `npx tsc --noEmit`.

### Step 9 — Session Manager & Express/WS Bridge Server
* **Scope:** Implement `src/session.ts` (`Session` + `SessionManager` with `MAX_SESSIONS`, `AbortController`, idle/close deterministic teardown) and `src/server.ts` (`127.0.0.1` bind, WS `Origin` validation, `/ws/voice` + `/ws/screen` endpoints with `256 KB` `bufferedAmount` frame-drop backpressure, and production static-asset resolution for `src/public/`). Add `tests/server.test.ts`.
* **Verify:** Run `npm test`, `npm run build`, and verify `npm start` serves `index.html` without 404s.

### Step 10 — Frontend Shell, Live Canvas, Inspector & Text Fallback
* **Scope:** Build `src/public/index.html`, `src/public/styles.css`, and `src/public/app.js` (Part 1): 360px sidebar + fluid CRM `<canvas>`, `/ws/screen` binary JPEG rendering, URL header bar, connection/error/reconnect banner, no-PII warning, Live Inspector (slots, tool log, `ttfaMs` & barge-in counters, transcript), and text-chat fallback input wired to `clientContent`.
* **Verify:** Run full E2E Create Contact flow (navigation, update/clear, duplicate/save, Stream note) via the text-chat fallback.

### Step 11 — Frontend AudioWorklet Capture & Interruptible Playback
* **Scope:** Implement `src/public/pcm-processor.js` (dynamic resampling from native `sampleRate` to `16 kHz` Int16 PCM buffered into `40–100 ms` chunks) and wire `app.js` (Part 2): `getUserMedia` with `echoCancellation`/`noiseSuppression`/`autoGainControl`, mic mute toggle + level meter, and `24 kHz` `AudioBufferSourceNode[]` queue with instant `source.stop()` + clear on `{ type: "interrupt" }`.
* **Verify:** Run live voice test including mid-sentence barge-in, field correction, and off-topic tangent recovery.

### Step 12 — README & Final Acceptance Verification
* **Scope:** Write `README.md` (setup, architecture overview, security & public-demo PII warning, 60-second evaluator test script).
* **Verify:** Run `npx tsc --noEmit && npm run build && npm test && npm run smoke` and verify all 4 acceptance criteria from [`docs/SPEC.md`](SPEC.md).

---

## Feature Extension: Animated Cursor + Click Ripple

### Step 13.1 — Pure Cursor Overlay Config & Coordinate Helper
* **Scope:** Create `src/crm/cursor.ts` (CSS constants, SVG path, `computeClickPoint` clamping) and unit tests in `tests/cursor.test.ts`.
* **Verify:** Run `npm run typecheck` and `tsx --test tests/cursor.test.ts`.

### Step 13.2 — Integrate Cursor Glide & Click Ripple in `PlaywrightCrmController`
* **Scope:** Update `src/crm/browser.ts` (`animateCursorToSelector` using structured `page.evaluate` arguments and `createElementNS`, with zero inner named functions) across field updates, Save, Cancel, Edit, and Stream actions.
* **Verify:** Run `npm run typecheck && npm run build` and `npm test`.

### Step 13.3 — Live Smoke Verification Against EspoCRM
* **Scope:** Run `npm run smoke` against `https://demo.us.espocrm.com/` to confirm the animated cursor and click ripple work smoothly end-to-end without intercepting clicks.
* **Verify:** Run `npm run smoke`.

### Step 13.4 — Documentation & Spec Sync
* **Scope:** Update `docs/SPEC.md` (Section 3 tree & Section 5.1 overlay behavior) and finalize `docs/IMPLEMENTATION_LOG.md` and `docs/DEVELOPER_LOG.md`.
* **Verify:** Re-read updated docs and check `git status --short`.
