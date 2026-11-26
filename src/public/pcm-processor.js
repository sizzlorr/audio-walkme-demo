const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 960; // 60 ms at 16 kHz (within 40-100 ms budget)

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.muted = false;
    this.chunk = new Int16Array(CHUNK_SAMPLES);
    this.chunkOffset = 0;
    this.sumSquares = 0;
    this.phase = 0;
    this.lastSample = 0;
    this.hasLastSample = false;

    this.port.onmessage = (ev) => {
      if (ev.data?.type === 'mute') {
        this.muted = Boolean(ev.data.muted);
        if (this.muted) {
          this.chunkOffset = 0;
          this.sumSquares = 0;
        }
      }
    };
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel || channel.length === 0) {
      return true;
    }

    if (this.muted) {
      this.lastSample = channel[channel.length - 1];
      this.hasLastSample = true;
      return true;
    }

    const ratio = sampleRate / TARGET_SAMPLE_RATE;

    if (Math.abs(ratio - 1) < 1e-6) {
      for (let i = 0; i < channel.length; i += 1) {
        this.pushSample(channel[i]);
      }
    } else {
      const prev = this.hasLastSample ? this.lastSample : channel[0];
      let pos = this.phase;

      while (pos < channel.length) {
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = idx === 0 ? prev : channel[idx - 1];
        const s1 = channel[idx];
        const interp = s0 + (s1 - s0) * frac;
        this.pushSample(interp);
        pos += ratio;
      }

      this.phase = pos - channel.length;
      this.lastSample = channel[channel.length - 1];
      this.hasLastSample = true;
    }

    return true;
  }

  pushSample(floatSample) {
    const clamped = Math.max(-1, Math.min(1, floatSample));
    this.sumSquares += clamped * clamped;
    this.chunk[this.chunkOffset] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    this.chunkOffset += 1;

    if (this.chunkOffset === CHUNK_SAMPLES) {
      const rms = Math.sqrt(this.sumSquares / CHUNK_SAMPLES);
      const out = this.chunk;
      this.chunk = new Int16Array(CHUNK_SAMPLES);
      this.chunkOffset = 0;
      this.sumSquares = 0;
      this.port.postMessage({ pcmBuffer: out.buffer, rms }, [out.buffer]);
    }
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
