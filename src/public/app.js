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

const THEME_STORAGE_KEY = 'cw_ui_theme';
let currentTheme = 'loft';
try {
  if (localStorage.getItem(THEME_STORAGE_KEY) === 'lego') {
    currentTheme = 'lego';
  }
} catch {
  // ignore storage errors
}

function applyTheme(theme, { persist = true, notifyServer = true } = {}) {
  currentTheme = theme === 'lego' ? 'lego' : 'loft';
  document.documentElement.dataset.theme = currentTheme;
  if (themeToggleBtn) {
    const isLego = currentTheme === 'lego';
    themeToggleBtn.setAttribute('aria-pressed', String(isLego));
    themeToggleBtn.title = isLego ? 'Switch to Loft theme' : 'Switch to LEGO theme';
  }
  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, currentTheme);
    } catch {
      // ignore storage errors
    }
  }
  if (notifyServer && voiceWs?.readyState === WebSocket.OPEN) {
    voiceWs.send(JSON.stringify({ type: 'set_theme', theme: currentTheme }));
  }
}

applyTheme(currentTheme, { persist: false, notifyServer: false });

let sessionId = crypto.randomUUID();
let voiceWs = null;
let screenWs = null;
let sessionState = 'idle';
let lastSlots = {};
const toolElements = new Map();
const activeTranscriptBubbles = { user: null, assistant: null };

const SpeechRecognitionCtor =
  window.SpeechRecognition || window.webkitSpeechRecognition || null;
let speechRecognition = null;
let browserSttActive = false;
let browserSttShouldRun = false;
let browserSttRestartTimer = null;
const browserResultBubbles = new Map();
const pendingTypedTexts = [];
const recentAssistantTexts = [];
let lastTrackedAssistantBubble = null;

const ECHO_GRACE_MS = 4000;
let lastPlaybackAt = 0;

let captureCtx = null;
let micStream = null;
let micSource = null;
let workletNode = null;
let silentGain = null;
let isMuted = false;

let playbackCtx = null;
let nextPlayTime = 0;
const activePlaybackSources = new Set();

function ensurePlaybackContext() {
  if (!playbackCtx || playbackCtx.state === 'closed') {
    playbackCtx = new AudioContext({ sampleRate: 24000 });
    nextPlayTime = 0;
  }
  if (playbackCtx.state === 'suspended') {
    void playbackCtx.resume();
  }
  return playbackCtx;
}

