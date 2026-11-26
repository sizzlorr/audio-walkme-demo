# Implementation Log

High-level milestone summary for `contacts-walker-ai` (see [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) and [`SPEC.md`](SPEC.md)).

---

## 1. Foundation & Tooling
- Pinned Node `22` ([`.nvmrc`](../.nvmrc)), ignored build/secret/IDE artifacts ([`.gitignore`](../.gitignore)), and provided [`.env.example`](../.env.example).
- Configured ESM TypeScript `6.0.3` ([`package.json`](../package.json), [`tsconfig.json`](../tsconfig.json)) with `"target": "ES2024"`, `"module": "NodeNext"`, `strict`, `verbatimModuleSyntax`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`, and `"types": ["node"]`.
- Minimal dependency footprint: `@google/genai`, `playwright`, `express`, `ws`, `dotenv`, `tsx`, `typescript`.

## 2. CRM Automation & Live DOM Verification
- Verified live `demo.us.espocrm.com` Backbone.js SPA selectors in [`../src/crm/selectors.ts`](../src/crm/selectors.ts) and automated end-to-end verification in [`../scripts/smoke-crm.ts`](../scripts/smoke-crm.ts).
- Built pure, idempotent spoken email, spelled-letter name (3+ tokens), and phone normalizers in [`../src/crm/normalizer.ts`](../src/crm/normalizer.ts).
- Built [`../src/crm/browser.ts`](../src/crm/browser.ts) (`PlaywrightCrmController` with `[Symbol.asyncDispose]`, isolated `BrowserContext`, eager login inside `startScreencast()`, CDP screencast + immediate ACK, live DOM `readFormState()`, and `Promise.race` save/duplicate/validation detection).
- Built [`../src/crm/actions.ts`](../src/crm/actions.ts) (`CrmActionRunner`), [`../src/utils/mutex.ts`](../src/utils/mutex.ts) (`AsyncMutex` with `AbortSignal` queue cancellation), and [`../src/utils/validation.ts`](../src/utils/validation.ts) (allowlist + English ASCII validators).

## 3. Full Contact Workflow & Visual Virtual Cursor
- Covered all 8 CRM tools in [`../src/crm/actions.ts`](../src/crm/actions.ts) and [`../src/voice/prompt.ts`](../src/voice/prompt.ts): `navigate_to_contacts_list`, `navigate_to_create_contact`, `update_contact_fields`, `add_additional_email`, `remove_email`, `save_contact`, `cancel_contact`, and `add_stream_note`.
- Added post-save in-place editing (`#Contact/edit/<id>`), two-step navigation (`#Contact` → `#Contact/create`), multi-email `+`/`×` row handling, and anti-hallucination prompt rules.
- Added themed virtual cursor glide + click ripple + field highlighting in [`../src/crm/cursor.ts`](../src/crm/cursor.ts) (`420ms` glide → click ripple + highlight → `220ms` settle → field fill).

## 4. Gemini Live Bridge & Session Orchestration
- Implemented [`../src/voice/gemini-live.ts`](../src/voice/gemini-live.ts) (`gemini-3.8-live`, `Modality.AUDIO`, `speechConfig: { languageCode: 'en-US' }`, TTFA & barge-in metrics, `toolCallCancellation` suppression, non-ASCII ASR filtering, and cross-turn transcript dedupe).
- Implemented [`../src/session.ts`](../src/session.ts) and [`../src/server.ts`](../src/server.ts): `127.0.0.1` Express + WebSocket bridge separating `/ws/voice` and `/ws/screen`, `Origin` 403 validation, `MAX_SESSIONS` cap, `256 KB` screencast backpressure drop, cached frame replay, and overlapping `tool_calls` coalescing.

## 5. Frontend, Web Audio & Dual UI Themes
- Built zero-build UI ([`../src/public/index.html`](../src/public/index.html), [`../src/public/styles.css`](../src/public/styles.css), [`../src/public/app.js`](../src/public/app.js), [`../src/public/pcm-processor.js`](../src/public/pcm-processor.js)) with `AudioWorklet` dynamic resampling (`16 kHz` Int16 PCM in `60 ms` chunks with WebRTC AEC), interruptible `24 kHz` playback, right-side Live Inspector, and text fallback.
- Locked `USER` voice transcripts to `en-US` via browser `SpeechRecognition` (with speaker-echo suppression and automatic server `inputTranscription` fallback) and added streaming bubble deduplication.
- Set an **Industrial Loft** theme as default with an unlockable **Classic LEGO + Pixel-Art** theme (plus synced virtual cursor styling) behind a floating bottom-left LEGO brick switcher persisted in `localStorage`.

## 6. Code/Test Cleanup & Documentation
- Removed unused interfaces/exports (`NavigateResult`, `UpdateFieldsResult`, `ToolStatus` alias, `RawContactFields`, `ESPO_CREATE_CONTACT_URL`, `.brand-row`) and consolidated tests into 6 high-signal suites: `normalizer`, `validation`, `mutex`, `actions`, `gemini-live`, and `server`.
- Rewrote [`../README.md`](../README.md) with architecture docs and a 12-scenario full-coverage evaluator test script.

## 7. Cloud Run Deployment Readiness
- Added HTTPS reverse-proxy `Origin` support (`ALLOWED_ORIGINS` / same-host HTTPS) and optional `DEMO_PASSWORD` constant-time HTTP Basic Auth on UI + WS endpoints (leaving `/api/health` open) in [`../src/utils/validation.ts`](../src/utils/validation.ts) and [`../src/server.ts`](../src/server.ts).
- Added container Chromium flags (`CHROMIUM_NO_SANDBOX=true`) in [`../src/crm/browser.ts`](../src/crm/browser.ts), [`../Dockerfile`](../Dockerfile), [`../.dockerignore`](../.dockerignore), and Cloud Run instructions in [`../README.md`](../README.md).

## Current Verification Status
- `npm run typecheck`, `npm run build`, and `node --check src/public/app.js`: exited `0`.
- `npm test` (`tsx --test tests/*.test.ts`): **34/34 tests passed** (10 suites, 0 failures).
- `npm run smoke`: verified live against `https://demo.us.espocrm.com/` (Contacts list navigation, cancel, multi-email `+`/`×`, save, Stream post, and CDP frames).
