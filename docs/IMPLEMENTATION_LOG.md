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
- Built [`../src/crm/browser.ts`](../src/crm/browser.ts) (`PlaywrightCrmController` with `[Symbol.asyncDispose]`, isolated `BrowserContext`, eager login inside `startScreencast()`, CDP screencast + immediate ACK, and `Promise.race` save/duplicate/validation detection), backed by modular [`../src/crm/cursor-overlay.ts`](../src/crm/cursor-overlay.ts), [`../src/crm/form-reader.ts`](../src/crm/form-reader.ts), [`../src/crm/form-helpers.ts`](../src/crm/form-helpers.ts), [`../src/crm/phones.ts`](../src/crm/phones.ts), and [`../src/crm/accounts.ts`](../src/crm/accounts.ts).
- Built [`../src/crm/actions.ts`](../src/crm/actions.ts) (`CrmActionRunner` handler map), [`../src/utils/mutex.ts`](../src/utils/mutex.ts) (`AsyncMutex` with `AbortSignal` queue cancellation), [`../src/utils/security.ts`](../src/utils/security.ts) (ASCII, Origin, URL, Basic Auth, and WS message guards), and [`../src/utils/validation.ts`](../src/utils/validation.ts) (deduplicated CRM tool argument validators).

## 3. Full Contact Workflow & Visual Virtual Cursor
- Covered all 16 CRM tools in [`../src/crm/actions.ts`](../src/crm/actions.ts) and [`../src/voice/prompt.ts`](../src/voice/prompt.ts): `navigate_to_contacts_list`, `navigate_to_create_contact`, `update_contact_fields` (including `salutationName` Selectize prefix: `Mr.`, `Ms.`, `Mrs.`, `Dr.`, or `""`, and primary `phoneType`: `Mobile`, `Office`, `Home`, `Fax`, `Other`), `browse_accounts`, `close_accounts_modal`, `select_accounts`, `set_account_title`, `remove_account`, `add_additional_email`, `remove_email`, `add_additional_phone`, `set_phone_type`, `remove_phone`, `save_contact`, `cancel_contact`, and `add_stream_note`.
- Added post-save in-place editing (`#Contact/edit/<id>`), two-step navigation (`#Contact` → `#Contact/create`), multi-email `+`/`×` row handling, multi-phone `+`/`×` + Selectize type handling, and anti-hallucination prompt rules.
- Added themed virtual cursor glide + click ripple + field highlighting in [`../src/crm/cursor.ts`](../src/crm/cursor.ts) (`420ms` glide → click ripple + highlight → `220ms` settle → field fill).

## 4. Gemini Live Bridge & Session Orchestration
- Implemented [`../src/voice/gemini-live.ts`](../src/voice/gemini-live.ts) (`gemini-3.8-live`, `Modality.AUDIO`, `speechConfig: { languageCode: 'en-US' }`, TTFA & barge-in metrics, `toolCallCancellation` suppression, non-ASCII ASR filtering, and cross-turn transcript dedupe).
- Implemented [`../src/session.ts`](../src/session.ts) and [`../src/server.ts`](../src/server.ts): `127.0.0.1` Express + WebSocket bridge separating `/ws/voice` and `/ws/screen`, `Origin` 403 validation, `MAX_SESSIONS` cap, `256 KB` screencast backpressure drop, cached frame replay, and overlapping `tool_calls` coalescing.

## 5. Frontend, Web Audio & Dual UI Themes
- Built zero-build modular ES frontend ([`../src/public/index.html`](../src/public/index.html), [`../src/public/styles.css`](../src/public/styles.css), [`../src/public/app.js`](../src/public/app.js), [`../src/public/audio.js`](../src/public/audio.js), [`../src/public/speech-stt.js`](../src/public/speech-stt.js), [`../src/public/transcript.js`](../src/public/transcript.js), [`../src/public/theme.js`](../src/public/theme.js), [`../src/public/pcm-processor.js`](../src/public/pcm-processor.js)) with `AudioWorklet` dynamic resampling (`16 kHz` Int16 PCM in `60 ms` chunks with WebRTC AEC), interruptible `24 kHz` playback, right-side Live Inspector, and text fallback.
- Locked `USER` voice transcripts to `en-US` via browser `SpeechRecognition` (with speaker-echo suppression and automatic server `inputTranscription` fallback) and added streaming bubble deduplication.
- Set an **Industrial Loft** theme as default with an unlockable **Classic LEGO + Pixel-Art** theme (plus synced virtual cursor styling) behind a floating bottom-left LEGO brick switcher persisted in `localStorage`.

## 6. Code/Test Cleanup & Documentation
- Removed unused interfaces/exports (`NavigateResult`, `UpdateFieldsResult`, `ToolStatus` alias, `RawContactFields`, `ESPO_CREATE_CONTACT_URL`, `.brand-row`) and consolidated tests into 6 high-signal suites: `normalizer`, `validation`, `mutex`, `actions`, `gemini-live`, and `server`.
- Rewrote [`../README.md`](../README.md) with architecture docs and a 12-scenario full-coverage evaluator test script.

## 7. Cloud Run Deployment Readiness
- Added HTTPS reverse-proxy `Origin` support (`ALLOWED_ORIGINS` / same-host HTTPS) and optional `DEMO_PASSWORD` constant-time HTTP Basic Auth on UI + WS endpoints (leaving `/api/health` open) in [`../src/utils/validation.ts`](../src/utils/validation.ts) and [`../src/server.ts`](../src/server.ts).
- Added container Chromium flags (`CHROMIUM_NO_SANDBOX=true`) in [`../src/crm/browser.ts`](../src/crm/browser.ts), [`../Dockerfile`](../Dockerfile), [`../.dockerignore`](../.dockerignore), and Cloud Run instructions in [`../README.md`](../README.md).

## Current Verification Status
- `npm run typecheck`, `npm run build`, and `node --check` on all frontend `.js` modules: exited `0`.
- `npm test` (`tsx --test tests/*.test.ts`): **38/38 tests passed** (11 suites, 0 failures; including `isAssistantEcho` echo-filter and multi-account coverage).
- `npm run smoke`: verified live against `https://demo.us.espocrm.com/` (Contacts list navigation, cancel, `salutationName: "Dr."` + 5-field fill, multi-email `+`/`×`, multi-account browse/select/remove, save, Stream post, and `1077` CDP frames).
