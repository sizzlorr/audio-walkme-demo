# Technical Specification: EspoCRM Voice-Driven Browser Agent

## 1. Objective & Acceptance Criteria
Build a real-time, voice-driven web application that operates EspoCRM's public demo (`https://demo.us.espocrm.com/`) end-to-end for the **Create a Contact** workflow.

**Evaluation Acceptance Criteria:**
1. **Guided Navigation:** User asks to be walked through creating a contact; the agent speaks concise instructions while navigating the live browser to `#Contact/create`.
2. **Live Slot Filling & Persistence:** User dictates contact details; the agent normalizes spoken punctuation/spelling, highlights each DOM field visually before typing, saves the record, handles any duplicate-contact warning modal, and leaves the saved Contact detail view (`#Contact/view/<id>`) visible on screen.
3. **Barge-In, Mid-Flow Corrections & Tangents:** User interrupts mid-sentence, corrects a field (e.g., spelling a name differently), or asks an off-topic/clarifying question halfway through; audio halts immediately, the specific DOM field updates without resetting other fields, off-topic tangents are answered briefly without losing form state, and the agent explains what it changed.
4. **Post-Save Follow-Up:** Once saved, the agent offers to log a quick note onto the Contact's Stream panel.

---

## 2. System Architecture & Tech Stack

### Stack Selection (\$0 Cost / Local-First)
* **Runtime & Backend:** Node.js (v22+) + TypeScript (`tsx` for dev) + Express + WebSockets (`ws`) + `dotenv`
* **Voice & Reasoning Engine:** Google Gemini Live API (`gemini-3.8-live`) via `@google/genai` SDK — provides native sub-second bidirectional audio streaming, hardware-level barge-in detection, input/output audio transcriptions, and synchronous tool calling.
* **Browser Automation:** Playwright (`chromium`, v1.65+) controlling `https://demo.us.espocrm.com/` with Chrome DevTools Protocol (CDP) `Page.startScreencast` streaming JPEG viewport frames to the frontend `<canvas>`.
* **Frontend UI:** Zero-build Vanilla HTML/CSS/JS + Web Audio API (`AudioWorklet` for 16 kHz mono PCM mic capture; interruptible `AudioBufferSourceNode` playback queue for 24 kHz PCM voice output) + HTML5 `<canvas>`.

### Data Flow
```text
[Browser UI: Mic + Speaker + Text Fallback + Live CRM Canvas + Inspector]
       │  ▲ (/ws/voice: binary PCM audio + JSON control/telemetry/transcripts)
       │  ▲ (/ws/screen: binary JPEG screencast frames)
       ▼  │
[Node.js Bridge Server (Express + WS, bound to 127.0.0.1)]
       ├──► [Gemini Live Session (gemini-3.8-live WebSocket)]
       │         └── Emits: Audio chunks, Transcriptions, Interruption & Cancellation signals, Tool Calls
       └──► [Playwright Controller (Chromium -> demo.us.espocrm.com)]
                 └── Serialized action queue, highlights DOM, executes actions, streams CDP screencast
```

### Wire Protocol, Screencast Backpressure & Session Lifecycle
* **WebSocket Transport & Framing (No Base64 Bloat or Head-of-Line Blocking):**
  * Use two dedicated WebSocket endpoints—`/ws/voice` (bidirectional raw binary PCM audio + UTF-8 JSON text frames for control, telemetry, and transcripts) and `/ws/screen` (server-to-client raw binary JPEG frames)—or, if multiplexed on a single socket, prefix binary frames with a 1-byte type tag (`0x01` = PCM audio, `0x02` = JPEG screencast frame) and reserve text frames strictly for JSON control/telemetry/transcript messages.
* **CDP Screencast ACK & Backpressure:**
  * Send `cdp.send('Page.screencastFrameAck', { sessionId })` on **every** `Page.screencastFrame` event (Chrome pauses screencast emission until acknowledged).
  * Throttle/drop outbound screencast frames if the WebSocket `bufferedAmount` exceeds a backpressure threshold (e.g., `256 KB`) so large visual frames never starve audio delivery.
