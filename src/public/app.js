import { createAudioController } from './audio.js';
import { createBrowserStt } from './speech-stt.js';
import { createThemeController } from './theme.js';
import { createTranscriptView } from './transcript.js';

const statusBadge = document.getElementById('statusBadge');
const errorBanner = document.getElementById('errorBanner');
const errorText = document.getElementById('errorText');
const reconnectBtn = document.getElementById('reconnectBtn');
const sessionBtn = document.getElementById('sessionBtn');
const muteBtn = document.getElementById('muteBtn');
const micLevelBar = document.getElementById('micLevelBar');
const textForm = document.getElementById('textForm');
const textInput = document.getElementById('textInput');
const ttfaBadge = document.getElementById('ttfaBadge');
const bargeInBadge = document.getElementById('bargeInBadge');
const toolLog = document.getElementById('toolLog');
const transcriptLog = document.getElementById('transcriptLog');
const crmUrlText = document.getElementById('crmUrlText');
const liveDot = document.getElementById('liveDot');
const crmCanvas = document.getElementById('crmCanvas');
const canvasOverlay = document.getElementById('canvasOverlay');
const canvasCtx = crmCanvas.getContext('2d');
const themeToggleBtn = document.getElementById('themeToggleBtn');

let sessionId = crypto.randomUUID();
let voiceWs = null;
let screenWs = null;
let sessionState = 'idle';
let lastSlots = {};
const toolElements = new Map();
const pendingTypedTexts = [];

const transcript = createTranscriptView(transcriptLog);

const theme = createThemeController(themeToggleBtn, {
  onThemeChange: (nextTheme) => {
    if (voiceWs?.readyState === WebSocket.OPEN) {
      voiceWs.send(JSON.stringify({ type: 'set_theme', theme: nextTheme }));
    }
  },
});

const audio = createAudioController({
  onPcmBuffer: (pcmBuffer) => {
    if (voiceWs?.readyState === WebSocket.OPEN) {
      voiceWs.send(pcmBuffer);
    }
  },
  onMicLevel: (pct) => {
    micLevelBar.style.width = `${pct}%`;
  },
});

const browserStt = createBrowserStt({
  isMuted: () => audio.isMuted(),
  isSessionRunning: () => sessionState === 'active' || sessionState === 'connecting',
  isPlaying: () => audio.isPlaying(),
  getLastPlaybackAt: () => audio.getLastPlaybackAt(),
  getRecentAssistantTexts: () => transcript.getRecentAssistantTexts(),
  onResult: (resultIndex, text, isFinal) =>
    transcript.renderBrowserUserResult(resultIndex, text, isFinal),
  onEchoDetected: (resultIndex) => transcript.removeBrowserUserResult(resultIndex),
  onClearResults: () => transcript.clearBrowserResults(),
});

