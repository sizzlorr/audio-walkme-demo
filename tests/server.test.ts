import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createAppServer } from '../src/server.js';
import { Session } from '../src/session.js';
import {
  createEmptyFormState,
  type AddEmailResult,
  type AddPhoneResult,
  type AddStreamNoteResult,
  type BrowseAccountsResult,
  type CancelContactResult,
  type CloseAccountsModalResult,
  type ContactFieldKey,
  type ContactFieldUpdates,
  type CrmController,
  type CurrentView,
  type FormState,
  type PhoneType,
  type RemoveAccountResult,
  type RemoveEmailResult,
  type RemovePhoneResult,
  type SaveContactResult,
  type ScreencastFrame,
  type SelectAccountsResult,
  type SetAccountTitleResult,
  type SetPhoneTypeResult,
  type ToolResponsePayload,
  type VoiceSession,
  type VoiceSessionEvent,
} from '../src/types.js';

class StubCrm implements CrmController {
  disposed = false;
  onFrame: ((frame: ScreencastFrame) => void) | null = null;
  firstUpdateGate: Promise<void> | null = null;
  private updateCalls = 0;

  async startScreencast(onFrame: (frame: ScreencastFrame) => void): Promise<void> {
    this.onFrame = onFrame;
  }
  async ensureContactsListView(): Promise<{ currentView: CurrentView; formState: FormState }> {
    return { currentView: 'Contact/list', formState: createEmptyFormState() };
  }
  async ensureCreateContactView(): Promise<{ currentView: CurrentView; formState: FormState }> {
    return { currentView: 'Contact/create', formState: createEmptyFormState() };
  }
  async prepareForFieldEdit(): Promise<CurrentView> {
    return 'Contact/create';
  }
  async updateFields(
    updates: ContactFieldUpdates,
  ): Promise<{ updatedKeys: ContactFieldKey[]; formState: FormState; currentView: CurrentView }> {
    this.updateCalls += 1;
    if (this.updateCalls === 1 && this.firstUpdateGate) {
      await this.firstUpdateGate;
    }
    return {
      updatedKeys: Object.keys(updates) as ContactFieldKey[],
      formState: { ...createEmptyFormState(), ...updates },
      currentView: 'Contact/create',
    };
  }
  async addAdditionalEmail(email: string): Promise<AddEmailResult> {
    return {
      status: 'added',
      email,
      emails: [email],
      formState: { ...createEmptyFormState(), email },
    };
  }
  async removeEmail(): Promise<RemoveEmailResult> {
    return {
      status: 'removed',
      removedEmail: '',
      emails: [],
      formState: createEmptyFormState(),
    };
  }
  async addAdditionalPhone(phone: string, phoneType?: PhoneType): Promise<AddPhoneResult> {
    const resolvedType = phoneType ?? 'Mobile';
    return {
      status: 'added',
      phone,
      phoneType: resolvedType,
      phones: [{ number: phone, type: resolvedType }],
      formState: { ...createEmptyFormState(), phone, phoneType: resolvedType },
    };
  }
  async setPhoneType(target: { phoneType: PhoneType }): Promise<SetPhoneTypeResult> {
    return {
      status: 'updated',
      phoneType: target.phoneType,
      index: 1,
      phones: [],
      formState: { ...createEmptyFormState(), phoneType: target.phoneType },
    };
  }
  async removePhone(): Promise<RemovePhoneResult> {
    return {
      status: 'removed',
      removedPhone: '',
      phones: [],
      formState: createEmptyFormState(),
    };
  }
  async browseAccounts(): Promise<BrowseAccountsResult> {
    return {
      status: 'open',
      availableAccounts: ['Janeville'],
      accounts: [],
      formState: createEmptyFormState(),
    };
  }
  async selectAccounts(names: string[]): Promise<SelectAccountsResult> {
    return {
      status: 'selected',
      selected: names,
      notFound: [],
      accounts: names,
      formState: { ...createEmptyFormState(), accounts: names },
    };
  }
  async removeAccount(): Promise<RemoveAccountResult> {
    return {
      status: 'removed',
      removedAccount: '',
      accounts: [],
      formState: createEmptyFormState(),
    };
  }
  async setAccountTitle(target: { title: string; account?: string }): Promise<SetAccountTitleResult> {
    const account = target.account ?? 'Janeville';
    const accountTitles = target.title ? { [account]: target.title } : {};
    return {
      status: target.title === '' ? 'removed' : 'updated',
      account,
      title: target.title,
      accounts: [account],
      accountTitles,
      formState: { ...createEmptyFormState(), accounts: [account], accountTitles },
    };
  }
  async closeAccountsModal(): Promise<CloseAccountsModalResult> {
    return {
      status: 'closed',
      accounts: [],
      formState: createEmptyFormState(),
    };
  }
  async saveContact(): Promise<SaveContactResult> {
    return {
      status: 'saved',
      recordId: '1',
      recordUrl: 'https://demo.us.espocrm.com/#Contact/view/1',
      savedContact: createEmptyFormState(),
    };
  }
  async addStreamNote(note: string): Promise<AddStreamNoteResult> {
    return { status: 'posted', note };
  }
  async cancelContact(): Promise<CancelContactResult> {
    return {
      status: 'cancelled',
      currentView: 'other',
      formState: createEmptyFormState(),
    };
  }
  async readFormState(): Promise<FormState> {
    return createEmptyFormState();
  }
  getCurrentUrl(): string {
    return 'https://demo.us.espocrm.com/#Contact/create';
  }
  async dispose(): Promise<void> {
    this.disposed = true;
  }
}

