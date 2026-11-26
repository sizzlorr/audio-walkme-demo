import {
  GoogleGenAI,
  Modality,
  type LiveCallbacks,
  type LiveConnectParameters,
  type LiveServerMessage,
  type Session as SdkLiveSession,
} from '@google/genai';
import type { ToolResponsePayload, VoiceSession, VoiceSessionEvent } from '../types.js';
import { SYSTEM_INSTRUCTION, TOOL_DECLARATIONS } from './prompt.js';

export const DEFAULT_LIVE_MODEL = 'gemini-3.8-live';

export interface LiveSdkTransport {
  sendRealtimeInput(params: {
    audio?: { data: string; mimeType: string };
  }): void;
  sendClientContent(params: {
    turns: Array<{ role: string; parts: Array<{ text: string }> }>;
    turnComplete: boolean;
  }): void;
  sendToolResponse(params: {
    functionResponses: Array<{
      id: string;
      name: string;
      response: Record<string, unknown>;
    }>;
  }): void;
  close(): void;
}

export type LiveConnectFn = (params: {
  model: string;
  config: LiveConnectParameters['config'];
  callbacks: LiveCallbacks;
}) => Promise<LiveSdkTransport>;

export interface GeminiLiveOptions {
  apiKey?: string;
  model?: string;
  connectFn?: LiveConnectFn;
}

export class GeminiLiveSession implements VoiceSession {
  private readonly model: string;
  private readonly apiKey?: string;
  private readonly connectFn?: LiveConnectFn;
  private readonly listeners = new Set<(event: VoiceSessionEvent) => void>();
  private readonly cancelledToolCallIds = new Set<string>();
  private sdkSession: LiveSdkTransport | null = null;
  private disposed = false;
  private bargeInCount = 0;
  private turnStartMs: number | null = null;
  private awaitingFirstAudio = false;
  private activeUserTranscript = false;
  private activeAssistantTranscript = false;

  constructor(options: GeminiLiveOptions = {}) {
    this.apiKey = options.apiKey;
    this.model = options.model ?? DEFAULT_LIVE_MODEL;
    this.connectFn = options.connectFn;
  }

