# EspoCRM Voice-Driven Browser Agent (`contacts-walker-ai`)

Real-time, voice-driven local web application that operates EspoCRM's public demo (`https://demo.us.espocrm.com/`) end-to-end for the **Create a Contact** workflow.

> **Public Demo Notice:** `demo.us.espocrm.com` is a shared, publicly visible instance. Use **synthetic test data only**—never dictate real PII.

---

## Architecture Overview

```text
[Browser UI: Mic + Speaker + Text Fallback + Live Inspector + CRM Canvas]
       │  ▲  /ws/voice  (binary 16kHz/24kHz PCM + JSON control/telemetry/transcripts)
       │  ▲  /ws/screen (binary CDP JPEG frames)
       ▼  │
[Node.js 22 Bridge Server — 127.0.0.1]
       ├──► Gemini Live API (gemini-3.8-live via @google/genai)
       └──► Playwright Chromium (isolated BrowserContext + CDP Screencast)
```

* **Backend:** Node.js 22+ (ESM TypeScript), Express, `ws`, `@google/genai`, Playwright (`chromium`).
* **Frontend:** Zero-build Vanilla HTML/CSS/ES modules, `AudioWorklet` (`pcm-processor.js` resampling dynamically to `16 kHz` Int16 PCM in `60 ms` chunks with WebRTC AEC), interruptible `24 kHz` `AudioBufferSourceNode` playback queue, and HTML5 `<canvas>`.
* **Design Docs:** [`docs/TECHNICAL_NOTES.md`](docs/TECHNICAL_NOTES.md) · [`docs/SPEC.md`](docs/SPEC.md) · [`AGENT.md`](AGENT.md) · [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md)

---

## Prerequisites & Setup

1. **Use Node.js 22+:**
   ```bash
   nvm use
   node -v   # >= v22.0.0
   ```
2. **Install dependencies & Playwright Chromium:**
   ```bash
   npm install
   npx playwright install chromium
   ```
3. **Configure `.env`:**
   ```bash
   cp .env.example .env
   ```
   Set `GEMINI_API_KEY=<your-google-ai-studio-key>` in `.env`.

---

## Scripts

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start development server with auto-reload (`tsx watch src/server.ts`) on `http://127.0.0.1:3000` |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run compiled production server (`node dist/server.js`) |
| `npm test` | Run unit & server integration tests (`tsx --test tests/*.test.ts`) |
| `npm run typecheck` | Type-check with `tsc --noEmit` |
| `npm run smoke` | Run live Playwright selector + CDP screencast smoke test against `demo.us.espocrm.com` |

---

## Deploy to Google Cloud Run

Because the app uses Playwright Chromium and persistent WebSockets (`/ws/voice` + `/ws/screen`), deploy the included [`Dockerfile`](Dockerfile):

### Option A — Google Cloud Console (via GitHub, no CLI needed)
1. Push this repo to GitHub (never commit `.env`).
2. In **Google Cloud Console → Cloud Run → Create Service**, select **Continuously deploy from a repository** and choose **Dockerfile**.
3. Configure **Container, Networking, Security**:
   * **Container port:** `8080`
   * **Memory:** `2 GiB`, **CPU:** `2`
   * **Request timeout:** `3600` seconds
   * **Minimum instances:** `0`, **Maximum instances:** `1` *(keeps `/ws/voice` + `/ws/screen` on the same in-memory `SessionManager`)*
   * **Session affinity:** Enabled
   * **Authentication:** Allow public access (unauthenticated invocations)
   * **Environment variables / Secrets:**
     * `GEMINI_API_KEY` = your Google AI Studio key *(use Secret Manager)*
     * `DEMO_PASSWORD` *(optional)* — protects the public demo URL with HTTP Basic Auth while keeping `/api/health` open.

### Option B — CLI (`gcloud`)
```bash
gcloud run deploy contacts-walker-ai \
  --source . \
  --region us-central1 \
  --memory 2Gi \
  --cpu 2 \
  --timeout 3600 \
  --min-instances 0 \
  --max-instances 1 \
  --session-affinity \
  --allow-unauthenticated \
  --set-env-vars "GEMINI_API_KEY=YOUR_KEY,DEMO_PASSWORD=YOUR_OPTIONAL_PASSCODE"
```

---

## Evaluator Test Script (Full Coverage)

Start the app (`npm run dev` or `npm run build && npm start`) and open `http://127.0.0.1:3000`.

> Remember: `demo.us.espocrm.com` is a shared public instance — dictate or type **synthetic test data only**.

1. **Session Start, Auto-Login & Live Controls:** Click **Start Voice Session**.
   * Verify the right-hand `<canvas>` automatically logs into EspoCRM (no blank `about:blank` frame), the live URL badge updates, the **Mic** meter reacts to speech, `TTFA` updates on the first reply, and `USER` speech transcripts lock to English (`en-US` Web Speech API where supported).
2. **Two-Step Guided Navigation (`navigate_to_contacts_list` → `navigate_to_create_contact`):**
   * Say: *"Go to the contacts list."* — Verify the virtual cursor glides to **Contacts** in the nav menu and opens `#Contact`, and the agent confirms you can add a contact next.
   * Say: *"Create a new contact."* (or *"Walk me through creating a contact."*) — Verify the cursor clicks **Create Contact** (`#Contact/create`) and the agent prompts for first name, last name, and email or phone.
3. **Form Questions & Required-Field Validation (`save_contact` → `validation_error`):**
   * Ask: *"Is email required?"* and then say *"Save it."* before entering a Last Name.
   * Verify the agent answers accurately from live `formState` (only **Last Name** is required) and surfaces EspoCRM's `validation_error` cleanly without losing the form.
