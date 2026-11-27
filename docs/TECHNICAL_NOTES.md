# Technical Notes — `contacts-walker-ai`

Technical reference for reviewers and evaluators testing the live **EspoCRM Voice-Driven Browser Agent** demo (`https://demo.us.espocrm.com/`).

> **Public Demo Reminder:** `demo.us.espocrm.com` is a shared public EspoCRM sandbox. Use **synthetic test data only** (no real PII).

---

## Quick Demo Scope & Happy Path

* **Covered Fields:** `salutationName` (`Mr.`, `Ms.`, `Mrs.`, `Dr.`), `firstName`, `lastName` *(required to save)*, `accounts` + `accountTitles` (multiple linked Accounts via modal + per-account Title), `email` + `additionalEmails` (multiple `+` / `×` rows), `phone` + `phoneType` + `additionalPhones` (`Mobile`, `Office`, `Home`, `Fax`, `Other` with multiple `+` / `×` rows), `description` *(general notes)*.
* **Covered Actions:**
  * Navigate to **Contacts** list (`#Contact`) and open **Create Contact** (`#Contact/create`).
  * Fill, update, spell out, or clear (`""`) any field in a batch, and answer questions about form state.
  * Browse/search the **Select · Accounts** popup (`browse_accounts`), close it cleanly without discarding the form (`close_accounts_modal`), link one or more Accounts (`select_accounts`), add/change/remove each account's Title (`set_account_title`), and unlink Accounts (`remove_account`).
  * Add extra email rows (`+`) and remove emails by address or row number (`×`).
  * Set phone type (`Mobile`, `Office`, `Home`, `Fax`, `Other`), add extra phone rows (`+`), update any row's type (`set_phone_type`), and remove phones (`×`).
  * Handle mid-speech **barge-in** corrections and off-topic/out-of-scope questions without losing draft state.
  * **Save** Contact (with EspoCRM validation + duplicate-warning confirmation), **Cancel** draft, edit saved records in place (`#Contact/edit/<id>`), and post **Stream** follow-up notes (`#Contact/view/<id>`).
  * **UI Extras:** Text fallback input, mic mute toggle, Live Inspector telemetry, and bottom-left LEGO brick theme switcher.
* **5-Step Happy Path (~60 seconds — click *Start Voice Session* first):**
  1. Say: *"Go to the contacts list."* → opens `#Contact`.
  2. Say: *"Create a new contact."* → clicks **Create Contact** (`#Contact/create`).
  3. Say: *"First name Sarah, last name J-E-N-K-I-N-S-O-N, email sarah at acme dot io, office phone 415 555 0192, description VP of Engineering."* → normalizes & fills all fields with animated cursor.
  4. Say: *"Add a home phone 415 555 0188, then add another email sarah dot alt at acme dot io."* → tests multi-phone (`+`/type) & `+` email rows *(or interrupt mid-sentence to change a field / ask a quick off-topic question)*.
  5. Say: *"Save it."* *(confirm *"Save anyway"* if flagged as duplicate)* → *"Add a stream note: Intro call scheduled for Monday."* → saves `#Contact/view/<id>` and posts Stream note.

---

## 1. Technology Stack

| Layer | Choices & Rationale | Key Files |
| :--- | :--- | :--- |
| **Runtime & Language** | Node.js 22+ (ESM) + TypeScript `6.0.3` (`ES2024`, `NodeNext`, `strict`, `verbatimModuleSyntax`, `noUncheckedIndexedAccess`) | [`package.json`](../package.json), [`tsconfig.json`](../tsconfig.json) |
| **Voice & Reasoning** | Google Gemini Live API (`gemini-3.8-live` via `@google/genai`) — bidirectional native audio streaming, VAD barge-in, transcriptions, tool calling | [`src/voice/gemini-live.ts`](../src/voice/gemini-live.ts), [`src/voice/prompt.ts`](../src/voice/prompt.ts) |
| **Browser Automation** | Playwright Chromium (`headless` by default) + Chrome DevTools Protocol (`Page.startScreencast`) | [`src/crm/browser.ts`](../src/crm/browser.ts), [`src/crm/selectors.ts`](../src/crm/selectors.ts) |
| **Bridge Server** | Express 5 + `ws` on `127.0.0.1` (local) / `0.0.0.0:8080` (Cloud Run), split WebSocket channels, per-session lifecycle & idle cleanup | [`src/server.ts`](../src/server.ts), [`src/session.ts`](../src/session.ts) |
| **Frontend UI & Audio** | Zero-build Vanilla HTML/CSS/ES modules, `AudioWorklet` (`16 kHz` PCM capture with WebRTC AEC), interruptible `24 kHz` Web Audio playback, `<canvas>` CDP renderer | [`src/public/index.html`](../src/public/index.html), [`src/public/app.js`](../src/public/app.js), [`src/public/pcm-processor.js`](../src/public/pcm-processor.js) |
| **Cloud Deployment** | Node 22 Bookworm Slim + Playwright Chromium container (`Dockerfile`) on Google Cloud Run (`2 GiB`, `2 vCPU`, session affinity, `max-instances=1`) | [`Dockerfile`](../Dockerfile), [`.dockerignore`](../.dockerignore) |

