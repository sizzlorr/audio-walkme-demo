import { WebSocket } from 'ws';
import { CrmActionRunner } from './crm/actions.js';
import {
  createEmptyFormState,
  type CrmController,
  type ScreencastFrame,
  type ServerWsEvent,
  type ToolResponsePayload,
  type VoiceSession,
  type VoiceSessionEvent,
} from './types.js';
import { validateClientWsMessage } from './utils/validation.js';

const SCREEN_BACKPRESSURE_BYTES = 256 * 1024;
const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60 * 1000;

export class Session {
  readonly id: string;
  private readonly crm: CrmController;
  private readonly voice: VoiceSession;
  private readonly actions: CrmActionRunner;
  private readonly onDisposed: (id: string) => void;
  private readonly idleTimeoutMs: number;
  private voiceWs: WebSocket | null = null;
  private screenWs: WebSocket | null = null;
  private unsubVoice: (() => void) | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private startingPromise: Promise<void> | null = null;
  private disposed = false;
  private lastUrl = '';
  private lastFrame: ScreencastFrame | null = null;
  private inFlightToolBatches = 0;
  private pendingToolResponses: ToolResponsePayload[] = [];
  private readonly cancelledToolIds = new Set<string>();

  constructor(options: {
    id: string;
    crm: CrmController;
    voice: VoiceSession;
    idleTimeoutMs?: number;
    onDisposed: (id: string) => void;
  }) {
    this.id = options.id;
    this.crm = options.crm;
    this.voice = options.voice;
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.onDisposed = options.onDisposed;
    this.actions = new CrmActionRunner(this.crm, (event) => this.sendVoiceEvent(event));
    this.touch();
  }

  private touch(): void {
    if (this.disposed) return;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
    }
    this.idleTimer = setTimeout(() => {
      this.sendVoiceEvent({
        type: 'error',
        message: 'Session timed out due to inactivity.',
        recoverable: true,
      });
      void this.dispose();
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  attachVoiceSocket(ws: WebSocket): void {
    if (this.disposed) {
      ws.close(1011, 'Session disposed');
      return;
    }

    if (
      this.voiceWs &&
      this.voiceWs !== ws &&
      this.voiceWs.readyState <= WebSocket.OPEN
    ) {
      this.voiceWs.close(1000, 'Replaced by new connection');
    }

    this.voiceWs = ws;
    this.sendVoiceEvent({
      type: 'session_status',
      state: this.started ? 'active' : 'idle',
    });

    ws.on('message', (data, isBinary) => {
      this.touch();
      if (isBinary) {
        if (!this.started) return;
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        this.voice.sendAudioPcm(buf);
        return;
      }

      const rawText = typeof data === 'string' ? data : data.toString('utf8');
      const parsed = validateClientWsMessage(rawText);
      if (!parsed.ok) {
        this.sendVoiceEvent({ type: 'error', message: parsed.error, recoverable: true });
        return;
      }

      switch (parsed.value.type) {
        case 'start':
          void this.start();
          break;
        case 'stop':
          void this.dispose();
          break;
        case 'set_theme':
          this.crm.setTheme?.(parsed.value.theme);
          break;
        case 'text_input':
          if (!this.started) {
            void this.start().then(() => {
              if (!this.disposed) {
                this.voice.sendTextTurn(parsed.value.type === 'text_input' ? parsed.value.text : '');
              }
            });
          } else {
            this.voice.sendTextTurn(parsed.value.text);
          }
          break;
        case 'ping':
          break;
      }
    });

    ws.on('close', () => {
      if (this.voiceWs === ws) {
        this.voiceWs = null;
        void this.dispose();
      }
    });

    ws.on('error', () => {
      if (this.voiceWs === ws) {
        void this.dispose();
      }
    });
  }

  attachScreenSocket(ws: WebSocket): void {
    if (this.disposed) {
      ws.close(1011, 'Session disposed');
      return;
    }

    if (
      this.screenWs &&
      this.screenWs !== ws &&
      this.screenWs.readyState <= WebSocket.OPEN
    ) {
      this.screenWs.close(1000, 'Replaced by new connection');
    }

    this.screenWs = ws;
    if (
      this.lastFrame &&
      ws.readyState === WebSocket.OPEN &&
      ws.bufferedAmount <= SCREEN_BACKPRESSURE_BYTES
    ) {
      ws.send(this.lastFrame.jpeg, { binary: true });
    }
    ws.on('close', () => {
      if (this.screenWs === ws) {
        this.screenWs = null;
      }
    });
    ws.on('error', () => {
      if (this.screenWs === ws) {
        this.screenWs = null;
      }
    });
  }

  async start(): Promise<void> {
    if (this.disposed || this.started) return;
    if (this.startingPromise) return this.startingPromise;

    this.startingPromise = (async () => {
      this.sendVoiceEvent({ type: 'session_status', state: 'connecting' });
      try {
        this.unsubVoice = this.voice.onEvent((event) => this.handleVoiceEvent(event));
        await Promise.all([
          this.voice.connect(),
          this.crm.startScreencast((frame) => this.handleScreencastFrame(frame)),
        ]);
        if (this.disposed) return;

        this.started = true;
        this.sendVoiceEvent({ type: 'session_status', state: 'active' });
        this.sendVoiceEvent({ type: 'state_update', formState: createEmptyFormState() });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to start live session.';
        this.sendVoiceEvent({ type: 'error', message, recoverable: true });
        await this.dispose();
      } finally {
        this.startingPromise = null;
      }
    })();

    return this.startingPromise;
  }

  private handleScreencastFrame(frame: ScreencastFrame): void {
    if (this.disposed) return;
    this.lastFrame = frame;

    if (frame.url && frame.url !== 'about:blank' && frame.url !== this.lastUrl) {
      this.lastUrl = frame.url;
      this.sendVoiceEvent({ type: 'url_update', url: frame.url });
    }

    const ws = this.screenWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > SCREEN_BACKPRESSURE_BYTES) {
      return;
    }
    ws.send(frame.jpeg, { binary: true });
  }

  private handleVoiceEvent(event: VoiceSessionEvent): void {
    if (this.disposed) return;
    this.touch();

    switch (event.type) {
      case 'audio': {
        const ws = this.voiceWs;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(event.pcm24k, { binary: true });
        }
        break;
      }
      case 'transcript':
        this.sendVoiceEvent({
          type: 'transcript',
          role: event.role,
          text: event.text,
          isFinal: event.isFinal,
        });
        break;
      case 'interrupt':
        this.sendVoiceEvent({ type: 'interrupt' });
        this.sendVoiceEvent({
          type: 'latency',
          ttfaMs: 0,
          bargeInCount: event.bargeInCount,
        });
        break;
      case 'latency':
        this.sendVoiceEvent({
          type: 'latency',
          ttfaMs: event.ttfaMs,
          bargeInCount: event.bargeInCount,
        });
        break;
      case 'tool_call_cancellation':
        for (const id of event.ids) {
          this.cancelledToolIds.add(id);
        }
        this.pendingToolResponses = this.pendingToolResponses.filter(
          (r) => !this.cancelledToolIds.has(r.id),
        );
        this.actions.cancelCalls(event.ids);
        break;
      case 'tool_calls':
        this.inFlightToolBatches += 1;
        void (async () => {
          try {
            const outcomes = await Promise.all(
              event.calls.map((call) => this.actions.executeToolCall(call)),
            );
            if (this.disposed) return;
            for (const o of outcomes) {
              if (!o.cancelled && !this.cancelledToolIds.has(o.response.id)) {
                this.pendingToolResponses.push(o.response);
              }
            }
          } finally {
            this.inFlightToolBatches = Math.max(0, this.inFlightToolBatches - 1);
            if (
              !this.disposed &&
              this.inFlightToolBatches === 0 &&
              this.pendingToolResponses.length > 0
            ) {
              const batch = this.pendingToolResponses;
              this.pendingToolResponses = [];
              this.voice.sendToolResponses(batch);
            }
          }
        })();
        break;
      case 'error':
        this.sendVoiceEvent({
          type: 'error',
          message: event.message,
          recoverable: event.recoverable,
        });
        break;
      case 'close':
        this.sendVoiceEvent({ type: 'session_status', state: 'closed' });
        void this.dispose();
        break;
    }
  }