  onEvent(handler: (event: VoiceSessionEvent) => void): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  private emit(event: VoiceSessionEvent): void {
    if (this.disposed && event.type !== 'close') return;
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private finalizeTranscript(role: 'user' | 'assistant'): void {
    if (role === 'user') {
      if (!this.activeUserTranscript) return;
      this.activeUserTranscript = false;
    } else {
      if (!this.activeAssistantTranscript) return;
      this.activeAssistantTranscript = false;
    }
    this.emit({ type: 'transcript', role, text: '', isFinal: true });
  }

  async connect(): Promise<void> {
    if (this.disposed) {
      throw new Error('GeminiLiveSession has been disposed.');
    }
    if (this.sdkSession) return;

    const connect: LiveConnectFn =
      this.connectFn ??
      (async (params) => {
        const key = this.apiKey ?? process.env.GEMINI_API_KEY;
        if (!key) {
          throw new Error('GEMINI_API_KEY is missing. Set it in .env before starting voice.');
        }
        const ai = new GoogleGenAI({ apiKey: key });
        const session: SdkLiveSession = await ai.live.connect(params);
        return session as unknown as LiveSdkTransport;
      });

    this.sdkSession = await connect({
      model: this.model,
      config: {
        responseModalities: [Modality.AUDIO],
        systemInstruction: SYSTEM_INSTRUCTION,
        tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      },
      callbacks: {
        onopen: () => {},
        onmessage: (msg) => this.handleServerMessage(msg),
        onerror: (errEvent) => {
          const message =
            (errEvent as { message?: string; error?: { message?: string } }).error?.message ||
            (errEvent as { message?: string }).message ||
            'Gemini Live connection error.';
          this.emit({ type: 'error', message, recoverable: true });
        },
        onclose: (closeEvent) => {
          this.sdkSession = null;
          this.emit({
            type: 'close',
            reason: (closeEvent as { reason?: string })?.reason || 'Session closed.',
          });
        },
      },
    });
  }

  sendAudioPcm(pcm16k: Buffer): void {
    if (!this.sdkSession || this.disposed || pcm16k.length === 0) return;
    this.sdkSession.sendRealtimeInput({
      audio: {
        data: pcm16k.toString('base64'),
        mimeType: 'audio/pcm;rate=16000',
      },
    });
  }

  sendTextTurn(text: string): void {
    if (!this.sdkSession || this.disposed) return;
    const trimmed = text.trim();
    if (!trimmed) return;

    this.finalizeTranscript('assistant');
    this.finalizeTranscript('user');
    this.turnStartMs = Date.now();
    this.awaitingFirstAudio = true;

    this.emit({
      type: 'transcript',
      role: 'user',
      text: trimmed,
      isFinal: true,
    });

    this.sdkSession.sendClientContent({
      turns: [{ role: 'user', parts: [{ text: trimmed }] }],
      turnComplete: true,
    });
  }

  sendToolResponses(responses: ToolResponsePayload[]): void {
    if (!this.sdkSession || this.disposed) return;

    const valid = responses.filter((res) => !this.cancelledToolCallIds.has(res.id));
    if (valid.length === 0) return;

    this.turnStartMs = Date.now();
    this.awaitingFirstAudio = true;

    this.sdkSession.sendToolResponse({
      functionResponses: valid.map((res) => ({
        id: res.id,
        name: res.name,
        response: res.response,
      })),
    });
  }

  private handleServerMessage(msg: LiveServerMessage): void {
    if (this.disposed) return;

    if (msg.toolCallCancellation?.ids && msg.toolCallCancellation.ids.length > 0) {
      for (const id of msg.toolCallCancellation.ids) {
        this.cancelledToolCallIds.add(id);
      }
      this.emit({
        type: 'tool_call_cancellation',
        ids: msg.toolCallCancellation.ids,
      });
    }

    if (msg.toolCall?.functionCalls) {
      this.finalizeTranscript('user');
      for (const fc of msg.toolCall.functionCalls) {
        if (!fc.id || !fc.name || this.cancelledToolCallIds.has(fc.id)) continue;
        this.emit({
          type: 'tool_call',
          call: {
            id: fc.id,
            name: fc.name,
            args: (fc.args as Record<string, unknown>) ?? {},
          },
        });
      }
    }

    const sc = msg.serverContent;
    if (!sc) return;

    if (sc.interrupted) {
      this.finalizeTranscript('user');
      this.finalizeTranscript('assistant');
      this.bargeInCount += 1;
      this.awaitingFirstAudio = false;
      this.turnStartMs = null;
      this.emit({ type: 'interrupt', bargeInCount: this.bargeInCount });
      this.emit({ type: 'latency', ttfaMs: 0, bargeInCount: this.bargeInCount });
    }

    if (sc.inputTranscription?.text || sc.inputTranscription?.finished) {
      this.finalizeTranscript('assistant');
      const isFinal = Boolean(sc.inputTranscription.finished);
      if (isFinal) {
        this.turnStartMs = Date.now();
        this.awaitingFirstAudio = true;
      } else if (this.turnStartMs === null) {
        this.turnStartMs = Date.now();
        this.awaitingFirstAudio = true;
      }
      if (sc.inputTranscription.text) {
        this.activeUserTranscript = !isFinal;
        this.emit({
          type: 'transcript',
          role: 'user',
          text: sc.inputTranscription.text,
          isFinal,
        });
      } else if (isFinal) {
        this.finalizeTranscript('user');
      }
    }

    if (sc.outputTranscription?.text || sc.outputTranscription?.finished) {
      this.finalizeTranscript('user');
      const isFinal = Boolean(sc.outputTranscription.finished);
      if (sc.outputTranscription.text) {
        this.activeAssistantTranscript = !isFinal;
        this.emit({
          type: 'transcript',
          role: 'assistant',
          text: sc.outputTranscription.text,
          isFinal,
        });
      } else if (isFinal) {
        this.finalizeTranscript('assistant');
      }
    }

    if (sc.modelTurn?.parts) {
      for (const part of sc.modelTurn.parts) {
        const inline = part.inlineData;
        if (inline?.data && (!inline.mimeType || inline.mimeType.startsWith('audio/pcm'))) {
          if (this.awaitingFirstAudio && this.turnStartMs !== null) {
            const ttfaMs = Math.max(0, Date.now() - this.turnStartMs);
            this.awaitingFirstAudio = false;
            this.emit({ type: 'latency', ttfaMs, bargeInCount: this.bargeInCount });
          }
          this.emit({
            type: 'audio',
            pcm24k: Buffer.from(inline.data, 'base64'),
          });
        }
      }
    }

    if (sc.generationComplete || sc.turnComplete) {
      this.finalizeTranscript('user');
      this.finalizeTranscript('assistant');
      this.awaitingFirstAudio = false;
      this.turnStartMs = null;
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const session = this.sdkSession;
    this.sdkSession = null;
    if (session) {
      try {
        session.close();
      } catch {
        // ignore close errors during teardown
      }
    }
    this.listeners.clear();
  }
}