---

## 2. Architecture & Split-Socket Transport

```text
[Browser UI: Mic + Speaker + Text Fallback + Live Inspector + CRM Canvas]
       │  ▲  /ws/voice   (binary 16kHz/24kHz PCM audio + JSON telemetry/transcripts)
       │  ▲  /ws/screen  (binary CDP JPEG frames)
       ▼  │
[Node.js 22 Bridge Server]
       ├──► [Gemini Live Session]  (gemini-3.8-live bidirectional WebSocket)
       └──► [Playwright Controller] (isolated BrowserContext -> demo.us.espocrm.com)
```

* **No head-of-line blocking:** Splitting `/ws/voice` and `/ws/screen` onto separate WebSockets paired by `sessionId` prevents bursts of JPEG viewport frames from delaying live voice audio.
* **CDP flow control & backpressure:** [`PlaywrightCrmController`](../src/crm/browser.ts) immediately acknowledges every `Page.screencastFrame` (`Page.screencastFrameAck`, otherwise Chromium pauses emission). [`Session`](../src/session.ts) caches the most recent JPEG frame for instant replay when `/ws/screen` connects and drops outbound frames if `ws.bufferedAmount > 256 KB`.

---

## 3. How the Agent Reads the Interface (Live DOM Ground Truth)

Rather than guessing UI state from screenshots/OCR or relying on an in-memory cache that can drift from EspoCRM's SPA state, the agent reads the live page directly through Playwright + structured `page.evaluate()` queries:

1. **Idempotent Login & Navigation Detection:**
   * On session start (`startScreencast()`), `ensureLoggedIn()` checks `.navbar-nav` vs. the login submit button so cold starts never leave the canvas on `about:blank` (and `about:blank` URL updates are suppressed).
   * Current view classification (`Contact/list`, `Contact/create`, `Contact/edit`, `Contact/view`, `other`) checks live URL hash patterns (`CONTACTS_LIST_URL_RE`, `EDIT_CONTACT_URL_RE`, `SAVED_CONTACT_URL_RE`) alongside visible form inputs (`input[data-name="firstName"]`).
2. **Ground-Truth `readFormState()` (`src/crm/form-reader.ts`):**
   * **On `#Contact/create` or `#Contact/edit/<id>`:** Reads `.value` directly from live DOM inputs (`salutationName` `<select>`, `firstName`, `lastName`, linked `accounts`, all `div[data-name="emailAddress"] input.email-address` rows into `email` + `additionalEmails`, all `div[data-name="phoneNumber"] .phone-number-block` rows into `phone`/`phoneType` + `additionalPhones`, and `textarea[data-name="description"]`).
   * **On `#Contact/view/<id>` (Saved Detail View):** Parses live rendered `.innerText` from EspoCRM detail fields (`name`, `accounts`, `emailAddress` links/lines, `phoneNumber` blocks with trailing type labels `Mobile|Office|Home|Fax|Other`, and `description`) so post-save questions and edits reflect what EspoCRM persisted.
   * Every tool returns fresh `formState` to both Gemini Live and the UI's **Live Inspector** (`state_update`).