function wsUrl(path) {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${path}?sessionId=${encodeURIComponent(sessionId)}`;
}

function setStatus(state) {
  sessionState = state;
  statusBadge.textContent = state;
  statusBadge.className = `status-pill status-${state}`;
  liveDot.classList.toggle('active', state === 'active');

  const isRunning = state === 'connecting' || state === 'active';
  sessionBtn.textContent = isRunning ? 'Stop Voice Session' : 'Start Voice Session';
  sessionBtn.classList.toggle('btn-danger', isRunning);
  sessionBtn.classList.toggle('btn-primary', !isRunning);
  muteBtn.disabled = state !== 'active' || !audio.hasMicStream();
}

function showError(message) {
  errorText.textContent = message;
  errorBanner.classList.remove('hidden');
}

function clearError() {
  errorBanner.classList.add('hidden');
  errorText.textContent = '';
}

function resetInspector() {
  toolElements.clear();
  toolLog.innerHTML = '';
  transcript.reset();
  pendingTypedTexts.length = 0;
  ttfaBadge.textContent = '—';
  bargeInBadge.textContent = '0';
  lastSlots = {};
}

function updateSlots(formState) {
  for (const key of [
    'salutationName',
    'firstName',
    'lastName',
    'accounts',
    'email',
    'phone',
    'description',
  ]) {
    const pill = document.querySelector(`.slot-pill[data-slot="${key}"]`);
    if (!pill) continue;
    const valEl = pill.querySelector('.slot-val');
    let raw = formState[key] ?? '';
    if (key === 'accounts') {
      const titles = formState.accountTitles && typeof formState.accountTitles === 'object'
        ? formState.accountTitles
        : {};
      raw = Array.isArray(formState.accounts)
        ? formState.accounts
            .filter(Boolean)
            .map((name) => (titles[name] ? `${name} (${titles[name]})` : name))
            .join(', ')
        : '';
    } else if (key === 'email') {
      const extras = Array.isArray(formState.additionalEmails)
        ? formState.additionalEmails.filter(Boolean)
        : [];
      raw = [raw, ...extras].filter(Boolean).join(', ');
    } else if (key === 'phone') {
      const phoneEntries = [];
      if (formState.phone) {
        phoneEntries.push(
          formState.phoneType ? `${formState.phone} (${formState.phoneType})` : formState.phone,
        );
      }
      if (Array.isArray(formState.additionalPhones)) {
        for (const extra of formState.additionalPhones) {
          if (extra?.number) {
            phoneEntries.push(extra.type ? `${extra.number} (${extra.type})` : extra.number);
          }
        }
      }
      if (phoneEntries.length > 0) {
        raw = phoneEntries.join(', ');
      } else {
        raw = formState.phoneType && formState.phoneType !== 'Mobile' ? `(${formState.phoneType})` : '';
      }
    }
    const display = raw ? raw : '—';
    if (lastSlots[key] !== raw) {
      pill.classList.remove('changed');
      void pill.offsetWidth;
      pill.classList.add('changed');
      setTimeout(() => pill.classList.remove('changed'), 1200);
    }
    valEl.textContent = display;
    valEl.title = display;
    lastSlots[key] = raw;
  }
}

function renderToolEvent(event) {
  let li = toolElements.get(event.id);
  if (!li) {
    li = document.createElement('li');
    li.className = 'tool-item';
    toolElements.set(event.id, li);
    toolLog.appendChild(li);
  }

  const durationText = typeof event.durationMs === 'number' ? `${event.durationMs}ms` : '...';
  li.innerHTML = '';

  const nameSpan = document.createElement('span');
  nameSpan.textContent = event.name;

  const rightSpan = document.createElement('span');
  rightSpan.style.display = 'flex';
  rightSpan.style.gap = '6px';
  rightSpan.style.alignItems = 'center';

  const timeSpan = document.createElement('span');
  timeSpan.className = 'tool-time';
  timeSpan.textContent = durationText;

  const statusSpan = document.createElement('span');
  statusSpan.className = `tool-status tool-status-${event.status}`;
  statusSpan.textContent = event.status;

  rightSpan.append(timeSpan, statusSpan);
  li.append(nameSpan, rightSpan);
  toolLog.scrollTop = toolLog.scrollHeight;
}

function handleVoiceJson(msg) {
  switch (msg.type) {
    case 'session_status':
      setStatus(msg.state);
      break;
    case 'state_update':
      updateSlots(msg.formState);
      break;
    case 'tool_event':
      transcript.finalize('user');
      renderToolEvent(msg);
      break;
    case 'transcript':
      if (msg.role === 'user' && browserStt.isActive()) {
        const trimmed = (msg.text || '').trim();
        const matchIdx = trimmed ? pendingTypedTexts.indexOf(trimmed) : -1;
        if (msg.isFinal && matchIdx !== -1) {
          pendingTypedTexts.splice(matchIdx, 1);
          transcript.append(msg.role, msg.text, msg.isFinal);
        }
      } else {
        transcript.append(msg.role, msg.text, msg.isFinal);
      }
      break;
    case 'latency':
      ttfaBadge.textContent = msg.ttfaMs > 0 ? `${msg.ttfaMs}ms` : ttfaBadge.textContent;
      bargeInBadge.textContent = String(msg.bargeInCount ?? 0);
      break;
    case 'interrupt':
      transcript.finalize('user');
      transcript.finalize('assistant');
      audio.clearPlayback();
      break;
    case 'url_update':
      crmUrlText.textContent = msg.url;
      break;
    case 'error':
      showError(msg.message);
      break;
  }
}

async function renderScreenFrame(blob) {
  try {
    const bitmap = await createImageBitmap(blob);
    if (crmCanvas.width !== bitmap.width || crmCanvas.height !== bitmap.height) {
      crmCanvas.width = bitmap.width;
      crmCanvas.height = bitmap.height;
    }
    canvasCtx.drawImage(bitmap, 0, 0);
    bitmap.close();
    canvasOverlay.classList.add('hidden');
  } catch {
    // Ignore transient malformed frames
  }
}

async function connectSession({ withMic = true } = {}) {
  clearError();
  resetInspector();
  setStatus('connecting');
  sessionId = crypto.randomUUID();
  audio.ensurePlaybackContext();

  screenWs = new WebSocket(wsUrl('/ws/screen'));
  screenWs.binaryType = 'blob';
  screenWs.onmessage = (ev) => {
    if (ev.data instanceof Blob) {
      void renderScreenFrame(ev.data);
    }
  };

  voiceWs = new WebSocket(wsUrl('/ws/voice'));
  voiceWs.binaryType = 'arraybuffer';

  await new Promise((resolve, reject) => {
    voiceWs.onopen = () => resolve();
    voiceWs.onerror = () => reject(new Error('Failed to connect to voice bridge.'));
  });

  voiceWs.onmessage = (ev) => {
    if (ev.data instanceof ArrayBuffer) {
      audio.enqueuePcm24k(ev.data);
      return;
    }
    try {
      handleVoiceJson(JSON.parse(ev.data));
    } catch {
      // ignore non-JSON text
    }
  };

  voiceWs.onclose = () => {
    void stopSession({ sendStop: false });
  };

  voiceWs.send(JSON.stringify({ type: 'start' }));
  voiceWs.send(JSON.stringify({ type: 'set_theme', theme: theme.getTheme() }));
  if (withMic) {
    try {
      await audio.startMic();
      muteBtn.textContent = 'Mute Mic';
      muteBtn.disabled = false;
      browserStt.start();
    } catch (err) {
      showError(`Mic unavailable (${err.message}). You can still use the text fallback.`);
    }
  }
}

async function stopSession({ sendStop = true } = {}) {
  browserStt.stop();
  await audio.stopMic();
  audio.clearPlayback();

  if (voiceWs) {
    if (sendStop && voiceWs.readyState === WebSocket.OPEN) {
      voiceWs.send(JSON.stringify({ type: 'stop' }));
    }
    voiceWs.onclose = null;
    if (voiceWs.readyState <= WebSocket.OPEN) {
      voiceWs.close();
    }
    voiceWs = null;
  }

  if (screenWs) {
    if (screenWs.readyState <= WebSocket.OPEN) {
      screenWs.close();
    }
    screenWs = null;
  }

  setStatus('idle');
}

sessionBtn.addEventListener('click', () => {
  if (sessionState === 'connecting' || sessionState === 'active') {
    void stopSession();
  } else {
    void connectSession({ withMic: true }).catch((err) => {
      showError(err.message);
      setStatus('closed');
    });
  }
});

reconnectBtn.addEventListener('click', () => {
  void stopSession({ sendStop: false }).then(() =>
    connectSession({ withMic: true }).catch((err) => {
      showError(err.message);
      setStatus('closed');
    }),
  );
});

muteBtn.addEventListener('click', () => {
  const muted = audio.toggleMute();
  muteBtn.textContent = muted ? 'Unmute Mic' : 'Mute Mic';
  if (muted) {
    browserStt.stop({ preserveIntent: true });
  } else if (browserStt.shouldRun() || sessionState === 'active') {
    browserStt.start();
  }
});

textForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const text = textInput.value.trim();
  if (!text) return;
  textInput.value = '';
  audio.ensurePlaybackContext();

  if (!voiceWs || voiceWs.readyState !== WebSocket.OPEN) {
    try {
      await connectSession({ withMic: false });
    } catch (err) {
      showError(err.message);
      return;
    }
  }

  pendingTypedTexts.push(text);
  if (pendingTypedTexts.length > 20) {
    pendingTypedTexts.shift();
  }
  voiceWs.send(JSON.stringify({ type: 'text_input', text }));
});
