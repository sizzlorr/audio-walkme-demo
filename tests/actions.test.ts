import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CrmActionRunner } from '../src/crm/actions.js';
import {
  createEmptyFormState,
  type AddEmailResult,
  type AddStreamNoteResult,
  type CancelContactResult,
  type ContactFieldKey,
  type ContactFieldUpdates,
  type CrmController,
  type CurrentView,
  type FormState,
  type RemoveEmailResult,
  type SaveContactResult,
  type ServerWsEvent,
} from '../src/types.js';

class MockCrmController implements CrmController {
  state: FormState = createEmptyFormState();
  view: CurrentView = 'other';
  url = 'https://demo.us.espocrm.com/';
  modalOpen = false;
  savedDuplicateOnce = false;
  postedNotes: string[] = [];
  updateDelayMs = 0;

  async startScreencast(): Promise<void> {}

  async ensureContactsListView(): Promise<{ currentView: CurrentView; formState: FormState }> {
    this.view = 'Contact/list';
    this.url = 'https://demo.us.espocrm.com/#Contact';
    this.modalOpen = false;
    this.state = createEmptyFormState();
    return { currentView: this.view, formState: { ...this.state } };
  }

  async ensureCreateContactView(): Promise<{ currentView: CurrentView; formState: FormState }> {
    this.view = 'Contact/create';
    this.url = 'https://demo.us.espocrm.com/#Contact/create';
    this.modalOpen = false;
    return { currentView: this.view, formState: { ...this.state } };
  }

  async prepareForFieldEdit(): Promise<CurrentView> {
    this.modalOpen = false;
    if (this.view === 'Contact/view') {
      this.view = 'Contact/edit';
      this.url = 'https://demo.us.espocrm.com/#Contact/edit/abc123';
    } else if (this.view !== 'Contact/edit') {
      this.view = 'Contact/create';
      this.url = 'https://demo.us.espocrm.com/#Contact/create';
    }
    return this.view;
  }

  async updateFields(
    updates: ContactFieldUpdates,
    signal?: AbortSignal,
  ): Promise<{ updatedKeys: ContactFieldKey[]; formState: FormState; currentView: CurrentView }> {
    if (this.updateDelayMs > 0) {
      await new Promise((r) => setTimeout(r, this.updateDelayMs));
    }
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const view = await this.prepareForFieldEdit();
    const updatedKeys: ContactFieldKey[] = [];
    for (const [k, v] of Object.entries(updates)) {
      if (v !== undefined) {
        const key = k as ContactFieldKey;
        this.state[key] = v;
        updatedKeys.push(key);
      }
    }
    return { updatedKeys, formState: { ...this.state }, currentView: view };
  }

  async addAdditionalEmail(email: string): Promise<AddEmailResult> {
    await this.prepareForFieldEdit();
    if (!this.state.email) {
      this.state.email = email;
    } else {
      this.state.additionalEmails = [...this.state.additionalEmails, email];
    }
    const emails = [this.state.email, ...this.state.additionalEmails].filter(Boolean);
    return { status: 'added', email, emails, formState: { ...this.state } };
  }

  async removeEmail(target: { email?: string; index?: number }): Promise<RemoveEmailResult> {
    await this.prepareForFieldEdit();
    const list = [this.state.email, ...this.state.additionalEmails].filter(Boolean);
    if (list.length === 0) {
      return { status: 'not_found', reason: 'No emails', emails: [], formState: { ...this.state } };
    }
    let idx = list.length - 1;
    if (target.email !== undefined) {
      idx = list.findIndex((e) => e.toLowerCase() === target.email!.toLowerCase());
    } else if (target.index !== undefined) {
      idx = target.index - 1;
    }
    if (idx < 0 || idx >= list.length) {
      return {
        status: 'not_found',
        reason: 'Not found',
        emails: list,
        formState: { ...this.state },
      };
    }
    const [removed] = list.splice(idx, 1);
    this.state.email = list[0] ?? '';
    this.state.additionalEmails = list.slice(1);
    return {
      status: 'removed',
      removedEmail: removed ?? '',
      emails: list,
      formState: { ...this.state },
    };
  }

