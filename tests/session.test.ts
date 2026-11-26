import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../src/session.js';
import {
  createEmptyFormState,
  type CrmController,
  type ToolResponsePayload,
  type VoiceSession,
  type VoiceSessionEvent,
} from '../src/types.js';

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Session tool-call coalescing', () => {
  it('coalesces overlapping tool_calls batches into one sendToolResponses call and omits cancelled IDs', async () => {
    const firstGate = createDeferred<void>();
    const sentBatches: ToolResponsePayload[][] = [];
    let emitVoiceEvent!: (event: VoiceSessionEvent) => void;
    let callCount = 0;

    const crm: CrmController = {
      async startScreencast() {},
      async ensureContactsListView() {
        return { currentView: 'Contact/list', formState: createEmptyFormState() };
      },
      async ensureCreateContactView() {
        return { currentView: 'Contact/create', formState: createEmptyFormState() };
      },
      async prepareForFieldEdit() {
        return 'Contact/create';
      },
      async updateFields(updates) {
        callCount += 1;
        if (callCount === 1) {
          await firstGate.promise;
        }
        return {
          updatedKeys: Object.keys(updates) as Array<keyof typeof updates>,
          formState: { ...createEmptyFormState(), ...updates },
          currentView: 'Contact/create',
        };
      },
      async addAdditionalEmail(email) {
        return {
          status: 'added',
          email,
          emails: [email],
          formState: { ...createEmptyFormState(), email },
        };
      },
      async removeEmail() {
        return {
          status: 'not_found',
          reason: 'empty',
          emails: [],
          formState: createEmptyFormState(),
        };
      },
      async saveContact() {
        return {
          status: 'saved',
          recordId: '1',
          recordUrl: 'https://demo.us.espocrm.com/#Contact/view/1',
          savedContact: createEmptyFormState(),
        };
      },
      async cancelContact() {
        return { currentView: 'Contact/list', status: 'cancelled', formState: createEmptyFormState() };
      },
      async addStreamNote(note) {
        return { status: 'posted', note };
      },
      async readFormState() {
        return createEmptyFormState();
      },
      getCurrentUrl() {
        return 'https://demo.us.espocrm.com/#Contact/create';
      },
      async dispose() {},
    };

    const voice: VoiceSession = {
      async connect() {},
      sendAudioPcm() {},
      sendTextTurn() {},
      sendToolResponses(responses) {
        sentBatches.push(responses);
      },
      onEvent(handler) {
        emitVoiceEvent = handler;
        return () => {};
      },
      async dispose() {},
    };

    const session = new Session({
      id: 'coalesce-test',
      crm,
      voice,
      onDisposed() {},
    });

    await session.start();

    // Emit two overlapping tool_calls events while the first updateFields call awaits firstGate
    emitVoiceEvent({
      type: 'tool_calls',
      calls: [{ id: 'tc-1', name: 'update_contact_fields', args: { firstName: 'John' } }],
    });
    emitVoiceEvent({
      type: 'tool_calls',
      calls: [
        { id: 'tc-2', name: 'update_contact_fields', args: { lastName: 'Doe' } },
        { id: 'tc-3', name: 'update_contact_fields', args: { email: 'skip@example.com' } },
      ],
    });

    // Cancel tc-3 before responses flush
    emitVoiceEvent({ type: 'tool_call_cancellation', ids: ['tc-3'] });

    // Unblock CRM queue and wait for microtasks/promises to drain
    firstGate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 25));

    assert.equal(sentBatches.length, 1);
    assert.deepEqual(
      sentBatches[0]?.map((r) => r.id),
      ['tc-1', 'tc-2'],
    );

    await session.dispose();
  });
});