class StubVoice implements VoiceSession {
  disposed = false;
  texts: string[] = [];
  toolResponses: ToolResponsePayload[] = [];
  toolResponseBatches: ToolResponsePayload[][] = [];
  private handlers = new Set<(e: VoiceSessionEvent) => void>();

  async connect(): Promise<void> {}
  sendAudioPcm(): void {}
  sendTextTurn(text: string): void {
    this.texts.push(text);
    this.emit({ type: 'transcript', role: 'user', text, isFinal: true });
    this.emit({
      type: 'tool_calls',
      calls: [{ id: 'tool-1', name: 'navigate_to_create_contact', args: {} }],
    });
  }
  sendToolResponses(responses: ToolResponsePayload[]): void {
    this.toolResponseBatches.push(responses);
    this.toolResponses.push(...responses);
  }
  onEvent(handler: (e: VoiceSessionEvent) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }
  emit(event: VoiceSessionEvent): void {
    for (const h of this.handlers) h(event);
  }
  async dispose(): Promise<void> {
    this.disposed = true;
  }
}

describe('AppServer & SessionManager', () => {
  it('serves health + static assets, validates Origin, enforces MAX_SESSIONS, and cleans up on close', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-public-'));
    fs.writeFileSync(path.join(tmpDir, 'index.html'), '<!doctype html><title>Test</title>');

    let lastCrm: StubCrm | null = null;
    let lastVoice: StubVoice | null = null;

    const server = await createAppServer({
      host: '127.0.0.1',
      port: 0,
      maxSessions: 1,
      publicDir: tmpDir,
      createCrm: () => {
        lastCrm = new StubCrm();
        return lastCrm;
      },
      createVoice: () => {
        lastVoice = new StubVoice();
        return lastVoice;
      },
    });

    try {
      const health = await fetch(`http://127.0.0.1:${server.port}/api/health`).then((r) => r.json());
      assert.equal(health.ok, true);
      assert.equal(health.maxSessions, 1);

      const indexRes = await fetch(`http://127.0.0.1:${server.port}/`);
      assert.equal(indexRes.status, 200);
      assert.match(await indexRes.text(), /<title>Test<\/title>/);

      // Verify default public directory resolution serves all frontend assets
      const prodStaticServer = await createAppServer({
        host: '127.0.0.1',
        port: 0,
        createCrm: () => new StubCrm(),
        createVoice: () => new StubVoice(),
      });
      try {
        for (const asset of [
          '/',
          '/styles.css',
          '/app.js',
          '/audio.js',
          '/speech-stt.js',
          '/transcript.js',
          '/theme.js',
          '/pcm-processor.js',
        ]) {
          const res = await fetch(`http://127.0.0.1:${prodStaticServer.port}${asset}`);
          assert.equal(res.status, 200, `Expected 200 for ${asset}`);
        }
      } finally {
        await prodStaticServer.close();
      }

      // Reject disallowed Origin
      await assert.rejects(
        new Promise<void>((resolve, reject) => {
          const badWs = new WebSocket(`ws://127.0.0.1:${server.port}/ws/voice?sessionId=s1`, {
            origin: 'https://evil.example.com',
          });
          badWs.on('open', () => resolve());
          badWs.on('error', reject);
        }),
      );

      // Connect allowed voice + screen sockets for session s1
      const origin = `http://127.0.0.1:${server.port}`;
      const voiceWs = new WebSocket(`ws://127.0.0.1:${server.port}/ws/voice?sessionId=s1`, {
        origin,
      });
      const screenWs = new WebSocket(`ws://127.0.0.1:${server.port}/ws/screen?sessionId=s1`, {
        origin,
      });

      const receivedJson: Array<{ type: string; [key: string]: unknown }> = [];
      const receivedScreen: Buffer[] = [];

      await Promise.all([
        new Promise<void>((resolve) => voiceWs.once('open', () => resolve())),
        new Promise<void>((resolve) => screenWs.once('open', () => resolve())),
      ]);

      voiceWs.on('message', (data, isBinary) => {
        if (!isBinary) {
          receivedJson.push(JSON.parse(data.toString('utf8')));
        }
      });
      screenWs.on('message', (data) => {
        receivedScreen.push(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer));
      });

      // Second distinct session exceeding MAX_SESSIONS=1 is rejected
      await assert.rejects(
        new Promise<void>((resolve, reject) => {
          const second = new WebSocket(`ws://127.0.0.1:${server.port}/ws/voice?sessionId=s2`, {
            origin,
          });
          second.on('open', () => resolve());
          second.on('error', reject);
        }),
      );

      voiceWs.send(JSON.stringify({ type: 'start' }));
      await new Promise<void>((resolve) => {
        const timer = setInterval(() => {
          if (receivedJson.some((m) => m.type === 'session_status' && m.state === 'active')) {
            clearInterval(timer);
            resolve();
          }
        }, 10);
      });

      // Ignore about:blank URL updates while still caching frame, then emit real URL
      lastCrm!.onFrame?.({
        jpeg: Buffer.from([0x01, 0x02]),
        url: 'about:blank',
      });
      lastCrm!.onFrame?.({
        jpeg: Buffer.from([0xff, 0xd8, 0xff]),
        url: 'https://demo.us.espocrm.com/#Contact/create',
      });

      // Text input -> tool call -> tool response
      voiceWs.send(JSON.stringify({ type: 'text_input', text: 'Create a contact' }));

      await new Promise<void>((resolve) => {
        const timer = setInterval(() => {
          if (
            receivedScreen.length === 2 &&
            lastVoice!.toolResponses.length === 1 &&
            receivedJson.some((m) => m.type === 'url_update')
          ) {
            clearInterval(timer);
            resolve();
          }
        }, 10);
      });

      assert.equal(
        receivedJson.some((m) => m.type === 'url_update' && m.url === 'about:blank'),
        false,
      );
      assert.deepEqual(receivedScreen[1], Buffer.from([0xff, 0xd8, 0xff]));
      assert.equal(lastVoice!.toolResponses[0].name, 'navigate_to_create_contact');

      // Re-attaching screenWs immediately replays the last cached frame
      const replayScreen: Buffer[] = [];
      const screenWs2 = new WebSocket(`ws://127.0.0.1:${server.port}/ws/screen?sessionId=s1`, {
        origin,
      });
      screenWs2.on('message', (data) => {
        replayScreen.push(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer));
      });
      await new Promise<void>((resolve) => {
        const timer = setInterval(() => {
          if (replayScreen.length === 1) {
            clearInterval(timer);
            resolve();
          }
        }, 10);
      });
      assert.deepEqual(replayScreen[0], Buffer.from([0xff, 0xd8, 0xff]));
      screenWs2.close();

      // Closing voiceWs disposes session cleanly
      voiceWs.close();
      await new Promise<void>((resolve) => {
        const timer = setInterval(() => {
          if (lastCrm!.disposed && lastVoice!.disposed && server.sessionManager.size === 0) {
            clearInterval(timer);
            resolve();
          }
        }, 10);
      });
    } finally {
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('coalesces overlapping tool_calls batches into one sendToolResponses call and omits cancelled IDs', async () => {
    const { promise: gate, resolve: releaseGate } = Promise.withResolvers<void>();
    const crm = new StubCrm();
    crm.firstUpdateGate = gate;
    const voice = new StubVoice();

    const session = new Session({
      id: 'coalesce-test',
      crm,
      voice,
      onDisposed() {},
    });

    await session.start();

    voice.emit({
      type: 'tool_calls',
      calls: [{ id: 'tc-1', name: 'update_contact_fields', args: { firstName: 'John' } }],
    });
    voice.emit({
      type: 'tool_calls',
      calls: [
        { id: 'tc-2', name: 'update_contact_fields', args: { lastName: 'Doe' } },
        { id: 'tc-3', name: 'update_contact_fields', args: { email: 'skip@example.com' } },
      ],
    });
    voice.emit({ type: 'tool_call_cancellation', ids: ['tc-3'] });

    releaseGate();
    await new Promise((resolve) => setTimeout(resolve, 25));

    assert.equal(voice.toolResponseBatches.length, 1);
    assert.deepEqual(
      voice.toolResponses.map((r) => r.id),
      ['tc-1', 'tc-2'],
    );

    await session.dispose();
  });

  it('enforces DEMO_PASSWORD Basic Auth on UI and WebSockets while leaving /api/health open', async () => {
    const server = await createAppServer({
      host: '127.0.0.1',
      port: 0,
      demoPassword: 'secret-pass',
      createCrm: () => new StubCrm(),
      createVoice: () => new StubVoice(),
    });

    try {
      const healthRes = await fetch(`http://127.0.0.1:${server.port}/api/health`);
      assert.equal(healthRes.status, 200);

      const unauthRes = await fetch(`http://127.0.0.1:${server.port}/`);
      assert.equal(unauthRes.status, 401);

      const authHeader = `Basic ${Buffer.from('eval:secret-pass').toString('base64')}`;
      const authedRes = await fetch(`http://127.0.0.1:${server.port}/`, {
        headers: { Authorization: authHeader },
      });
      assert.equal(authedRes.status, 200);

      await assert.rejects(
        new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws/voice?sessionId=auth-fail`, {
            origin: `http://127.0.0.1:${server.port}`,
          });
          ws.on('open', () => resolve());
          ws.on('error', reject);
        }),
      );

      const okWs = new WebSocket(`ws://127.0.0.1:${server.port}/ws/voice?sessionId=auth-ok`, {
        origin: `http://127.0.0.1:${server.port}`,
        headers: { Authorization: authHeader },
      });
      await new Promise<void>((resolve, reject) => {
        okWs.once('open', () => resolve());
        okWs.once('error', reject);
      });
      okWs.close();
    } finally {
      await server.close();
    }
  });
});