  async saveContact(forceDuplicate: boolean): Promise<SaveContactResult> {
    if (!this.state.lastName) {
      return {
        status: 'validation_error',
        reason: 'Last Name is required.',
        formState: { ...this.state },
      };
    }
    if (!this.savedDuplicateOnce && !forceDuplicate) {
      this.savedDuplicateOnce = true;
      this.modalOpen = true;
      return {
        status: 'duplicate_warning',
        message: 'Potential duplicate found.',
      };
    }
    this.modalOpen = false;
    this.view = 'Contact/view';
    this.url = 'https://demo.us.espocrm.com/#Contact/view/rec123';
    return {
      status: 'saved',
      recordId: 'rec123',
      recordUrl: this.url,
      savedContact: { ...this.state },
    };
  }

  async addStreamNote(note: string): Promise<AddStreamNoteResult> {
    if (this.view !== 'Contact/view') {
      throw new Error('No saved Contact detail view open.');
    }
    this.postedNotes.push(note);
    return { status: 'posted', note };
  }

  async cancelContact(): Promise<CancelContactResult> {
    this.modalOpen = false;
    this.state = createEmptyFormState();
    this.view = 'other';
    this.url = 'https://demo.us.espocrm.com/#Contact';
    return {
      status: 'cancelled',
      currentView: this.view,
      formState: { ...this.state },
    };
  }

  async readFormState(): Promise<FormState> {
    return { ...this.state };
  }

  getCurrentUrl(): string {
    return this.url;
  }

  async dispose(): Promise<void> {}
}