* **Session Ownership, Teardown & Reconnect:**
  * Enforce 1:1 session ownership (or a single active session lock) so stray browser tabs cannot collide on the same Playwright page or Gemini Live stream.
  * On client WebSocket `close` or session error, deterministically tear down the Gemini Live session, detach CDP, and close the Playwright browser/context to prevent leaked Chromium processes or API quota drain.
  * Forward fatal session errors to the UI (`{ type: "error", message, recoverable }`) and expose a clean Reconnect flow.
* **Security & Public Demo Hygiene:**
  * Bind the HTTP/WebSocket server to `127.0.0.1` by default (`HOST=127.0.0.1`) and keep `GEMINI_API_KEY` strictly server-side.
  * Display a clear warning in `README.md` and the UI not to dictate real PII, because `demo.us.espocrm.com` is a shared public instance.

---

## 3. Repository Structure & Build Alignment

```text
contacts-walker-ai/
├── package.json                 # "type": "module", "main": "dist/server.js", scripts: dev/build/start/test/smoke
├── tsconfig.json                # Node 22+ ESM config: target ES2024, module NodeNext, moduleResolution NodeNext
├── .env.example                 # GEMINI_API_KEY=, PORT=3000, HOST=127.0.0.1, HEADLESS=true
├── README.md                    # Setup instructions, architecture overview, PII warning, and 60s test script
├── scripts/
│   └── smoke-crm.ts             # Live Playwright selector verification against demo.us.espocrm.com
├── tests/
│   └── normalizer.test.ts       # Unit tests for email, spelled-name, phone normalization & idempotency
└── src/
    ├── server.ts                # Express HTTP + WS bridge (/ws/voice, /ws/screen), session lifecycle & static serving
    ├── crm/
    │   ├── browser.ts           # Playwright lifecycle, idempotent login, CDP screencast+ACK, cursor/highlight helper
    │   ├── cursor.ts            # Virtual cursor SVG overlay CSS, timing constants & clamped click-point math
    │   ├── selectors.ts         # Verified EspoCRM Backbone.js SPA selectors + fallback chains
    │   ├── normalizer.ts        # Idempotent email, spelled-letter, and phone normalizer
    │   └── actions.ts           # Serialized CRM action queue: navigate, update, save, cancel, add_stream_note
    ├── voice/
    │   ├── gemini-live.ts       # Gemini Live session, transcriptions, barge-in & toolCallCancellation routing
    │   └── prompt.ts            # System instructions (Rules 1-6) & JSON tool declarations
    └── public/
        ├── index.html           # Split-screen UI (Voice + Text Fallback + Live Inspector on left, CRM Canvas on right)
        ├── styles.css           # Clean engineering UI styles
        ├── app.js               # WS clients, interruptible audio queue, canvas renderer, inspector & reconnect UI
        └── pcm-processor.js     # AudioWorkletProcessor (dynamic resample to 16kHz Int16 PCM in 40-100ms chunks)
```

### Build & Packaging Notes (Aligning Existing Repo)
* Update the existing `package.json` (`name: "contacts-walker-ai"`) to use `"type": "module"`, `"main": "dist/server.js"`, and scripts: `"dev": "tsx watch src/server.ts"`, `"build": "tsc"`, `"start": "node dist/server.js"`, `"test": "tsx --test tests/*.test.ts"`, and `"smoke": "tsx scripts/smoke-crm.ts"`. Replace the placeholder `src/index.ts` entrypoint with `src/server.ts`.
* Update the existing `tsconfig.json` from `es2016`/`commonjs` to modern Node 22+ ESM settings (`"target": "ES2024"`, `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`, `"verbatimModuleSyntax": true`, `"strict": true`, `"noUncheckedIndexedAccess": true`, `"outDir": "dist"`).
* **Static Asset Resolution:** `tsc` does not copy `src/public/*` into `dist/public/*`. Resolve static files relative to `process.cwd()` / project root (`path.resolve(import.meta.dirname, '../../src/public')` or copy `src/public` to `dist/public` in `build`) so `npm run build && npm start` serves frontend assets without 404s.

