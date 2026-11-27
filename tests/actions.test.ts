import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CrmActionRunner } from '../src/crm/actions.js';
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
  type PhoneEntry,
  type PhoneType,
  type RemoveAccountResult,
  type RemoveEmailResult,
  type RemovePhoneResult,
  type SaveContactResult,
  type SelectAccountsResult,
  type ServerWsEvent,
  type SetAccountTitleResult,
  type SetPhoneTypeResult,
} from '../src/types.js';

class MockCrmController implements CrmController {
  state: FormState = createEmptyFormState();
  view: CurrentView = 'other';
  url = 'https://demo.us.espocrm.com/';
  modalOpen = false;
  savedDuplicateOnce = false;
  postedNotes: string[] = [];
  updateDelayMs = 0;
  availableAccounts = ['Janeville', 'Intelacard', 'Stop & Shop'];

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

  private getPhoneEntries(): PhoneEntry[] {
    const list: PhoneEntry[] = [];
    if (this.state.phone) {
      list.push({ number: this.state.phone, type: this.state.phoneType || 'Mobile' });
    }
    list.push(...this.state.additionalPhones);
    return list;
  }

  async addAdditionalPhone(phone: string, phoneType?: PhoneType): Promise<AddPhoneResult> {
    await this.prepareForFieldEdit();
    const resolvedType: PhoneType = phoneType ?? 'Mobile';
    if (!this.state.phone) {
      this.state.phone = phone;
      this.state.phoneType = resolvedType;
    } else {
      this.state.additionalPhones = [
        ...this.state.additionalPhones,
        { number: phone, type: resolvedType },
      ];
    }
    return {
      status: 'added',
      phone,
      phoneType: resolvedType,
      phones: this.getPhoneEntries(),
      formState: { ...this.state },
    };
  }

  async setPhoneType(target: {
    phoneType: PhoneType;
    phone?: string;
    index?: number;
  }): Promise<SetPhoneTypeResult> {
    await this.prepareForFieldEdit();
    const list = this.getPhoneEntries();
    let idx = 0;
    if (target.phone !== undefined) {
      idx = list.findIndex((p) => p.number === target.phone);
    } else if (target.index !== undefined) {
      idx = target.index - 1;
    }
    if (idx === 0) {
      this.state.phoneType = target.phoneType;
      return {
        status: 'updated',
        phoneType: target.phoneType,
        index: 1,
        phones: this.getPhoneEntries(),
        formState: { ...this.state },
      };
    }
    const extraIdx = idx - 1;
    if (extraIdx < 0 || extraIdx >= this.state.additionalPhones.length) {
      return {
        status: 'not_found',
        reason: 'Phone slot not found',
        phones: list,
        formState: { ...this.state },
      };
    }
    const updatedExtras = [...this.state.additionalPhones];
    updatedExtras[extraIdx] = {
      number: updatedExtras[extraIdx]!.number,
      type: target.phoneType,
    };
    this.state.additionalPhones = updatedExtras;
    return {
      status: 'updated',
      phoneType: target.phoneType,
      index: idx + 1,
      phones: this.getPhoneEntries(),
      formState: { ...this.state },
    };
  }

  async removePhone(target: { phone?: string; index?: number }): Promise<RemovePhoneResult> {
    await this.prepareForFieldEdit();
    const list = this.getPhoneEntries();
    if (list.length === 0) {
      return {
        status: 'not_found',
        reason: 'No phones',
        phones: [],
        formState: { ...this.state },
      };
    }
    let idx = list.length - 1;
    if (target.phone !== undefined) {
      idx = list.findIndex((p) => p.number === target.phone);
    } else if (target.index !== undefined) {
      idx = target.index - 1;
    }
    if (idx < 0 || idx >= list.length) {
      return {
        status: 'not_found',
        reason: 'Not found',
        phones: list,
        formState: { ...this.state },
      };
    }
    const [removed] = list.splice(idx, 1);
    this.state.phone = list[0]?.number ?? '';
    this.state.phoneType = list[0]?.type ?? '';
    this.state.additionalPhones = list.slice(1);
    return {
      status: 'removed',
      removedPhone: removed?.number ?? '',
      phones: list,
      formState: { ...this.state },
    };
  }

  async browseAccounts(query?: string): Promise<BrowseAccountsResult> {
    await this.prepareForFieldEdit();
    this.modalOpen = true;
    const filtered = query
      ? this.availableAccounts.filter((a) => a.toLowerCase().includes(query.toLowerCase()))
      : [...this.availableAccounts];
    return {
      status: 'open',
      ...(query ? { query } : {}),
      availableAccounts: filtered,
      accounts: [...this.state.accounts],
      formState: { ...this.state },
    };
  }