3. **Deterministic Save Outcome Race (`saveContact`):**
   * After clicking Save (or the duplicate modal's Save button when `forceDuplicate: true`), `saveContact()` runs `Promise.race` across three live DOM signals:
     1. URL transitions to `#Contact/view/<id>` (`status: "saved"`).
     2. Duplicate confirmation dialog becomes visible (`status: "duplicate_warning"`).
     3. Validation popover/alert mounts (`status: "validation_error"`, e.g., missing Last Name).

---

## 4. How the Agent Interacts with the Interface

### Exposed CRM Tools (`src/voice/prompt.ts` & `src/crm/actions.ts`)

| Tool | Purpose | Key UI / DOM Behavior |
| :--- | :--- | :--- |
| `navigate_to_contacts_list` | Opens `#Contact` list | Clicks `li[data-name="Contact"] a` in nav menu; discards unsaved draft fields |
| `navigate_to_create_contact` | Opens `#Contact/create` form | Two-step visible click: **Contacts** nav link → `a[data-name="create"][data-action="create"]` |
| `update_contact_fields` | Fills, updates, or clears fields | Batches spoken fields; `""` clears a field; edits `#Contact/edit/<id>` in place post-save |
| `add_additional_email` | Adds secondary email via `+` | Fills row 0 if empty, otherwise clicks `+`, waits for new row, fills it (case-insensitive idempotent) |
| `remove_email` | Removes email via `×` | Targets email by address or 1-based `index`; clears row 0 if only one row exists |
| `add_additional_phone` | Adds phone row via `+` | Fills empty row or clicks `+`, sets optional `phoneType` via Selectize, fills number (idempotent) |
| `set_phone_type` | Updates phone type dropdown | Opens Selectize dropdown on target row (default row 1) and selects `Mobile|Office|Home|Fax|Other` |
| `remove_phone` | Removes phone via `×` | Targets phone by number or 1-based `index`; clears row 1 if only one row exists |
| `close_accounts_modal` | Dismisses Accounts popup | Clicks modal **Cancel** (or `×`/`Escape`) and waits until `.modal-dialog` is hidden without discarding the form |
| `set_account_title` | Adds, changes, or clears Account title | Targets linked account by name or 1-based `index` and updates `input.role[data-column="role"]` (`""` removes) |
| `save_contact` | Persists the Contact record | Supports `forceDuplicate: true` to confirm EspoCRM's duplicate modal |
| `cancel_contact` | Discards create/edit form | Clicks **Cancel**, auto-confirms discard modal if shown, resets `formState` |
| `add_stream_note` | Posts activity note post-save | Activates tab `button[data-tab="1"]` if Stream panel is hidden, fills note, clicks **Post** |

### EspoCRM Backbone.js SPA Mechanics & Verified DOM Quirks
* **Selector-driven waits:** EspoCRM updates routes via URL hashes without full page reloads, so all actions wait on explicit DOM selectors rather than `page.waitForNavigation()`.
* **Model binding events:** After `.fill(value)`, Playwright dispatches `input`, `change`, and `blur` so Backbone views mark fields dirty and enable buttons (such as `.panel-stream button.post`).
* **Composite widget & layout quirks solved via live DOM verification:**
  * EspoCRM's Contact form has no `title` input — spoken job titles/context are routed into `description`.
  * `div[data-name="phoneNumber"]` renders a selectize type dropdown before the phone box, so interactions explicitly target `input.phone-number`.
  * `#Contact` contains an invisible `quickCreate` anchor earlier in the DOM than the visible **Create Contact** button, so `createContactButton` explicitly targets `a[data-name="create"][data-action="create"]`.
  * Email `+` (`button[data-action="addEmailAddress"]`) stays `.disabled` until row 0 has text.
* **No inner named helpers in `page.evaluate()`:** Under `tsx`/esbuild `keepNames`, inner named functions inside `page.evaluate()` emit `__name(...)` references that fail in the page context, so all `page.evaluate()` callbacks stay flat.

### Spoken Normalization & Visual Virtual Cursor
* **Idempotent normalizers (`src/crm/normalizer.ts`):** Converts spoken email tokens (`" at "` → `"@"`, `" dot "` → `"."`, `" underscore "` → `"_"`, `" dash "`/`" hyphen "` → `"-"`), collapses `3+` consecutive single-letter spelled tokens (`"J-E-N-K-I-N-S-O-N"` → `"Jenkinson"`) while preserving hyphenated names and initials (`"Jean-Luc"`, `"O'Connor"`, `"J R"`), and formats 7/10/11-digit, `+` international, and `ext` phone numbers while keeping `""` intact for field clearing.
* **Visual feedback (`src/crm/cursor.ts`):** Injects a non-intercepting (`pointer-events: none`) SVG cursor via `document.createElementNS`, smoothly gliding (`420ms`) to the viewport-clamped center (`computeClickPoint`), triggering a click ripple + active field outline (`220ms` settle), and filling/clicking cleanly. Supports live theme switching between **Industrial Loft** (default) and **Classic LEGO + Pixel-Art** (via the floating bottom-left brick button).

---

## 5. Concurrency, Barge-In, Deduplication & Language Guardrails

* **FIFO Serialization + Clean Barge-In (`src/utils/mutex.ts`):** All CRM actions run through a per-session `AsyncMutex`. On voice interruption, Gemini Live emits `interrupted` (client immediately stops all queued `AudioBufferSourceNode` nodes and increments `Barge-Ins`) and `toolCallCancellation` (server aborts pending queue waiters via `AbortSignal` without prematurely releasing the predecessor's lock and suppresses `toolResponse`).
* **Multi-Layer Response Deduplication:**
  * Overlapping in-flight `tool_calls` batches are coalesced in [`Session`](../src/session.ts) into one `sendToolResponses()` call.
  * Cross-turn duplicate `outputTranscription` payloads are suppressed in [`GeminiLiveSession`](../src/voice/gemini-live.ts) via `lastFinalizedAssistantText`.
  * Streaming UI transcript bubbles are deduplicated on finalization in [`finalizeTranscriptBubble`](../src/public/app.js).
* **English-Only Pipeline & Speaker-Echo Guard:**
  * The Gemini Developer API rejects `inputAudioTranscription.languageCodes` (Vertex AI–only), which can cause multilingual server ASR guesses on accented audio.
  * For supported browsers, [`src/public/app.js`](../src/public/app.js) locks the displayed `USER` voice transcript to `lang = 'en-US'` using the Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) while still streaming raw `16 kHz` PCM audio to Gemini Live (with automatic fallback to server `inputTranscription`).
  * A `4s` post-playback grace window + fuzzy word-overlap check (`isAssistantEcho`) prevents assistant speaker bleed from creating false `USER` bubbles while preserving real user barge-in.
  * Non-ASCII chunks are filtered from UI transcripts, and [`src/utils/validation.ts`](../src/utils/validation.ts) enforces strict English ASCII across all CRM tool arguments and text fallback inputs (after normalizing smart quotes/dashes/ellipses).
* **Audio Echo Cancellation:** [`pcm-processor.js`](../src/public/pcm-processor.js) resamples dynamically from the device's native `AudioContext` sample rate to `16 kHz` Int16 PCM (`960` samples = `60 ms`) so browser WebRTC AEC stays active.

---

## 6. Security, Resource Lifecycle & Verification

* **Security boundaries:** Navigation is restricted to `https://demo.us.espocrm.com/*` (`isAllowedEspoUrl`), WebSocket upgrades validate `Origin` (local loopback, `ALLOWED_ORIGINS`, or same-host HTTPS behind Cloud Run's TLS terminator), `GEMINI_API_KEY` stays strictly server-side, DOM injections never use `innerHTML` with untrusted values, and optional `DEMO_PASSWORD` gates UI + WebSockets with constant-time `timingSafeEqual` Basic Auth while keeping `/api/health` open for probes.
* **Resource lifecycle:** `Session` caps concurrent sessions via `MAX_SESSIONS`, enforces an inactivity timeout, and deterministically disposes WebSockets, Gemini Live, and Playwright `BrowserContext` (`[Symbol.asyncDispose]`).
* **Automated checks:**
  * `npm run typecheck` & `npm run build` — strict TypeScript compile verification.
  * `npm test` — **34 tests across 10 suites** (`normalizer`, `validation`, `mutex`, `actions`, `gemini-live`, `server`) covering normalization idempotency, security/auth validators, mutex abort ordering, CRM tool orchestration/cancellation, transcript filtering/dedupe, coalesced tool batches, and HTTP/WS server lifecycle.
  * `npm run smoke` — automated live Playwright + CDP screencast run against `demo.us.espocrm.com`.