---

## 4. EspoCRM DOM Contract (`src/crm/selectors.ts`)

EspoCRM is a **Backbone.js Single-Page Application (SPA)**. Never rely on `page.waitForNavigation()` after hash changes; always wait for specific DOM selectors to mount.

| Target | Selector / Strategy | Interaction Notes |
| :--- | :--- | :--- |
| **Authenticated Shell** | `.navbar-nav` | Checked first in `ensureLoggedIn()`; makes login idempotent if session is already active. |
| **Login Button** | `button#btn-login, button[type="submit"]` | Public demo pre-fills `admin` credentials. Click only if login form is visible, then wait for `.navbar-nav`. |
| **Create Contact Route** | `https://demo.us.espocrm.com/#Contact/create` | Reached visibly via **Contacts Nav Link** (`li[data-name="Contact"] a` → `#Contact`) followed by **Create Contact Button** (`a[data-name="create"][data-action="create"]`), then wait for `input[data-name="firstName"]`. |
| **First Name** | `input[data-name="firstName"]` | Highlight, `.fill(value)`, dispatch `input`, `change`, and `blur`. |
| **Last Name** | `input[data-name="lastName"]` | Required by EspoCRM validation. |
| **Email Address** | `div[data-name="emailAddress"] input.email-address, div[data-name="emailAddress"] input[type="email"]` | Composite Backbone view: target primary input (or `.nth(idx)` for additional rows), `.fill(value)`, and dispatch `input`, `change`, and `blur`. |
| **Add / Remove Email** | `div[data-name="emailAddress"] button[data-action="addEmailAddress"]` / `button[data-action="removeEmailAddress"]` | `+` adds an additional email row once row 0 is non-empty; `×` removes the targeted row. |
| **Phone Number** | `div[data-name="phoneNumber"] input.phone-number` | Composite Backbone view: target `.phone-number` explicitly (an earlier `input[type="text"]` is the phone-type dropdown), `.fill(value)`, and dispatch `input`, `change`, and `blur`. |
| **Description** | `textarea[data-name="description"]` | Optional notes field (also captures job title or extra context when spoken). |
| **Save Button** | `button[data-action="save"]` | Located in `.detail-button-container`. After click, use `Promise.race` across saved URL, duplicate modal, and validation errors. |
| **Cancel Button** | `button[data-action="cancel"], button[data-action="cancelEdit"]` | Discards active create/edit form and handles any confirmation modal. |
| **Edit Button (Detail View)** | `button[data-action="edit"]` | Located on `#Contact/view/<id>`. Used when correcting fields after save instead of opening `#Contact/create`. |
| **Duplicate Modal Save** | `.modal-dialog button[data-name="save"], .modal-dialog button[data-action="save"]` | Appears if EspoCRM flags a duplicate contact on save. |
| **Modal Cancel / Dismiss** | `.modal-dialog button[data-name="cancel"], .modal-dialog .close` | Dismisses open duplicate or confirmation modals before resuming field edits. |
| **Validation Error** | `.popover-content, .alert-danger` | Read text if save fails (e.g., missing `lastName` or malformed email). |
| **Saved Record View** | URL matches `/#Contact\/view\/[a-z0-9]+/i` | Confirms persistence; extract record ID and URL. |
| **Stream Tab Button** | `button[data-tab="1"]` | Stream panel starts tab-hidden on `#Contact/view/<id>`; click if `.panel-stream textarea` is not visible. |
| **Stream Note Input** | `.panel-stream textarea[data-name="post"], .panel-stream textarea` | Available on `#Contact/view/<id>` detail page once Stream tab is active. |
| **Stream Post Button** | `.panel-stream button.post, .panel-stream button[data-action="post"]` | Submits the Stream activity note (enables after `input` event). |

