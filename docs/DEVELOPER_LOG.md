# Developer Log

Key technical findings, trade-offs, and post-MVP improvement notes surfaced while building `contacts-walker-ai`.

---

## 1. Runtime & Toolchain Gotchas
- **Node 22 (`nvm`) & Sandbox Loopback:** Default shell runs `node v18.19.1`; always use Node `v22.22.3` (`~/.nvm/versions/node/v22.22.3/bin`). Integration tests binding `127.0.0.1` (`tests/server.test.ts`) require `BypassSandbox: true` (`EPERM` inside sandbox).
- **TypeScript 6.0.3 + ES2024:** TS 6 requires explicit `"types": ["node"]` in [`../tsconfig.json`](../tsconfig.json). Keep `"target": "ES2024"` because Node `22.22.3` lacks ES2025 runtime APIs (`Promise.try`, `RegExp.escape`).
- **`tsx`/esbuild `keepNames` in `page.evaluate()`:** Never declare named inner helper functions inside Playwright `page.evaluate()` callbacks — esbuild injects `__name(...)`, which throws `ReferenceError: __name is not defined` inside the page context.

## 2. EspoCRM Live DOM Quirks (`demo.us.espocrm.com`)
- **Form Fields & Composite Inputs:** Contact forms have no `title` input (capture spoken titles in `description`). `div[data-name="phoneNumber"]` renders a selectize type dropdown before `input.phone-number`, so target `.phone-number` explicitly.
- **Hidden Controls & Tab Panels:** On `#Contact`, `a[data-action="quickCreate"][href="#Contact/create"]` precedes the visible `a[data-name="create"][data-action="create"]` button. On `#Contact/view/<id>`, `.panel-stream` is tab-hidden until `button[data-tab="1"]` is clicked, and Post remains disabled until `input` fires.
- **Email `+` / `×` & Public Demo Hygiene:** `addEmailAddress` stays `.disabled` until row 0 has text; single-row removal clears row 0 (`""`) instead of deleting the only input. Keep all smoke/eval tests strictly synthetic (no PII).

## 3. Gemini Live, Audio & Concurrency Lessons
- **Gemini Developer API ASR Limitation:** `@google/genai` rejects `inputAudioTranscription.languageCodes` (`mldev` converter throws — Vertex AI only), causing multilingual server ASR guesses (`"Привет..."`, `"Kontaktliste"`). Solution: lock browser `SpeechRecognition` to `lang = 'en-US'` for UI user transcripts (with 4s post-playback fuzzy word-overlap `isAssistantEcho()` filtering + server fallback) and enforce `isEnglishAscii()` in [`../src/utils/validation.ts`](../src/utils/validation.ts).
- **Duplicate Turn Prevention:** Coalesce overlapping in-flight `tool_calls` batches into one `sendToolResponses()` in [`../src/session.ts`](../src/session.ts), deduplicate cross-turn `outputTranscription` in [`../src/voice/gemini-live.ts`](../src/voice/gemini-live.ts), deduplicate streaming bubbles on finalization in [`../src/public/app.js`](../src/public/app.js), and keep `addAdditionalEmail()` idempotent.
- **Abort-Safe FIFO Mutex:** Chaining `Promise.all([previous, currentDone])` in [`../src/utils/mutex.ts`](../src/utils/mutex.ts) ensures an aborted waiter never lets subsequent tasks overlap an active predecessor.
- **Transport & Audio Quality:** Splitting `/ws/voice` and `/ws/screen` with `256 KB` backpressure + mandatory CDP `Page.screencastFrameAck` prevents video bursts from starving audio; leaving capture `AudioContext` at hardware sample rate while resampling inside [`../src/public/pcm-processor.js`](../src/public/pcm-processor.js) preserves native WebRTC AEC.

## 4. Post-MVP Improvements
- **Deployment Hardening:** If exposing beyond `127.0.0.1`, add per-client WS auth tokens alongside `Origin` checks and pool pre-warmed `BrowserContext`s in `SessionManager`.
- **Vertex AI Option:** Switching `@google/genai` to `vertexai: true` unlocks server-side `inputAudioTranscription.languageCodes: ['en-US']` for browsers without Web Speech API support.