  async selectAccounts(names: string[]): Promise<SelectAccountsResult> {
    await this.prepareForFieldEdit();
    const selected: string[] = [];
    const notFound: string[] = [];
    for (const raw of names) {
      const match = this.availableAccounts.find(
        (a) => a.toLowerCase() === raw.trim().toLowerCase(),
      );
      if (match) {
        if (!this.state.accounts.includes(match)) {
          this.state.accounts = [...this.state.accounts, match];
        }
        selected.push(match);
      } else {
        notFound.push(raw);
      }
    }
    if (selected.length === 0 && notFound.length > 0) {
      return {
        status: 'not_found',
        notFound,
        availableAccounts: [...this.availableAccounts],
        accounts: [...this.state.accounts],
        formState: { ...this.state },
      };
    }
    this.modalOpen = false;
    return {
      status: 'selected',
      selected,
      notFound,
      accounts: [...this.state.accounts],
      formState: { ...this.state },
    };
  }

  async removeAccount(target: { name?: string; index?: number }): Promise<RemoveAccountResult> {
    await this.prepareForFieldEdit();
    const list = [...this.state.accounts];
    let idx = list.length - 1;
    if (target.name !== undefined) {
      idx = list.findIndex((a) => a.toLowerCase() === target.name!.toLowerCase());
    } else if (target.index !== undefined) {
      idx = target.index - 1;
    }
    if (idx < 0 || idx >= list.length) {
      return {
        status: 'not_found',
        reason: 'Not found',
        accounts: list,
        formState: { ...this.state },
      };
    }
    const [removed] = list.splice(idx, 1);
    this.state.accounts = list;
    const nextTitles = { ...this.state.accountTitles };
    if (removed) {
      delete nextTitles[removed];
    }
    this.state.accountTitles = nextTitles;
    return {
      status: 'removed',
      removedAccount: removed ?? '',
      accounts: list,
      formState: { ...this.state },
    };
  }

  async setAccountTitle(target: {
    title: string;
    account?: string;
    index?: number;
  }): Promise<SetAccountTitleResult> {
    await this.prepareForFieldEdit();
    const list = [...this.state.accounts];
    if (list.length === 0) {
      return {
        status: 'not_found',
        reason: 'No linked accounts',
        accounts: [],
        accountTitles: {},
        formState: { ...this.state },
      };
    }
    let idx = list.length - 1;
    if (target.account !== undefined) {
      idx = list.findIndex((a) => a.toLowerCase() === target.account!.trim().toLowerCase());
    } else if (target.index !== undefined) {
      idx = target.index - 1;
    }
    if (idx < 0 || idx >= list.length) {
      return {
        status: 'not_found',
        reason: 'Not found',
        accounts: list,
        accountTitles: { ...this.state.accountTitles },
        formState: { ...this.state },
      };
    }
    const account = list[idx]!;
    const nextTitles = { ...this.state.accountTitles };
    if (target.title === '') {
      delete nextTitles[account];
    } else {
      nextTitles[account] = target.title;
    }
    this.state.accountTitles = nextTitles;
    return {
      status: target.title === '' ? 'removed' : 'updated',
      account,
      title: target.title,
      accounts: list,
      accountTitles: { ...nextTitles },
      formState: { ...this.state },
    };
  }