---

## 5. UX Polish, Normalizer & Observability Features

1. **Animated Virtual Cursor, Click Ripple & Active-Field Highlighting (`src/crm/cursor.ts`, `animateCursorToSelector`):**
   * Inject a non-intercepting (`pointer-events: none`) virtual cursor (`#cw-agent-cursor`, SVG pointer created via `document.createElementNS`) and highlight stylesheet into the EspoCRM page using structured `page.evaluate` arguments (never interpolating untrusted text into JS/CSS strings).
   * Before filling a field or clicking a button (`Save`, `Cancel`, `Edit`, `Stream` tab, `Post`), scroll the target into view, glide the cursor (`420ms`) to the viewport-clamped element center (`computeClickPoint`), pulse a click scale + expanding `.cw-click-ripple` ring alongside the blue focus highlight class (`outline: 3px solid #3b82f6; box-shadow: 0 0 14px rgba(59, 130, 246, 0.75)`), wait `220ms` so the click and highlight render cleanly before text appears, then execute the fill/click and fade the highlight class after `900ms`.

2. **Idempotent Phonetic, Spelled-Out & Phone Normalizer (`src/crm/normalizer.ts`):**
   * **Idempotency Requirement:** Passing an already-normalized value through the normalizer again must return the exact same string.
   * **Emails:** If the string already matches a valid email shape (`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`), only trim/lowercase it. Otherwise lowercase, replace spoken `" at "` → `"@"`, `" dot "` → `"."`, `" underscore "` → `"_"`, `" dash "` / `" hyphen "` → `"-"`, and strip internal whitespace.
   * **Spelled Names:** Only collapse spelled-out letters when **3 or more consecutive single-letter tokens** appear (e.g., `"J-E-N-K-I-N-S-O-N"` or `"J e n k i n s o n"` → `"Jenkinson"`), preserving legitimate hyphenated names (`"Jean-Luc"`), apostrophes (`"O'Connor"`), and 1–2 letter initials (`"J R"`).
   * **Phone Numbers:** Strip spoken filler words (e.g., `"plus"` → `"+"`, `"area code"`, `"extension"`/`"ext"`), preserve a leading `+` for international numbers, remove extraneous spaces/punctuation, and format cleanly (e.g., keep E.164 `+15550192` or standard dashed US digits `555-0192` / `415-555-0192`).

3. **Live Agent State, Transcriptions & Latency Inspector (UI Left Panel):**
   * Explicitly enable `inputAudioTranscription: {}` and `outputAudioTranscription: {}` in the Gemini Live `connect()` config so real-time user and assistant transcripts are emitted.
   * Define concrete WebSocket telemetry events:
     * `{ type: "state_update", formState }`
     * `{ type: "tool_event", id, name, args, durationMs, status }` (`status`: `"running" | "done" | "cancelled" | "error"`)
     * `{ type: "transcript", role: "user" | "assistant", text, isFinal }`
     * `{ type: "latency", ttfaMs, bargeInCount }`
     * `{ type: "error", message, recoverable }`
   * **Measuring `ttfaMs`:** Define `t0` deterministically on the server as the timestamp when the user turn ends (final `inputTranscription` / `turnComplete` or `toolResponse` dispatch) and `t1` as the first `modelTurn` audio chunk received from Gemini Live (`ttfaMs = t1 - t0`), plus track total `bargeInCount`.

---

## 6. Agent Tool Definitions & Concurrency (`src/voice/prompt.ts`, `src/crm/actions.ts`)

### Concurrency, Cancellation & Ground-Truth Rules
* **Serialized Playwright Action Queue (Mutex):** All CRM tools must acquire a single async mutex/queue so overlapping or rapid-fire tool calls never interleave clicks and keystrokes on the same DOM.
* **Handling `toolCallCancellation`:** When Gemini Live emits `toolCallCancellation` during a barge-in, mark those `callId`s as cancelled, abort any pending field writes cleanly before acquiring/continuing DOM steps, emit `{ type: "tool_event", status: "cancelled" }` to the inspector, and **never** send a `toolResponse` for a cancelled `callId`.
* **Live DOM Ground Truth:** Never rely solely on an in-memory cache for `formState`. Every tool must read the live input values directly from the EspoCRM DOM before returning `formState` to the LLM and emitting `state_update`.

