import {
  GoogleGenAI,
  Modality,
  type LiveCallbacks,
  type LiveConnectParameters,
  type LiveServerMessage,
  type Session as SdkLiveSession,
} from '@google/genai';
import type { ToolResponsePayload, VoiceSession, VoiceSessionEvent } from '../types.js';
import { isEnglishAscii, sanitizeEnglishPunctuation } from '../utils/validation.js';
import { SYSTEM_INSTRUCTION, TOOL_DECLARATIONS } from './prompt.js';

const DEFAULT_LIVE_MODEL = 'gemini-3.8-live';

export type LiveSdkTransport = Pick<
  SdkLiveSession,
  'sendRealtimeInput' | 'sendClientContent' | 'sendToolResponse' | 'close'
>;

type LiveConnectFn = (params: {
  model: string;
  config: LiveConnectParameters['config'];
  callbacks: LiveCallbacks;
}) => Promise<LiveSdkTransport>;

interface GeminiLiveOptions {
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
  private currentUserText = '';
  private currentAssistantText = '';
  private lastFinalizedAssistantText = '';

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
      this.currentUserText = '';
    } else {
      if (!this.activeAssistantTranscript) return;
      const finalized = this.currentAssistantText.trim();
      if (finalized) {
        this.lastFinalizedAssistantText = finalized;
      }
      this.activeAssistantTranscript = false;
      this.currentAssistantText = '';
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
        return ai.live.connect(params);
      });

    this.sdkSession = await connect({
      model: this.model,
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: { languageCode: 'en-US' },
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
    this.lastFinalizedAssistantText = '';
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
      const calls = msg.toolCall.functionCalls
        .filter(
          (fc): fc is { id: string; name: string; args?: Record<string, unknown> } =>
            Boolean(fc.id && fc.name && !this.cancelledToolCallIds.has(fc.id)),
        )
        .map((fc) => ({
          id: fc.id,
          name: fc.name,
          args: fc.args ?? {},
        }));

      if (calls.length > 0) {
        this.emit({ type: 'tool_calls', calls });
      }
    }

    const sc = msg.serverContent;
    if (!sc) return;

    if (sc.interrupted) {
      this.finalizeTranscript('user');
      this.finalizeTranscript('assistant');
      this.lastFinalizedAssistantText = '';
      this.bargeInCount += 1;
      this.awaitingFirstAudio = false;
      this.turnStartMs = null;
      this.emit({ type: 'interrupt', bargeInCount: this.bargeInCount });
      this.emit({ type: 'latency', ttfaMs: 0, bargeInCount: this.bargeInCount });
    }

    if (sc.inputTranscription?.text || sc.inputTranscription?.finished) {
      this.handleInputTranscription(sc.inputTranscription);
    }

    if (sc.outputTranscription?.text || sc.outputTranscription?.finished) {
      this.handleOutputTranscription(sc.outputTranscription);
    }

    if (sc.modelTurn?.parts) {
      this.handleModelTurnAudio(sc.modelTurn.parts);
    }

    if (sc.turnComplete) {
      this.finalizeTranscript('user');
      this.finalizeTranscript('assistant');
      this.awaitingFirstAudio = false;
      this.turnStartMs = null;
    }
  }

  private handleInputTranscription(
    input: NonNullable<NonNullable<LiveServerMessage['serverContent']>['inputTranscription']>,
  ): void {
    this.finalizeTranscript('assistant');
    this.lastFinalizedAssistantText = '';
    const isFinal = Boolean(input.finished);
    if (isFinal || this.turnStartMs === null) {
      this.turnStartMs = Date.now();
      this.awaitingFirstAudio = true;
    }

    const chunk = sanitizeEnglishPunctuation(input.text ?? '');
    if (chunk !== '' && !isEnglishAscii(chunk)) {
      if (isFinal) {
        this.finalizeTranscript('user');
      }
      return;
    }

    const isDuplicateFinal =
      isFinal && chunk.trim() !== '' && chunk.trim() === this.currentUserText.trim();

    if (chunk && !isDuplicateFinal) {
      this.currentUserText += chunk;
      this.activeUserTranscript = !isFinal;
      this.emit({
        type: 'transcript',
        role: 'user',
        text: chunk,
        isFinal,
      });
      if (isFinal) this.currentUserText = '';
    } else if (isFinal) {
      this.finalizeTranscript('user');
    }
  }

  private handleOutputTranscription(
    output: NonNullable<NonNullable<LiveServerMessage['serverContent']>['outputTranscription']>,
  ): void {
    this.finalizeTranscript('user');
    const isFinal = Boolean(output.finished);
    const chunk = sanitizeEnglishPunctuation(output.text ?? '');
    if (chunk !== '' && !isEnglishAscii(chunk)) {
      if (isFinal) {
        this.finalizeTranscript('assistant');
      }
      return;
    }

    const trimmedChunk = chunk.trim();
    const isDuplicate =
      trimmedChunk !== '' &&
      ((isFinal && trimmedChunk === this.currentAssistantText.trim()) ||
        (!this.activeAssistantTranscript && trimmedChunk === this.lastFinalizedAssistantText));

    if (chunk && !isDuplicate) {
      this.currentAssistantText += chunk;
      this.activeAssistantTranscript = !isFinal;
      this.emit({
        type: 'transcript',
        role: 'assistant',
        text: chunk,
        isFinal,
      });
      if (isFinal) {
        const finalized = this.currentAssistantText.trim();
        if (finalized) {
          this.lastFinalizedAssistantText = finalized;
        }
        this.currentAssistantText = '';
      }
    } else if (isFinal) {
      this.finalizeTranscript('assistant');
    }
  }

  private handleModelTurnAudio(
    parts: NonNullable<
      NonNullable<NonNullable<LiveServerMessage['serverContent']>['modelTurn']>['parts']
    >,
  ): void {
    for (const part of parts) {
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

  [Symbol.asyncDispose](): Promise<void> {
    return this.dispose();
  }
}
