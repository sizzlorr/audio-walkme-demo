import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { LiveCallbacks, LiveServerMessage } from '@google/genai';
import type { VoiceSessionEvent } from '../src/types.js';
import { GeminiLiveSession, type LiveSdkTransport } from '../src/voice/gemini-live.js';

function createMockSession() {
  let callbacks!: LiveCallbacks;
  let connectConfig: Record<string, unknown> | undefined;
  const sentAudio: unknown[] = [];
  const sentText: unknown[] = [];
  const sentToolResponses: Array<{
    functionResponses: Array<{ id: string; name: string; response: Record<string, unknown> }>;
  }> = [];
  let closed = false;

  const transport: LiveSdkTransport = {
    sendRealtimeInput(params) {
      sentAudio.push(params);
    },
    sendClientContent(params) {
      sentText.push(params);
    },
    sendToolResponse(params) {
      sentToolResponses.push(params);
    },
    close() {
      closed = true;
    },
  };

  const session = new GeminiLiveSession({
    model: 'gemini-3.8-live',
    connectFn: async (params) => {
      callbacks = params.callbacks;
      connectConfig = params.config as Record<string, unknown> | undefined;
      return transport;
    },
  });

  return {
    session,
    getCallbacks: () => callbacks,
    getConfig: () => connectConfig,
    sentAudio,
    sentText,
    sentToolResponses,
    isClosed: () => closed,
  };
}

describe('GeminiLiveSession', () => {
  it('streams audio, transcriptions, latency ttfaMs, and barge-in interrupts', async () => {
    const mock = createMockSession();
    const events: VoiceSessionEvent[] = [];
    mock.session.onEvent((e) => events.push(e));
    await mock.session.connect();

    const cfg = mock.getConfig() as {
      speechConfig?: { languageCode?: string };
      inputAudioTranscription?: { languageCodes?: string[] };
      outputAudioTranscription?: { languageCodes?: string[] };
    };
    assert.equal(cfg?.speechConfig?.languageCode, 'en-US');
    assert.deepEqual(cfg?.inputAudioTranscription?.languageCodes, ['en-US']);
    assert.deepEqual(cfg?.outputAudioTranscription?.languageCodes, ['en-US']);

    const cb = mock.getCallbacks();

    mock.session.sendTextTurn('Walk me through creating a contact');
    assert.equal(mock.sentText.length, 1);

    const pcmBytes = Buffer.from([1, 2, 3, 4]);
    cb.onmessage({
      serverContent: {
        outputTranscription: { text: 'Opening the form now.', finished: true },
        modelTurn: {
          parts: [
            {
              inlineData: {
                mimeType: 'audio/pcm;rate=24000',
                data: pcmBytes.toString('base64'),
              },
            },
          ],
        },
      },
    } as LiveServerMessage);

    cb.onmessage({
      serverContent: { interrupted: true },
    } as LiveServerMessage);

    assert.ok(events.some((e) => e.type === 'transcript' && e.role === 'user' && e.isFinal));
    assert.ok(events.some((e) => e.type === 'transcript' && e.role === 'assistant' && e.isFinal));
    assert.ok(events.some((e) => e.type === 'latency' && e.ttfaMs >= 0));
    assert.ok(events.some((e) => e.type === 'audio' && e.pcm24k.equals(pcmBytes)));
    assert.ok(events.some((e) => e.type === 'interrupt' && e.bargeInCount === 1));

    await mock.session.dispose();
    assert.equal(mock.isClosed(), true);
  });

  it('suppresses tool responses for cancelled call IDs', async () => {
    const mock = createMockSession();
    const events: VoiceSessionEvent[] = [];
    mock.session.onEvent((e) => events.push(e));
    await mock.session.connect();

    const cfg = mock.getConfig() as {
      speechConfig?: { languageCode?: string };
      inputAudioTranscription?: { languageCodes?: string[] };
      outputAudioTranscription?: { languageCodes?: string[] };
    };
    assert.equal(cfg?.speechConfig?.languageCode, 'en-US');
    assert.deepEqual(cfg?.inputAudioTranscription?.languageCodes, ['en-US']);
    assert.deepEqual(cfg?.outputAudioTranscription?.languageCodes, ['en-US']);

    const cb = mock.getCallbacks();

    cb.onmessage({
      toolCall: {
        functionCalls: [
          { id: 'tc-1', name: 'update_contact_fields', args: { firstName: 'Sam' } },
          { id: 'tc-2', name: 'save_contact', args: {} },
        ],
      },
    } as LiveServerMessage);

    cb.onmessage({
      toolCallCancellation: { ids: ['tc-2'] },
    } as LiveServerMessage);

    mock.session.sendToolResponses([
      { id: 'tc-1', name: 'update_contact_fields', response: { status: 'updated' } },
      { id: 'tc-2', name: 'save_contact', response: { status: 'saved' } },
    ]);

    assert.equal(mock.sentToolResponses.length, 1);
    assert.deepEqual(
      mock.sentToolResponses[0].functionResponses.map((r) => r.id),
      ['tc-1'],
    );
    assert.ok(events.some((e) => e.type === 'tool_call_cancellation' && e.ids.includes('tc-2')));

    await mock.session.dispose();
  });

  it('finalizes user and assistant transcripts across turns even without finished=true', async () => {
    const mock = createMockSession();
    const events: VoiceSessionEvent[] = [];
    mock.session.onEvent((e) => events.push(e));
    await mock.session.connect();

    const cfg = mock.getConfig() as {
      speechConfig?: { languageCode?: string };
      inputAudioTranscription?: { languageCodes?: string[] };
      outputAudioTranscription?: { languageCodes?: string[] };
    };
    assert.equal(cfg?.speechConfig?.languageCode, 'en-US');
    assert.deepEqual(cfg?.inputAudioTranscription?.languageCodes, ['en-US']);
    assert.deepEqual(cfg?.outputAudioTranscription?.languageCodes, ['en-US']);

    const cb = mock.getCallbacks();

    // Turn 1: user speaks (no finished flag), then assistant replies, then turnComplete
    cb.onmessage({
      serverContent: { inputTranscription: { text: 'Open contacts' } },
    } as LiveServerMessage);
    cb.onmessage({
      serverContent: { outputTranscription: { text: 'Form is open.' } },
    } as LiveServerMessage);
    cb.onmessage({
      serverContent: { turnComplete: true },
    } as LiveServerMessage);

    // Turn 2: user speaks again
    cb.onmessage({
      serverContent: { inputTranscription: { text: 'First name John' } },
    } as LiveServerMessage);
    cb.onmessage({
      serverContent: { turnComplete: true },
    } as LiveServerMessage);

    const finals = events.filter((e) => e.type === 'transcript' && e.isFinal);
    assert.equal(finals.length, 3);
    assert.deepEqual(
      finals.map((e) => (e.type === 'transcript' ? e.role : '')),
      ['user', 'assistant', 'user'],
    );

    await mock.session.dispose();
  });
});