### Tool 0: `navigate_to_contacts_list`
* **Description:** Opens the Contacts list view (`#Contact`) via the EspoCRM navigation menu, discarding any unsaved draft fields and resetting `formState`.
* **Parameters:** `{}` (none)
* **Return Schema:**
  ```json
  {
    "status": "ready",
    "currentView": "Contact/list",
    "formState": { "firstName": "", "lastName": "", "email": "", "phone": "", "description": "" }
  }
  ```

### Tool 1: `navigate_to_create_contact`
* **Description:** Ensures the browser is logged into EspoCRM, opens the Contacts list, and visibly clicks **Create Contact** to open the form (`#Contact/create`), dismissing any leftover modal if needed.
* **Parameters:** `{}` (none)
* **Return Schema:**
  ```json
  {
    "status": "ready",
    "currentView": "Contact/create",
    "formState": { "firstName": "", "lastName": "", "email": "", "phone": "", "description": "" }
  }
  ```

### Tool 2: `update_contact_fields`
* **Description:** Fills, updates, or clears one or more fields on the Contact form.
  * Passing `""` explicitly **clears** that field; omitting a key leaves its current value untouched.
  * Automatically dismisses any open `.modal-dialog` (e.g., an unresolved duplicate warning) before editing fields.
  * **Post-Save Safety:** If the browser is currently on a saved record (`#Contact/view/<id>`), switches that record into edit mode (`button[data-action="edit"]`) instead of navigating to `#Contact/create` and creating a duplicate. If on any other route, navigates to `#Contact/create` first.
* **Parameters:**
  ```json
  {
    "type": "object",
    "properties": {
      "firstName": { "type": "string" },
      "lastName": { "type": "string" },
      "email": { "type": "string" },
      "phone": { "type": "string" },
      "description": { "type": "string" }
    }
  }
  ```
* **Return Schema:**
  ```json
  {
    "status": "updated",
    "currentView": "Contact/create",
    "updatedKeys": ["lastName"],
    "formState": { "firstName": "Sarah", "lastName": "Jenkinson", "email": "sarah@acme.io", "phone": "555-0192", "description": "" }
  }
  ```

### Tool 2b: `add_additional_email`
* **Description:** Adds an additional email address by clicking `+` next to Email (or fills the primary email if empty).
* **Parameters:** `{ "type": "object", "required": ["email"], "properties": { "email": { "type": "string" } } }`
* **Return Schema:** `{ "status": "added", "email": "alt@acme.io", "emails": ["sarah@acme.io", "alt@acme.io"], "formState": { ... } }`

### Tool 2c: `remove_email`
* **Description:** Removes an email address row by clicking its `×` button (or clears the single remaining email input).
* **Parameters:** `{ "type": "object", "properties": { "email": { "type": "string" }, "index": { "type": "integer" } } }`
* **Return Schema:** `{ "status": "removed", "removedEmail": "alt@acme.io", "emails": ["sarah@acme.io"], "formState": { ... } }`

### Tool 3: `save_contact`
* **Description:** Clicks Save on the Contact form and uses `Promise.race` to detect whichever outcome resolves first: saved detail view (`/#Contact\/view\/[a-z0-9]+/i`), duplicate-record confirmation modal, or validation errors.
  * If `forceDuplicate: true` and `.modal-dialog button[data-name="save"]` is already visible on screen, clicks the modal's Save button directly instead of clicking the obscured main Save button.
* **Parameters:**
  ```json
  {
    "type": "object",
    "properties": {
      "forceDuplicate": {
        "type": "boolean",
        "description": "Set to true only after the user confirms saving despite a duplicate warning."
      }
    }
  }
  ```