  private sendVoiceEvent(event: ServerWsEvent): void {
    const ws = this.voiceWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(event));
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.actions.cancelAll();
    this.inFlightToolBatches = 0;
    this.pendingToolResponses = [];
    this.cancelledToolIds.clear();

    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }

    if (this.unsubVoice) {
      this.unsubVoice();
      this.unsubVoice = null;
    }

    this.sendVoiceEvent({ type: 'session_status', state: 'closed' });

    await Promise.allSettled([this.voice.dispose(), this.crm.dispose()]);

    if (this.voiceWs && this.voiceWs.readyState <= WebSocket.OPEN) {
      this.voiceWs.close(1000, 'Session ended');
    }
    if (this.screenWs && this.screenWs.readyState <= WebSocket.OPEN) {
      this.screenWs.close(1000, 'Session ended');
    }
    this.voiceWs = null;
    this.screenWs = null;
    this.onDisposed(this.id);
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.dispose();
  }
}

export class SessionManager {
  private readonly sessions = new Map<string, Session>();
  private readonly maxSessions: number;
  private readonly idleTimeoutMs?: number;
  private readonly createCrm: () => CrmController;
  private readonly createVoice: () => VoiceSession;

  constructor(options: {
    maxSessions?: number;
    idleTimeoutMs?: number;
    createCrm: () => CrmController;
    createVoice: () => VoiceSession;
  }) {
    this.maxSessions = Math.max(1, options.maxSessions ?? 1);
    this.idleTimeoutMs = options.idleTimeoutMs;
    this.createCrm = options.createCrm;
    this.createVoice = options.createVoice;
  }

  get size(): number {
    return this.sessions.size;
  }

  getOrCreate(sessionId: string): Session | null {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      return existing;
    }

    if (this.sessions.size >= this.maxSessions) {
      return null;
    }

    const session = new Session({
      id: sessionId,
      crm: this.createCrm(),
      voice: this.createVoice(),
      idleTimeoutMs: this.idleTimeoutMs,
      onDisposed: (id) => {
        this.sessions.delete(id);
      },
    });
    this.sessions.set(sessionId, session);
    return session;
  }

  async disposeAll(): Promise<void> {
    const active = [...this.sessions.values()];
    await Promise.allSettled(active.map((s) => s.dispose()));
    this.sessions.clear();
  }
}