const audioState = {
  enqueuePcm24k(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 2) return;
    const ctx = ensurePlaybackContext();
    const int16 = new Int16Array(arrayBuffer);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i += 1) {
      float32[i] = int16[i] / 32768;
    }

    const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime, nextPlayTime);
    nextPlayTime = startAt + audioBuffer.duration;
    lastPlaybackAt = Date.now();
    activePlaybackSources.add(source);

    source.onended = () => {
      activePlaybackSources.delete(source);
      lastPlaybackAt = Date.now();
      source.disconnect();
    };
    source.start(startAt);
  },

  clearPlayback() {
    lastPlaybackAt = Date.now();
    for (const source of activePlaybackSources) {
      try {
        source.stop();
      } catch {
        // already stopped
      }
      source.disconnect();
    }
    activePlaybackSources.clear();
    nextPlayTime = 0;
  },

  async startMic() {
    await audioState.stopMic();
    isMuted = false;
    muteBtn.textContent = 'Mute Mic';

    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    captureCtx = new AudioContext();
    if (captureCtx.state === 'suspended') {
      await captureCtx.resume();
    }
    await captureCtx.audioWorklet.addModule('pcm-processor.js');

    micSource = captureCtx.createMediaStreamSource(micStream);
    workletNode = new AudioWorkletNode(captureCtx, 'pcm-capture-processor');
    silentGain = captureCtx.createGain();
    silentGain.gain.value = 0;

    workletNode.port.onmessage = (ev) => {
      const { pcmBuffer, rms } = ev.data || {};
      if (typeof rms === 'number') {
        const pct = isMuted ? 0 : Math.min(100, Math.round(rms * 350));
        micLevelBar.style.width = `${pct}%`;
      }
      if (!isMuted && pcmBuffer instanceof ArrayBuffer && voiceWs?.readyState === WebSocket.OPEN) {
        voiceWs.send(pcmBuffer);
      }
    };

    micSource.connect(workletNode);
    workletNode.connect(silentGain);
    silentGain.connect(captureCtx.destination);
    startBrowserStt();
  },

  async stopMic() {
    stopBrowserStt();
    if (workletNode) {
      workletNode.port.onmessage = null;
      workletNode.disconnect();
      workletNode = null;
    }
    if (micSource) {
      micSource.disconnect();
      micSource = null;
    }
    if (silentGain) {
      silentGain.disconnect();
      silentGain = null;
    }
    if (micStream) {
      for (const track of micStream.getTracks()) {
        track.stop();
      }
      micStream = null;
    }
    if (captureCtx) {
      await captureCtx.close().catch(() => undefined);
      captureCtx = null;
    }
    isMuted = false;
    micLevelBar.style.width = '0%';
  },

  toggleMute() {
    isMuted = !isMuted;
    workletNode?.port.postMessage({ type: 'mute', muted: isMuted });
    if (isMuted) {
      micLevelBar.style.width = '0%';
      stopBrowserStt({ preserveIntent: true });
    } else if (browserSttShouldRun || sessionState === 'active') {
      startBrowserStt();
    }
    return isMuted;
  },
};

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
  muteBtn.disabled = state !== 'active' || !micStream;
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
  transcriptLog.innerHTML = '';
  activeTranscriptBubbles.user = null;
  activeTranscriptBubbles.assistant = null;
  browserResultBubbles.clear();
  pendingTypedTexts.length = 0;
  recentAssistantTexts.length = 0;
  lastTrackedAssistantBubble = null;
  lastPlaybackAt = 0;
  ttfaBadge.textContent = '—';
  bargeInBadge.textContent = '0';
  lastSlots = {};
}

