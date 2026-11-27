import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { LiveCallbacks, LiveServerMessage } from '@google/genai';
import type { VoiceSessionEvent } from '../src/types.js';
import { isAssistantEcho } from '../src/public/speech-stt.js';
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
    assert.deepEqual(cfg?.inputAudioTranscription, {});
    assert.deepEqual(cfg?.outputAudioTranscription, {});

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

  it('batches multi-call toolCall messages and deduplicates generationComplete/repeated final text', async () => {
    const mock = createMockSession();
    const events: VoiceSessionEvent[] = [];
    mock.session.onEvent((e) => events.push(e));
    await mock.session.connect();

    const cb = mock.getCallbacks();

    cb.onmessage({
      toolCall: {
        functionCalls: [
          { id: 'c1', name: 'update_contact_fields', args: { firstName: 'John' } },
          { id: 'c2', name: 'update_contact_fields', args: { lastName: 'Doe' } },
        ],
      },
    } as LiveServerMessage);

    const toolBatchEvents = events.filter((e) => e.type === 'tool_calls');
    assert.equal(toolBatchEvents.length, 1);
    assert.equal(
      toolBatchEvents[0]?.type === 'tool_calls' ? toolBatchEvents[0].calls.length : 0,
      2,
    );

    cb.onmessage({
      serverContent: {
        outputTranscription: { text: 'Saved John Doe.' },
      },
    } as LiveServerMessage);
    cb.onmessage({
      serverContent: { generationComplete: true },
    } as LiveServerMessage);
    cb.onmessage({
      serverContent: {
        outputTranscription: { text: 'Saved John Doe.', finished: true },
        turnComplete: true,
      },
    } as LiveServerMessage);

    const assistantTexts = events
      .filter((e) => e.type === 'transcript' && e.role === 'assistant' && e.text)
      .map((e) => (e.type === 'transcript' ? e.text : ''));
    assert.deepEqual(assistantTexts, ['Saved John Doe.']);

    await mock.session.dispose();
  });

  it('filters non-English ASR Cyrillic chunks and sanitizes English smart punctuation', async () => {
    const mock = createMockSession();
    const events: VoiceSessionEvent[] = [];
    mock.session.onEvent((e) => events.push(e));
    await mock.session.connect();

    const cb = mock.getCallbacks();

    // Non-ASCII Cyrillic ASR hallucination should not be emitted to UI transcripts
    cb.onmessage({
      serverContent: {
        inputTranscription: { text: 'Привет, ВКонтакте.', finished: true },
      },
    } as LiveServerMessage);
    cb.onmessage({
      serverContent: {
        outputTranscription: { text: 'Игнорировать', finished: true },
      },
    } as LiveServerMessage);
    cb.onmessage({
      serverContent: {
        inputTranscription: { text: 'I’ve opened it…', finished: true },
      },
    } as LiveServerMessage);

    const emittedTexts = events
      .filter((e) => e.type === 'transcript' && e.text !== '')
      .map((e) => (e.type === 'transcript' ? `${e.role}:${e.text}` : ''));

    assert.deepEqual(emittedTexts, ["user:I've opened it..."]);

    await mock.session.dispose();
  });

  it('suppresses duplicate assistant output across turnComplete until a new user turn', async () => {
    const mock = createMockSession();
    const events: VoiceSessionEvent[] = [];
    mock.session.onEvent((e) => events.push(e));
    await mock.session.connect();

    const cb = mock.getCallbacks();

    // Turn 1: assistant speaks and completes without finished=true flag
    cb.onmessage({
      serverContent: {
        outputTranscription: { text: "I've added the second email address." },
      },
    } as LiveServerMessage);
    cb.onmessage({
      serverContent: { turnComplete: true },
    } as LiveServerMessage);

    // Spurious repeat arrives with no intervening user turn -> suppressed
    cb.onmessage({
      serverContent: {
        outputTranscription: {
          text: "I've added the second email address.",
          finished: true,
        },
      },
    } as LiveServerMessage);

    // Genuine new user turn clears lastFinalizedAssistantText
    cb.onmessage({
      serverContent: {
        inputTranscription: { text: 'Add another email.', finished: true },
      },
    } as LiveServerMessage);
    cb.onmessage({
      serverContent: {
        outputTranscription: {
          text: "I've added the second email address.",
          finished: true,
        },
      },
    } as LiveServerMessage);

    const assistantTexts = events
      .filter((e) => e.type === 'transcript' && e.role === 'assistant' && e.text)
      .map((e) => (e.type === 'transcript' ? e.text : ''));

    assert.deepEqual(assistantTexts, [
      "I've added the second email address.",
      "I've added the second email address.",
    ]);

    await mock.session.dispose();
  });

  it('filters speaker echoes during playback grace window while allowing short replies and barge-ins', () => {
    const recentAssistantTexts = [
      'Gordon Ramsay has been saved. Would you like to add an activity note to his stream?',
      'Alright. Is there anything else I can help you with today?',
    ];
    const now = 10_000;

    // Fuzzy echo matches within 4s grace window after playback ends
    assert.equal(
      isAssistantEcho('All right is there anything else I can help you with today', {
        isPlaying: false,
        lastPlaybackAt: now - 1500,
        recentAssistantTexts,
        now,
      }),
      true,
    );
    assert.equal(
      isAssistantEcho('Gordon Ramsay has been saved would you like to add an activity note to history', {
        isPlaying: false,
        lastPlaybackAt: now - 2000,
        recentAssistantTexts,
        now,
      }),
      true,
    );

    // Short 1-2 word user replies & real barge-ins are preserved
    assert.equal(
      isAssistantEcho('No', {
        isPlaying: false,
        lastPlaybackAt: now - 1000,
        recentAssistantTexts,
        now,
      }),
      false,
    );
    assert.equal(
      isAssistantEcho('Wait change the email to john at acme dot com', {
        isPlaying: true,
        lastPlaybackAt: now,
        recentAssistantTexts,
        now,
      }),
      false,
    );

    // Expired grace window never suppresses speech
    assert.equal(
      isAssistantEcho('All right is there anything else I can help you with today', {
        isPlaying: false,
        lastPlaybackAt: now - 5000,
        recentAssistantTexts,
        now,
      }),
      false,
    );
  });
});