* **Return Schemas:**
  * **Success:** `{ "status": "saved", "recordUrl": "https://demo.us.espocrm.com/#Contact/view/6745abc123", "savedContact": { ... } }`
  * **Duplicate Warning:** `{ "status": "duplicate_warning", "message": "EspoCRM flagged a potential duplicate contact. Ask the user whether to save anyway or edit/cancel." }`
  * **Validation Error:** `{ "status": "validation_error", "reason": "Last Name is required before saving.", "formState": { ... } }`

### Tool 4: `cancel_contact`
* **Description:** Cancels and discards the active Contact creation or edit form in EspoCRM, returning to the Contact list or view and resetting `formState`.
* **Parameters:** `{}` (none)
* **Return Schema:**
  ```json
  {
    "status": "cancelled",
    "currentView": "other",
    "formState": { "firstName": "", "lastName": "", "email": "", "phone": "", "description": "" }
  }
  ```

### Tool 5: `add_stream_note`
* **Description:** Posts a follow-up activity note onto the currently open saved Contact's Stream panel (`#Contact/view/<id>`). Returns an error if no saved Contact detail page is currently open.
* **Parameters:**
  ```json
  {
    "type": "object",
    "required": ["note"],
    "properties": {
      "note": { "type": "string" }
    }
  }
  ```
* **Return Schema:**
  ```json
  {
    "status": "posted",
    "note": "Initial intro call scheduled for Monday."
  }
  ```

---

## 7. Agent System Prompt (`src/voice/prompt.ts`)

```text
You are a voice-driven CRM assistant controlling EspoCRM live in the user's browser.

BEHAVIOR RULES:
1. ENGLISH-ONLY & CONCISE VOICE RESPONSES: Understand and respond strictly in English (never switch languages or output non-Latin/Cyrillic scripts; if speech sounds non-English or unclear, ask politely in English to repeat in English). Only pass English ASCII characters into all tool fields. Keep spoken replies under 2 sentences and speak naturally—never read URLs, JSON keys, or raw punctuation aloud.
2. GUIDED NAVIGATION: If the user asks to go to or view the Contacts list, immediately call `navigate_to_contacts_list` and let them know they can add a new contact next. When asked to create a contact or guide them through creating a contact, immediately call `navigate_to_create_contact` (which opens the Contacts list and clicks Create Contact), explain that the form is open, and ask for the contact's first name, last name, and email or phone.
3. LIVE UPDATES, ADDITIONAL EMAILS & CLEARING: Whenever the user provides, corrects, or asks to clear any contact detail, combine all fields spoken in one turn into a single `update_contact_fields` call rather than making separate calls per field, and do not re-call it with unchanged values (pass "" to clear a field, and omit unchanged fields; put any spoken job title or extra context into `description`). To add an extra/secondary email address (via the + button), call `add_additional_email`. To remove/delete an email address, call `remove_email`. Post-save corrections edit the saved record in place.
4. INTERRUPTIONS & FORM QUESTIONS: If the user interrupts to correct a value (e.g., spelling a name) or ask a question about the form (e.g., "Is email required?"), answer directly using the latest `formState` returned by your tools, confirm what changed, and ask if they are ready to save.
5. SAFE SAVING, CANCELING, DUPLICATES & FOLLOW-UP: Last Name is the only strictly required field in EspoCRM. Before calling `save_contact`, briefly read back the full name and primary contact detail, or save immediately if the user explicitly says "Save it." If the user asks to cancel, discard, abort, or reset the contact submission, immediately call `cancel_contact`. Never claim a field was updated, cleared, saved, or canceled unless you actually invoked the corresponding tool and received a confirmation response. If `save_contact` returns `duplicate_warning`, ask the user whether to save anyway (`save_contact({ forceDuplicate: true })`) or change a field (`update_contact_fields`, which dismisses the modal) or cancel (`cancel_contact`). Once saved, confirm the record is open on screen and offer to add a quick follow-up note to the contact's Stream.
6. OFF-TOPIC & OUT-OF-SCOPE QUESTIONS: If the user interrupts with something unrelated to EspoCRM or outside your available tools (e.g., weather, general trivia, or unsupported CRM modules like Opportunities/Leads), answer briefly and honestly in one natural sentence without inventing capabilities, keep the current browser state untouched, and steer back to the active Contact workflow referencing the current `formState`.
```