  async closeAccountsModal(): Promise<CloseAccountsModalResult> {
    if (!this.modalOpen) {
      return {
        status: 'already_closed',
        accounts: [...this.state.accounts],
        formState: { ...this.state },
      };
    }
    this.modalOpen = false;
    return {
      status: 'closed',
      accounts: [...this.state.accounts],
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
        salutationName: 'Dr',
        firstName: 'Sarah',
        lastName: 'J-E-N-K-I-N-S-O-N',
        email: 'sarah at acme dot io',
        phone: '415 555 0192',
        description: 'VP Sales',
      },
    });
    assert.equal(upd.cancelled, false);
    assert.deepEqual(crm.state, {
      salutationName: 'Dr.',
      firstName: 'Sarah',
      lastName: 'Jenkinson',
      accounts: [],
      accountTitles: {},
      email: 'sarah@acme.io',
      additionalEmails: [],
      phone: '415-555-0192',
      phoneType: '',
      additionalPhones: [],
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
    const runner = new CrmActionRunner(crm, () => {});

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

  it('browses, links multiple accounts, handles not_found, and unlinks accounts', async () => {
    const crm = new MockCrmController();
    const runner = new CrmActionRunner(crm, () => {});

    const browseRes = await runner.executeToolCall({
      id: 'a1',
      name: 'browse_accounts',
      args: {},
    });
    assert.equal(browseRes.cancelled, false);
    assert.equal(browseRes.response.response.status, 'open');
    assert.deepEqual(browseRes.response.response.availableAccounts, [
      'Janeville',
      'Intelacard',
      'Stop & Shop',
    ]);
    assert.equal(crm.modalOpen, true);

    const closeRes = await runner.executeToolCall({
      id: 'a1b',
      name: 'close_accounts_modal',
      args: {},
    });
    assert.equal(closeRes.cancelled, false);
    assert.equal(closeRes.response.response.status, 'closed');
    assert.equal(crm.modalOpen, false);

    const closeAgainRes = await runner.executeToolCall({
      id: 'a1c',
      name: 'close_accounts_modal',
      args: {},
    });
    assert.equal(closeAgainRes.cancelled, false);
    assert.equal(closeAgainRes.response.response.status, 'already_closed');

    const selRes = await runner.executeToolCall({
      id: 'a2',
      name: 'select_accounts',
      args: { names: ['Janeville', 'Intelacard'] },
    });
    assert.equal(selRes.cancelled, false);
    assert.equal(selRes.response.response.status, 'selected');
    assert.deepEqual(crm.state.accounts, ['Janeville', 'Intelacard']);

    const addTitleRes = await runner.executeToolCall({
      id: 'a2b',
      name: 'set_account_title',
      args: { account: 'Janeville', title: 'VP Sales' },
    });
    assert.equal(addTitleRes.cancelled, false);
    assert.equal(addTitleRes.response.response.status, 'updated');
    assert.equal(crm.state.accountTitles.Janeville, 'VP Sales');

    const chgTitleRes = await runner.executeToolCall({
      id: 'a2c',
      name: 'set_account_title',
      args: { index: 1, title: 'CTO' },
    });
    assert.equal(chgTitleRes.cancelled, false);
    assert.equal(crm.state.accountTitles.Janeville, 'CTO');

    const clrTitleRes = await runner.executeToolCall({
      id: 'a2d',
      name: 'set_account_title',
      args: { account: 'Janeville', title: '' },
    });
    assert.equal(clrTitleRes.cancelled, false);
    assert.equal(clrTitleRes.response.response.status, 'removed');
    assert.equal(crm.state.accountTitles.Janeville, undefined);

    const missTitleRes = await runner.executeToolCall({
      id: 'a2e',
      name: 'set_account_title',
      args: { account: 'Nonexistent', title: 'Advisor' },
    });
    assert.equal(missTitleRes.cancelled, false);
    assert.equal(missTitleRes.response.response.status, 'not_found');

    const missRes = await runner.executeToolCall({
      id: 'a3',
      name: 'select_accounts',
      args: { names: ['Nonexistent Corp'] },
    });
    assert.equal(missRes.cancelled, false);
    assert.equal(missRes.response.response.status, 'not_found');

    const remRes = await runner.executeToolCall({
      id: 'a4',
      name: 'remove_account',
      args: { name: 'Janeville' },
    });
    assert.equal(remRes.cancelled, false);
    assert.equal(remRes.response.response.status, 'removed');
    assert.deepEqual(crm.state.accounts, ['Intelacard']);
  });

  it('sets primary phone type, adds additional phones with type, updates row type, and removes phones', async () => {
    const crm = new MockCrmController();
    const runner = new CrmActionRunner(crm, () => {});

    await runner.executeToolCall({
      id: 'p1',
      name: 'update_contact_fields',
      args: { phone: '415 555 0192', phoneType: 'work' },
    });
    assert.equal(crm.state.phone, '415-555-0192');
    assert.equal(crm.state.phoneType, 'Office');

    const addRes = await runner.executeToolCall({
      id: 'p2',
      name: 'add_additional_phone',
      args: { phone: '415 555 0188', phoneType: 'personal' },
    });
    assert.equal(addRes.cancelled, false);
    assert.deepEqual(addRes.response.response.phones, [
      { number: '415-555-0192', type: 'Office' },
      { number: '415-555-0188', type: 'Home' },
    ]);

    const typeRes = await runner.executeToolCall({
      id: 'p3',
      name: 'set_phone_type',
      args: { index: 2, phoneType: 'fax' },
    });
    assert.equal(typeRes.cancelled, false);
    assert.equal(typeRes.response.response.status, 'updated');
    assert.deepEqual(crm.state.additionalPhones, [{ number: '415-555-0188', type: 'Fax' }]);

    const remRes = await runner.executeToolCall({
      id: 'p4',
      name: 'remove_phone',
      args: { phone: '415 555 0188' },
    });
    assert.equal(remRes.cancelled, false);
    assert.equal(remRes.response.response.status, 'removed');
    assert.deepEqual(remRes.response.response.phones, [
      { number: '415-555-0192', type: 'Office' },
    ]);
  });
});
