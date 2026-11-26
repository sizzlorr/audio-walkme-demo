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
* **Design Docs:** [`docs/SPEC.md`](docs/SPEC.md) · [`AGENT.md`](AGENT.md) · [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md)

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

## 60-Second Evaluator Test Script

Start the app (`npm run dev` or `npm run build && npm start`) and open `http://127.0.0.1:3000`:

1. **Guided Navigation:** Click **Start Voice Session** (or type in the **Text fallback** input) and say: *"Walk me through creating a new contact."*
   * Verify the right-hand `<canvas>` logs into EspoCRM, navigates to `#Contact/create`, and the agent asks concisely for contact details.
2. **Live Slot Filling & Corrections:** Say: *"First name Sarah, last name J-E-N-K-I-N-S-O-N, email sarah at acme dot io, phone 415 555 0192."*
   * Verify normalized values appear in **Live Inspector → Contact Slots**, fields highlight visually before typing on the canvas, and `tool_event` timings are logged.
3. **Barge-In & Off-Topic Tangent:** While the agent is speaking, interrupt and ask: *"Wait—what's the capital of France? Also change the email to sarah.j at acme dot io and clear description."*
   * Verify agent audio halts immediately (`Barge-Ins` increments), the off-topic question is answered in one sentence without resetting form state, and `email` updates live.
4. **Save, Duplicate Modal & Stream Note:** Say: *"Save it."* If EspoCRM flags a duplicate contact, confirm *"Save anyway."* Once `#Contact/view/<id>` appears, accept the offer to post a follow-up Stream note (e.g., *"Intro call scheduled for Monday."*).
