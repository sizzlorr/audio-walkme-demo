# AGENT.md — Engineering Standards for `contacts-walker-ai`

## 1. Project Overview & Source of Truth
`contacts-walker-ai` is a real-time, voice-driven browser agent that operates EspoCRM's public demo (`https://demo.us.espocrm.com/`) end-to-end for the **Create a Contact** workflow.

- **Stack:** Node.js 22+ (ESM TypeScript), Express + `ws`, Google Gemini Live API (`gemini-3.8-live` via `@google/genai`), Playwright (`chromium`) + CDP screencast, and a zero-build Vanilla HTML/CSS/JS frontend (`AudioWorklet` + `<canvas>`).
- **Authoritative Spec:** [`docs/SPEC.md`](docs/SPEC.md) defines the architecture, DOM selectors, tool schemas, WebSocket protocol, system prompt, and acceptance criteria. Keep code and spec aligned.

---

## 2. Core Engineering Pillars

### Secure
- **Local-Only Bind by Default:** Bind HTTP/WebSocket servers to `127.0.0.1` (`HOST=127.0.0.1`). Never default to `0.0.0.0` for an unauthenticated server controlling a live browser.
- **Server-Side Secrets Only:** Store `GEMINI_API_KEY` exclusively in `.env` (gitignored). Never expose API keys or raw credentials in client bundles, logs, or WebSocket telemetry.
- **WebSocket Origin Validation:** Verify the HTTP `Origin` header during WebSocket upgrade and accept only local origins (`localhost` / `127.0.0.1` matching the active port) to prevent cross-site WebSocket hijacking (CSWSH).
- **Strict Input & Tool Validation:** Validate every incoming WebSocket JSON message and LLM tool argument against explicit allowlists (known field keys, string/boolean types, sensible length caps). Reject malformed payloads cleanly without crashing the session.
- **No Code/Selector Injection:** Never interpolate untrusted user speech or LLM outputs into `page.evaluate()` JS strings or CSS selectors. Always pass values as structured Playwright arguments.
- **Navigation & PII Boundaries:** Restrict Playwright navigation strictly to `https://demo.us.espocrm.com/*`. Because the demo instance is public, use synthetic test data only and surface a clear no-PII warning in UI and docs.

### Scalable
- **Per-Session Isolation (No Global Singletons):** Encapsulate the Playwright `BrowserContext`/`Page`, CDP session, Gemini Live connection, and action mutex inside a `Session` class managed by a `SessionManager` (with configurable `MAX_SESSIONS`, defaulting to `1` locally). Multi-user scaling must not require rewriting core logic.
- **Shared Browser, Isolated Contexts & Deterministic Teardown:** Reuse a single Chromium process with isolated per-session `BrowserContext`s (or clean single-browser ownership locally). Pair every session with an `AbortController` and `dispose()` hook triggered on WebSocket `close`, fatal error, or idle timeout so zero Chromium contexts, timers, or Gemini sockets leak.
- **Non-Blocking Media Transport:** Separate `/ws/voice` and `/ws/screen` (or use 1-byte tagged binary frames: `0x01` PCM, `0x02` JPEG). Stream raw binary without base64 bloat, send `Page.screencastFrameAck({ sessionId })` on every frame, and drop outbound screencast frames if `ws.bufferedAmount` exceeds `256 KB` so video never starves live audio.
- **Serialized DOM Execution & Cancellation:** Guard all Playwright operations per session with an async mutex/queue so concurrent tool calls never race. Honor Gemini Live `toolCallCancellation` immediately—abort pending field writes, emit `cancelled` telemetry, and never send a `toolResponse` for a cancelled `callId`.

### Testable
- **Pure Core Modules:** Keep `src/crm/normalizer.ts`, `src/voice/prompt.ts`, WebSocket frame/message parsers, and queue/state helpers pure and side-effect-free so unit tests run in milliseconds with zero network or browser dependencies.
- **Dependency Injection at Boundaries:** Program `actions.ts` and `server.ts` against thin interfaces (`CrmController`, `VoiceSession`) rather than concrete Playwright/SDK instances, enabling deterministic tests for barge-in, `toolCallCancellation`, duplicate modals, validation errors, and reconnects.
- **Node 22 Built-In Test Runner:** Write unit and integration tests using `node:test` and `node:assert/strict` (no Jest, Vitest, or Mocha).
- **Live Selector Smoke Test:** Maintain `scripts/smoke-crm.ts` to verify all EspoCRM Backbone.js selectors, login idempotency, save outcomes, and Stream notes directly against `https://demo.us.espocrm.com/`.
- **Text-Chat Fallback:** Keep the sidebar text input wired to Gemini Live `clientContent` so full end-to-end tool and UI flows can be tested deterministically without a microphone.

### Lightweight
- **Zero-Build Frontend:** Use plain HTML, CSS, ES modules, Web Audio API (`AudioWorklet`), and `<canvas>` in `src/public/`. Do not add React, Vite, Webpack, Tailwind, or frontend bundlers.
- **Strict Dependency Budget:** Keep runtime dependencies limited to `express`, `ws`, `dotenv`, `@google/genai`, and `playwright` (dev: `typescript`, `tsx`, `@types/*`). Prefer Node 22 built-ins (`node:test`, `node:crypto`, `fetch`, `AbortController`) over utility libraries (`lodash`, `axios`, `uuid`, `zod`, etc.).
- **Lean Runtime Footprint:** Resample mic capture dynamically inside `pcm-processor.js` and buffer into `40–100 ms` chunks (`640–1600` Int16 samples at `16 kHz`) to avoid WebSocket packet storms; cap CDP screencast frames (`maxWidth: 1280`, `quality: 75`); avoid databases, ORMs, or premature abstractions.

---

## 3. Standard Commands & Guardrails

### Commands
- `npm run dev` — Run `src/server.ts` locally via `tsx`.
- `npm run build` — Compile TypeScript (`tsc`) to `dist/` and ensure `public/` assets resolve in production.
- `npm start` — Run compiled `dist/server.js` with Node 22+.
- `npm test` — Run fast unit tests (`node --test`).
- `npm run smoke` — Run live Playwright selector verification (`tsx scripts/smoke-crm.ts`).
- `npx tsc --noEmit` — Type-check without emitting files.

### Never Do
- Never commit `.env` or hardcode `GEMINI_API_KEY` anywhere in source or tests.
- Never use `page.waitForNavigation()` for EspoCRM Backbone.js hash route transitions; always wait on target DOM selectors.
- Never omit `Page.screencastFrameAck` on CDP `Page.screencastFrame` events.
- Never rely on a cached `formState` instead of reading live DOM values after tool actions.
- Never send a `toolResponse` for a cancelled `callId`.
- Never add new npm dependencies without explicit justification against the Lightweight pillar.

### Definition of Done
Before marking any task complete:
1. `npx tsc --noEmit` and `npm run build` pass with zero errors.
2. `npm test` passes with deterministic coverage for changed logic.
3. No unguarded secrets, un-disposed sessions/browsers, or unvalidated WS/tool inputs remain.
4. For CRM/UI changes, `npm run smoke` (and static serving via `npm start` when applicable) is verified against `docs/SPEC.md`.