4. **Batched Slot Filling & Spoken Normalization (`update_contact_fields`):**
   * Say: *"Prefix Doctor, first name Sarah, last name J-E-N-K-I-N-S-O-N, email sarah at acme dot io, office phone plus one 415 555 0192, description VP of Engineering."*
   * Verify a single batched `update_contact_fields` entry in **Tool Execution Log**, visible animated cursor click on the Name prefix Selectize dropdown (`Dr.`), Phone type dropdown (`Office`), and field fill sequence, normalized values (`Dr.`, `Sarah`, `Jenkinson`, `sarah@acme.io`, `+14155550192 (Office)`, `VP of Engineering`), and slot pulse updates in **Live Inspector**.
5. **Accounts Lookup, Close Popup, Multi-Select, Per-Account Titles & Unlinking (`browse_accounts`, `close_accounts_modal`, `select_accounts`, `set_account_title`, `remove_account`):**
   * Say: *"Show available accounts."* — Verify the cursor clicks **Accounts → Select**, opens the **Select · Accounts** modal, and lists readable accounts.
   * Say: *"Close the accounts popup."* — Verify the cursor clicks **Cancel** (or `×`), closes the popup cleanly without discarding the Contact form, and confirms only after closing.
   * Say: *"Link Janeville and Intelacard, and set Janeville's title to VP Sales."* — Verify checkboxes are checked, **Select** closes the modal, `VP Sales` fills into Janeville's Title input, and **Live Inspector → accounts** shows `Janeville (VP Sales), Intelacard`.
   * Say: *"Change Janeville's title to CTO."* then *"Remove the title on Janeville."* and *"Remove Intelacard from accounts."* — Verify title editing/clearing and unlinking via `×`.
6. **Multi-Email (`+`/`×`) & Multi-Phone + Phone Type (`Mobile`, `Office`, `Home`, `Fax`, `Other`):**
   * Say: *"Add another email sarah dot alt at acme dot io."* then *"Remove the second email."* — Verify `+` and `×` update both the DOM and **Live Inspector → email**.
   * Say: *"Add a home phone 415 555 0188."* then *"Change the second phone type to Fax."* and *"Remove 415 555 0188."* — Verify `add_additional_phone`, `set_phone_type`, and `remove_phone` drive the Selectize type dropdown + `+`/`×` buttons cleanly and sync **Live Inspector → phone**.
6. **Barge-In, Mid-Flow Correction, Clearing & Tangents:**
   * While the agent is speaking, interrupt: *"Wait—what's the capital of France? Also change the last name to O'Connor and clear description."* (You can also test an unsupported CRM ask such as *"Can you create an Opportunity?"*)
   * Verify agent audio stops immediately (`Barge-Ins` increments), the off-topic/out-of-scope question is answered concisely without resetting form state, `lastName` becomes `O'Connor`, `description` clears to `—`, and untouched fields remain intact.
7. **Cancel / Discard Draft (`cancel_contact`):**
   * Say: *"Cancel this contact."*
   * Verify the cursor clicks **Cancel** (confirming EspoCRM's discard dialog if shown), the form exits, **Live Inspector** slots reset to `—`, and confirmation is spoken only after tool completion.
8. **Save Contact & Duplicate-Warning Handling (`save_contact` & `forceDuplicate`):**
   * Say *"Create a new contact"*, fill *"First name Alex, last name M-E-R-C-E-R, email alex at acme dot io, phone 415 555 0188"*, and say *"Save it."* — Verify `#Contact/view/<id>` loads and the agent offers to post a Stream note.
   * Repeat *"Create a new contact"* with the same details and say *"Save it."* to trigger EspoCRM's duplicate dialog (`duplicate_warning`). Verify you can confirm *"Save anyway."* (`forceDuplicate: true`), OR edit a field (auto-dismisses the modal), OR cancel (`cancel_contact`).
9. **Post-Save In-Place Editing (`update_contact_fields` on `#Contact/view/<id>`):**
   * While viewing `#Contact/view/<id>`, say: *"Change the phone number to 415 555 0199."*
   * Verify the agent clicks **Edit** on the open record (`#Contact/edit/<id>`) rather than navigating to `#Contact/create`, updates only `phone`, and persists when you say *"Save it."*
10. **Post-Save Stream Follow-Up Note (`add_stream_note`):**
    * On `#Contact/view/<id>`, say: *"Add a stream note: Intro call scheduled for Monday."*
    * Verify the cursor opens the **Stream** tab if hidden, types the note, clicks **Post**, and the entry renders in EspoCRM's Stream panel.
11. **Mute, Text Fallback, English-Only Guard & Clean Teardown:**
    * Click **Mute Mic** (verify mic meter drops to `0%`) and type `Go to contacts list` in **Text fallback** → press **Send** (verify CRM navigates to `#Contact`).
    * Submit non-ASCII text (e.g., `Привіт`) in **Text fallback** to confirm the English-only guard rejects it (`Only English (ASCII) text is supported.`).
    * Click **Reconnect** or **Stop Voice Session** to verify clean WebSocket, Gemini Live, and Playwright Chromium teardown.
12. **Automated Verification Suite (Optional CLI Checks):**
    * `npm run typecheck` — strict TypeScript check (`tsc --noEmit`).
    * `npm test` — full unit and Express/WebSocket integration test suite.
    * `npm run smoke` — automated live Playwright + CDP screencast run against `demo.us.espocrm.com` (list navigation, cancel, multi-email `+`/`×`, multi-phone types/`+`/`×`, accounts, save, and Stream post).