function updateSlots(formState) {
  for (const key of ['firstName', 'lastName', 'email', 'phone', 'description']) {
    const pill = document.querySelector(`.slot-pill[data-slot="${key}"]`);
    if (!pill) continue;
    const valEl = pill.querySelector('.slot-val');
    let raw = formState[key] ?? '';
    if (key === 'email') {
      const extras = Array.isArray(formState.additionalEmails)
        ? formState.additionalEmails.filter(Boolean)
        : [];
      raw = [raw, ...extras].filter(Boolean).join(', ');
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

function createTranscriptBubble(role) {
  const bubble = document.createElement('div');
  bubble.className = `msg msg-${role}`;
  const roleEl = document.createElement('div');
  roleEl.className = 'msg-role';
  roleEl.textContent = role;
  const bodyEl = document.createElement('div');
  bodyEl.className = 'msg-body';
  bubble.append(roleEl, bodyEl);
  transcriptLog.appendChild(bubble);
  return bubble;
}

function normalizeEchoText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isAssistantEcho(text) {
  const withinPlaybackWindow =
    activePlaybackSources.size > 0 || Date.now() - lastPlaybackAt <= ECHO_GRACE_MS;
  if (!withinPlaybackWindow) return false;
  const spoken = normalizeEchoText(text);
  if (!spoken) return false;
  const spokenWords = spoken.split(' ');
  const isPlaying = activePlaybackSources.size > 0;

  for (const recent of recentAssistantTexts) {
    const assistantNorm = normalizeEchoText(recent);
    if (!assistantNorm) continue;
    if (assistantNorm.includes(spoken) && (isPlaying || spokenWords.length >= 3)) {
      return true;
    }
    if (spokenWords.length >= 3) {
      const assistantWordSet = new Set(assistantNorm.split(' '));
      let matched = 0;
      for (const word of spokenWords) {
        if (assistantWordSet.has(word)) matched += 1;
      }
      if (matched / spokenWords.length >= 0.65) {
        return true;
      }
    }
  }
  return false;
}

function renderBrowserUserResult(resultIndex, transcript, isFinal) {
  let bubble = browserResultBubbles.get(resultIndex);
  if (!bubble || !bubble.isConnected) {
    finalizeTranscriptBubble('assistant');
    finalizeTranscriptBubble('user');
    bubble = createTranscriptBubble('user');
    browserResultBubbles.set(resultIndex, bubble);
    activeTranscriptBubbles.user = bubble;
  }

  bubble.querySelector('.msg-body').textContent = transcript;

  if (isFinal) {
    browserResultBubbles.delete(resultIndex);
    if (activeTranscriptBubbles.user === bubble) {
      finalizeTranscriptBubble('user');
    } else {
      const prev = bubble.previousElementSibling;
      const bodyText = bubble.querySelector('.msg-body')?.textContent?.trim() ?? '';
      const prevText = prev?.querySelector('.msg-body')?.textContent?.trim() ?? '';
      if (!bodyText || (prev?.classList.contains('msg-user') && prevText === bodyText)) {
        bubble.remove();
      }
    }
  }

  transcriptLog.scrollTop = transcriptLog.scrollHeight;
}

function stopBrowserStt({ preserveIntent = false } = {}) {
  if (!preserveIntent) {
    browserSttShouldRun = false;
  }
  browserSttActive = false;
  if (browserSttRestartTimer) {
    clearTimeout(browserSttRestartTimer);
    browserSttRestartTimer = null;
  }
  browserResultBubbles.clear();
  if (speechRecognition) {
    const rec = speechRecognition;
    speechRecognition = null;
    rec.onstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    try {
      rec.abort();
    } catch {
      // ignore abort errors
    }
  }
}

function startBrowserStt() {
  if (!SpeechRecognitionCtor) return;
  stopBrowserStt();
  browserSttShouldRun = true;

  const rec = new SpeechRecognitionCtor();
  rec.lang = 'en-US';
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;

  rec.onstart = () => {
    if (speechRecognition !== rec) return;
    browserSttActive = true;
    browserResultBubbles.clear();
  };

  rec.onresult = (ev) => {
    if (speechRecognition !== rec || isMuted) return;
    for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
      const res = ev.results[i];
      const text = (res?.[0]?.transcript ?? '').trim();
      if (!text) continue;
      if (isAssistantEcho(text)) {
        const existing = browserResultBubbles.get(i);
        if (existing) {
          if (activeTranscriptBubbles.user === existing) {
            activeTranscriptBubbles.user = null;
          }
          existing.remove();
          browserResultBubbles.delete(i);
        }
        continue;
      }
      renderBrowserUserResult(i, text, Boolean(res.isFinal));
    }
  };

  rec.onerror = (ev) => {
    if (speechRecognition !== rec) return;
    if (ev.error === 'no-speech' || ev.error === 'aborted') {
      return;
    }
    browserSttShouldRun = false;
    browserSttActive = false;
    browserResultBubbles.clear();
  };

  rec.onend = () => {
    if (speechRecognition !== rec) return;
    browserResultBubbles.clear();
    if (
      browserSttShouldRun &&
      !isMuted &&
      (sessionState === 'active' || sessionState === 'connecting')
    ) {
      browserSttRestartTimer = setTimeout(() => {
        browserSttRestartTimer = null;
        if (browserSttShouldRun && !isMuted && speechRecognition === rec) {
          try {
            rec.start();
          } catch {
            browserSttShouldRun = false;
            browserSttActive = false;
          }
        }
      }, 150);
    } else {
      browserSttActive = false;
    }
  };

  speechRecognition = rec;
  try {
    rec.start();
  } catch {
    browserSttShouldRun = false;
    browserSttActive = false;
    speechRecognition = null;
  }
}

function finalizeTranscriptBubble(role) {
  const bubble = activeTranscriptBubbles[role];
  activeTranscriptBubbles[role] = null;
  if (!bubble || !bubble.isConnected) return;
  const bodyText = bubble.querySelector('.msg-body')?.textContent?.trim() ?? '';
  if (!bodyText) {
    bubble.remove();
    return;
  }
  const prev = bubble.previousElementSibling;
  const prevText = prev?.querySelector('.msg-body')?.textContent?.trim() ?? '';
  if (prev?.classList.contains(`msg-${role}`) && prevText === bodyText) {
    bubble.remove();
  }
}

function appendTranscript(role, text, isFinal) {
  const otherRole = role === 'user' ? 'assistant' : 'user';
  finalizeTranscriptBubble(otherRole);

  let bubble = activeTranscriptBubbles[role];
  if (bubble && bubble !== transcriptLog.lastElementChild) {
    bubble = null;
    activeTranscriptBubbles[role] = null;
  }

  if (!text) {
    if (isFinal) {
      finalizeTranscriptBubble(role);
    }
    return;
  }

  if (!bubble) {
    const prevBubble = transcriptLog.lastElementChild;
    const prevText = prevBubble?.querySelector('.msg-body')?.textContent?.trim() ?? '';
    if (
      isFinal &&
      prevBubble?.classList.contains(`msg-${role}`) &&
      prevText === text.trim()
    ) {
      return;
    }

    bubble = createTranscriptBubble(role);
    activeTranscriptBubbles[role] = bubble;
  }

  const body = bubble.querySelector('.msg-body');
  if (!(isFinal && text.trim() && body.textContent.trim() === text.trim())) {
    body.textContent += text;
  }
  if (role === 'assistant') {
    const bodyText = body.textContent.trim();
    if (bodyText) {
      if (lastTrackedAssistantBubble === bubble && recentAssistantTexts.length > 0) {
        recentAssistantTexts[recentAssistantTexts.length - 1] = bodyText;
      } else {
        lastTrackedAssistantBubble = bubble;
        recentAssistantTexts.push(bodyText);
        if (recentAssistantTexts.length > 3) {
          recentAssistantTexts.shift();
        }
      }
    }
  }
  if (isFinal) {
    finalizeTranscriptBubble(role);
  }
  transcriptLog.scrollTop = transcriptLog.scrollHeight;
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
      finalizeTranscriptBubble('user');
      renderToolEvent(msg);
      break;
    case 'transcript':
      if (msg.role === 'user' && browserSttActive) {
        const trimmed = (msg.text || '').trim();
        const matchIdx = trimmed ? pendingTypedTexts.indexOf(trimmed) : -1;
        if (msg.isFinal && matchIdx !== -1) {
          pendingTypedTexts.splice(matchIdx, 1);
          appendTranscript(msg.role, msg.text, msg.isFinal);
        }
      } else {
        appendTranscript(msg.role, msg.text, msg.isFinal);
      }
      break;
    case 'latency':
      ttfaBadge.textContent = msg.ttfaMs > 0 ? `${msg.ttfaMs}ms` : ttfaBadge.textContent;
      bargeInBadge.textContent = String(msg.bargeInCount ?? 0);
      break;
    case 'interrupt':
      finalizeTranscriptBubble('user');
      finalizeTranscriptBubble('assistant');
      audioState.clearPlayback();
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
  ensurePlaybackContext();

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
      audioState.enqueuePcm24k(ev.data);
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
  voiceWs.send(JSON.stringify({ type: 'set_theme', theme: currentTheme }));
  if (withMic) {
    try {
      await audioState.startMic();
      muteBtn.disabled = false;
    } catch (err) {
      showError(`Mic unavailable (${err.message}). You can still use the text fallback.`);
    }
  }
}

async function stopSession({ sendStop = true } = {}) {
  await audioState.stopMic();
  audioState.clearPlayback();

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
  const muted = audioState.toggleMute();
  muteBtn.textContent = muted ? 'Unmute Mic' : 'Mute Mic';
});

themeToggleBtn?.addEventListener('click', () => {
  applyTheme(currentTheme === 'lego' ? 'loft' : 'lego');
});

textForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const text = textInput.value.trim();
  if (!text) return;
  textInput.value = '';
  ensurePlaybackContext();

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