---

## 8. Frontend Audio, Controls & Layout Contract (`src/public/`)

1. **Split-Screen Layout:**
   * **Left Sidebar (360px):**
     * Connection status & error banner (with Reconnect button) + Start/Stop Voice Session button + Mic Mute toggle + animated audio level meter.
     * **Text-Chat Fallback Input:** Text box + Send button allowing the user or evaluator to send `clientContent` text turns into the same live Gemini session when a mic is unavailable or noisy.
     * **Live Agent Inspector:** Extracted Contact Slots JSON pills (highlighting newly updated fields), Tool Execution Log (`ms` timing badges + `running`/`done`/`cancelled`/`error` state), `ttfaMs` Latency & Barge-In counters, and scrolling conversation transcript.
   * **Right Viewport (Fluid):** `<canvas>` rendering real-time binary CDP screencast frames (`format: 'jpeg', quality: 75, maxWidth: 1280`) with current CRM URL header bar.
2. **Echo-Safe Audio Capture & Chunking (`pcm-processor.js`):**
   * Request mic input with explicit WebRTC constraints: `navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })` so speaker playback does not cause self-barge-in.
   * Dynamically downsample from the `AudioWorklet`'s native `sampleRate` (commonly 44.1 kHz or 48 kHz) to 16 kHz mono Int16 PCM inside `pcm-processor.js`, and buffer into **40–100 ms chunks** (640–1600 Int16 samples) before sending over `/ws/voice` to avoid WebSocket packet storms.
3. **Zero-Overlap Barge-In Queue (`app.js`):**
   * Maintain an `AudioBufferSourceNode[]` playback queue (24 kHz mono PCM) on the client.
   * When Gemini Live emits `serverContent.interrupted`, the server forwards `{ type: "interrupt" }` over `/ws/voice`, and `app.js` **immediately stops and clears all queued audio buffers** (`source.stop()`).

---

## 9. Execution & Verification Checklist

1. Align `package.json` (`"type": "module"`, `"main": "dist/server.js"`, scripts) and `tsconfig.json` (Node 22+ `ES2022` / `NodeNext`), add `.env.example` and `README.md`, and remove placeholder `src/index.ts`.
2. Implement `src/crm/selectors.ts`, `src/crm/normalizer.ts`, `src/crm/browser.ts`, and `src/crm/actions.ts` (including serialized action queue and live DOM state reads).
3. Implement `src/voice/prompt.ts` and `src/voice/gemini-live.ts` (`@google/genai`, `gemini-3.8-live`, transcriptions, `toolCallCancellation`).
4. Implement `src/server.ts` (with production static-asset resolution for `public/`) and `src/public/*` (`index.html`, `styles.css`, `app.js`, `pcm-processor.js`).
5. **Verify Static & Unit Correctness:**
   * Run `npx tsc --noEmit` and `npm run build` (confirm `dist/server.js` starts and serves `index.html` without 404s).
   * Run `npm test` (`tests/normalizer.test.ts` covering emails, spelled names, hyphenated names, phones, and idempotency).
6. **Verify Live CRM Integration:**
   * Run `npm run smoke` (`scripts/smoke-crm.ts`) against `https://demo.us.espocrm.com/` to confirm login idempotency, all Contact form selectors, duplicate modal detection, save persistence, and Stream posting work live.
7. **Verify End-to-End Acceptance Criteria:**
   * Test all 4 acceptance criteria via both voice and the sidebar text-chat fallback (guided navigation, live slot filling + clearing, mid-flow barge-in + tangent recovery, duplicate handling, and post-save Stream note).
