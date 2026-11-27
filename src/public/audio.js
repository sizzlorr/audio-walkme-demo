export function createAudioController({ onPcmBuffer, onMicLevel } = {}) {
  let captureCtx = null;
  let micStream = null;
  let micSource = null;
  let workletNode = null;
  let silentGain = null;
  let muted = false;

  let playbackCtx = null;
  let nextPlayTime = 0;
  const activePlaybackSources = new Set();
  let lastPlaybackAt = 0;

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

  function enqueuePcm24k(arrayBuffer) {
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
  }

  function clearPlayback() {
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
  }

  async function stopMic() {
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
    muted = false;
    onMicLevel?.(0);
  }

  async function startMic() {
    await stopMic();
    muted = false;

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
        onMicLevel?.(muted ? 0 : Math.min(100, Math.round(rms * 350)));
      }
      if (!muted && pcmBuffer instanceof ArrayBuffer) {
        onPcmBuffer?.(pcmBuffer);
      }
    };

    micSource.connect(workletNode);
    workletNode.connect(silentGain);
    silentGain.connect(captureCtx.destination);
  }

  function toggleMute() {
    muted = !muted;
    workletNode?.port.postMessage({ type: 'mute', muted });
    if (muted) {
      onMicLevel?.(0);
    }
    return muted;
  }

  return {
    ensurePlaybackContext,
    enqueuePcm24k,
    clearPlayback,
    startMic,
    stopMic,
    toggleMute,
    isMuted: () => muted,
    hasMicStream: () => Boolean(micStream),
    isPlaying: () => activePlaybackSources.size > 0,
    getLastPlaybackAt: () => lastPlaybackAt,
  };
}