describe('CrmActionRunner', () => {
  it('normalizes updates, clears fields via empty string, and edits in place post-save', async () => {
    const crm = new MockCrmController();
    const events: ServerWsEvent[] = [];
    const runner = new CrmActionRunner(crm, (e) => events.push(e));

    const nav = await runner.executeToolCall({
      id: 'c1',
      name: 'navigate_to_create_contact',
      args: {},
    });
    assert.equal(nav.cancelled, false);
    assert.equal(nav.response.response.status, 'ready');

    const upd = await runner.executeToolCall({
      id: 'c2',
      name: 'update_contact_fields',
      args: {
        firstName: 'Sarah',
        lastName: 'J-E-N-K-I-N-S-O-N',
        email: 'sarah at acme dot io',
        phone: '415 555 0192',
        description: 'VP Sales',
      },
    });
    assert.equal(upd.cancelled, false);
    assert.deepEqual(crm.state, {
      firstName: 'Sarah',
      lastName: 'Jenkinson',
      email: 'sarah@acme.io',
      additionalEmails: [],
      phone: '415-555-0192',
      description: 'VP Sales',
    });

    // Duplicate warning then forceDuplicate: true
    const dup = await runner.executeToolCall({ id: 'c3', name: 'save_contact', args: {} });
    assert.equal(dup.cancelled, false);
    assert.equal(dup.response.response.status, 'duplicate_warning');

    const saved = await runner.executeToolCall({
      id: 'c4',
      name: 'save_contact',
      args: { forceDuplicate: true },
    });
    assert.equal(saved.cancelled, false);
    assert.equal(saved.response.response.status, 'saved');
    assert.equal(crm.view, 'Contact/view');

    // Post-save update clears description via "" and switches to Contact/edit instead of Contact/create
    const postEdit = await runner.executeToolCall({
      id: 'c5',
      name: 'update_contact_fields',
      args: { description: '' },
    });
    assert.equal(postEdit.cancelled, false);
    assert.equal(postEdit.response.response.currentView, 'Contact/edit');
    assert.equal(crm.state.description, '');

    // Save again and post Stream note
    const resaved = await runner.executeToolCall({
      id: 'c6',
      name: 'save_contact',
      args: {},
    });
    assert.equal(resaved.cancelled, false);
    assert.equal(resaved.response.response.status, 'saved');

    const stream = await runner.executeToolCall({
      id: 'c7',
      name: 'add_stream_note',
      args: { note: 'Follow up Monday' },
    });
    assert.equal(stream.cancelled, false);
    assert.deepEqual(crm.postedNotes, ['Follow up Monday']);
    assert.ok(events.some((e) => e.type === 'state_update'));
  });

  it('rejects unknown field keys without mutating CRM state', async () => {
    const crm = new MockCrmController();
    const runner = new CrmActionRunner(crm, () => {});
    const res = await runner.executeToolCall({
      id: 'bad-1',
      name: 'update_contact_fields',
      args: { unknownKey: 'boom' },
    });
    assert.equal(res.cancelled, false);
    assert.equal(res.response.response.status, 'validation_error');
  });

  it('aborts queued calls via cancelCalls without executing or returning a tool response', async () => {
    const crm = new MockCrmController();
    crm.updateDelayMs = 30;
    const events: ServerWsEvent[] = [];
    const runner = new CrmActionRunner(crm, (e) => events.push(e));

    const p1 = runner.executeToolCall({
      id: 'k1',
      name: 'update_contact_fields',
      args: { firstName: 'First' },
    });
    const p2 = runner.executeToolCall({
      id: 'k2',
      name: 'update_contact_fields',
      args: { lastName: 'ShouldNotApply' },
    });

    runner.cancelCalls(['k2']);

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.cancelled, false);
    assert.equal(r2.cancelled, true);
    assert.equal(crm.state.firstName, 'First');
    assert.equal(crm.state.lastName, '');
    assert.ok(events.some((e) => e.type === 'tool_event' && e.id === 'k2' && e.status === 'cancelled'));
  });

  it('cancels the form via cancel_contact and resets state_update', async () => {
    const crm = new MockCrmController();
    const events: ServerWsEvent[] = [];
    const runner = new CrmActionRunner(crm, (e) => events.push(e));

    await runner.executeToolCall({
      id: 'u1',
      name: 'update_contact_fields',
      args: { firstName: 'John', lastName: 'Doe' },
    });

    const cancelRes = await runner.executeToolCall({
      id: 'c-cancel',
      name: 'cancel_contact',
      args: {},
    });

    assert.equal(cancelRes.cancelled, false);
    assert.equal(cancelRes.response.response.status, 'cancelled');
    assert.deepEqual(crm.state, createEmptyFormState());
    assert.ok(
      events.some(
        (e) =>
          e.type === 'state_update' &&
          e.formState.firstName === '' &&
          e.formState.lastName === '',
      ),
    );
  });

  it('navigates to Contacts list and discards unsaved draft fields', async () => {
    const crm = new MockCrmController();
    const events: ServerWsEvent[] = [];
    const runner = new CrmActionRunner(crm, (e) => events.push(e));

    await runner.executeToolCall({
      id: 'u-draft',
      name: 'update_contact_fields',
      args: { firstName: 'DraftName' },
    });

    const listRes = await runner.executeToolCall({
      id: 'nav-list',
      name: 'navigate_to_contacts_list',
      args: {},
    });

    assert.equal(listRes.cancelled, false);
    assert.equal(listRes.response.response.currentView, 'Contact/list');
    assert.deepEqual(crm.state, createEmptyFormState());
  });

  it('adds additional emails via + and removes targeted emails', async () => {
    const crm = new MockCrmController();
    const runner = new CrmActionRunner(crm, () => {});

    await runner.executeToolCall({
      id: 'e1',
      name: 'update_contact_fields',
      args: { email: 'primary at acme dot io' },
    });

    const addRes = await runner.executeToolCall({
      id: 'e2',
      name: 'add_additional_email',
      args: { email: 'backup at acme dot io' },
    });
    assert.equal(addRes.cancelled, false);
    assert.deepEqual(addRes.response.response.emails, ['primary@acme.io', 'backup@acme.io']);

    const remRes = await runner.executeToolCall({
      id: 'e3',
      name: 'remove_email',
      args: { email: 'backup at acme dot io' },
    });
    assert.equal(remRes.cancelled, false);
    assert.equal(remRes.response.response.status, 'removed');
    assert.deepEqual(remRes.response.response.emails, ['primary@acme.io']);
  });
});
