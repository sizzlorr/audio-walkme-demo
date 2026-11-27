const DEFAULT_ECHO_GRACE_MS = 4000;

export function normalizeEchoText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isAssistantEcho(
  text,
  {
    isPlaying,
    lastPlaybackAt,
    recentAssistantTexts,
    now = Date.now(),
    graceMs = DEFAULT_ECHO_GRACE_MS,
  },
) {
  const withinPlaybackWindow = isPlaying || now - lastPlaybackAt <= graceMs;
  if (!withinPlaybackWindow) return false;
  const spoken = normalizeEchoText(text);
  if (!spoken) return false;
  const spokenWords = spoken.split(' ');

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

export function createBrowserStt({
  isMuted,
  isSessionRunning,
  isPlaying,
  getLastPlaybackAt,
  getRecentAssistantTexts,
  onResult,
  onEchoDetected,
  onClearResults,
}) {
  const SpeechRecognitionCtor =
    window.SpeechRecognition || window.webkitSpeechRecognition || null;
  let speechRecognition = null;
  let active = false;
  let desired = false;
  let restartTimer = null;

  function stop({ preserveIntent = false } = {}) {
    if (!preserveIntent) {
      desired = false;
    }
    active = false;
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    onClearResults?.();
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

  function start() {
    if (!SpeechRecognitionCtor) return;
    stop();
    desired = true;

    const rec = new SpeechRecognitionCtor();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      if (speechRecognition !== rec) return;
      active = true;
      onClearResults?.();
    };

    rec.onresult = (ev) => {
      if (speechRecognition !== rec || isMuted()) return;
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const res = ev.results[i];
        const text = (res?.[0]?.transcript ?? '').trim();
        if (!text) continue;
        if (
          isAssistantEcho(text, {
            isPlaying: isPlaying(),
            lastPlaybackAt: getLastPlaybackAt(),
            recentAssistantTexts: getRecentAssistantTexts(),
          })
        ) {
          onEchoDetected?.(i);
          continue;
        }
        onResult?.(i, text, Boolean(res.isFinal));
      }
    };

    rec.onerror = (ev) => {
      if (speechRecognition !== rec) return;
      if (ev.error === 'no-speech' || ev.error === 'aborted') {
        return;
      }
      desired = false;
      active = false;
      onClearResults?.();
    };

    rec.onend = () => {
      if (speechRecognition !== rec) return;
      onClearResults?.();
      if (desired && !isMuted() && isSessionRunning()) {
        restartTimer = setTimeout(() => {
          restartTimer = null;
          if (desired && !isMuted() && speechRecognition === rec) {
            try {
              rec.start();
            } catch {
              desired = false;
              active = false;
            }
          }
        }, 150);
      } else {
        active = false;
      }
    };

    speechRecognition = rec;
    try {
      rec.start();
    } catch {
      desired = false;
      active = false;
      speechRecognition = null;
    }
  }

  return {
    start,
    stop,
    isActive: () => active,
    shouldRun: () => desired,
  };
}
