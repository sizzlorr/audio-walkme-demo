export const CONTACT_FIELD_KEYS = [
  'salutationName',
  'firstName',
  'lastName',
  'email',
  'phone',
  'phoneType',
  'description',
] as const;

export const SALUTATION_OPTIONS = ['Mr.', 'Ms.', 'Mrs.', 'Dr.'] as const;

export const PHONE_TYPES = ['Mobile', 'Office', 'Home', 'Fax', 'Other'] as const;

export type PhoneType = (typeof PHONE_TYPES)[number];

export interface PhoneEntry {
  number: string;
  type: string;
}

export type ContactFieldKey = (typeof CONTACT_FIELD_KEYS)[number];

export type FormState = Record<ContactFieldKey, string> & {
  accounts: string[];
  accountTitles: Record<string, string>;
  additionalEmails: string[];
  additionalPhones: PhoneEntry[];
};

export type ContactFieldUpdates = Partial<Record<ContactFieldKey, string>>;

export type CurrentView =
  | 'Contact/list'
  | 'Contact/create'
  | 'Contact/edit'
  | 'Contact/view'
  | 'other';

export type SaveContactResult =
  | {
      status: 'saved';
      recordId: string;
      recordUrl: string;
      savedContact: FormState;
    }
  | {
      status: 'duplicate_warning';
      message: string;
    }
  | {
      status: 'validation_error';
      reason: string;
      formState: FormState;
    };

export interface AddStreamNoteResult {
  status: 'posted';
  note: string;
}

export interface CancelContactResult {
  status: 'cancelled';
  currentView: CurrentView;
  formState: FormState;
}

export interface AddEmailResult {
  status: 'added';
  email: string;
  emails: string[];
  formState: FormState;
}

export type RemoveEmailResult =
  | {
      status: 'removed';
      removedEmail: string;
      emails: string[];
      formState: FormState;
    }
  | {
      status: 'not_found';
      reason: string;
      emails: string[];
      formState: FormState;
    };

export interface AddPhoneResult {
  status: 'added';
  phone: string;
  phoneType: PhoneType;
  phones: PhoneEntry[];
  formState: FormState;
}

export type SetPhoneTypeResult =
  | {
      status: 'updated';
      phoneType: PhoneType;
      index: number;
      phones: PhoneEntry[];
      formState: FormState;
    }
  | {
      status: 'not_found';
      reason: string;
      phones: PhoneEntry[];
      formState: FormState;
    };

export type RemovePhoneResult =
  | {
      status: 'removed';
      removedPhone: string;
      phones: PhoneEntry[];
      formState: FormState;
    }
  | {
      status: 'not_found';
      reason: string;
      phones: PhoneEntry[];
      formState: FormState;
    };

export interface BrowseAccountsResult {
  status: 'open';
  query?: string;
  availableAccounts: string[];
  accounts: string[];
  formState: FormState;
}

export interface CloseAccountsModalResult {
  status: 'closed' | 'already_closed';
  accounts: string[];
  formState: FormState;
}

export type SelectAccountsResult =
  | {
      status: 'selected';
      selected: string[];
      notFound: string[];
      availableAccounts?: string[];
      accounts: string[];
      formState: FormState;
    }
  | {
      status: 'not_found';
      notFound: string[];
      availableAccounts: string[];
      accounts: string[];
      formState: FormState;
    };

export type RemoveAccountResult =
  | {
      status: 'removed';
      removedAccount: string;
      accounts: string[];
      formState: FormState;
    }
  | {
      status: 'not_found';
      reason: string;
      accounts: string[];
      formState: FormState;
    };

export type SetAccountTitleResult =
  | {
      status: 'updated' | 'removed';
      account: string;
      title: string;
      accounts: string[];
      accountTitles: Record<string, string>;
      formState: FormState;
    }
  | {
      status: 'not_found';
      reason: string;
      accounts: string[];
      accountTitles: Record<string, string>;
      formState: FormState;
    };

export type ServerWsEvent =
  | { type: 'state_update'; formState: FormState }
  | {
      type: 'tool_event';
      id: string;
      name: string;
      args: Record<string, unknown>;
      durationMs?: number;
      status: 'running' | 'done' | 'cancelled' | 'error';
      error?: string;
    }
  | { type: 'transcript'; role: 'user' | 'assistant'; text: string; isFinal: boolean }
  | { type: 'latency'; ttfaMs: number; bargeInCount: number }
  | { type: 'interrupt' }
  | { type: 'url_update'; url: string }
  | { type: 'session_status'; state: 'idle' | 'connecting' | 'active' | 'closed' }
  | { type: 'error'; message: string; recoverable: boolean };

export type UiTheme = 'loft' | 'lego';

export type ClientWsMessage =
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'text_input'; text: string }
  | { type: 'set_theme'; theme: UiTheme }
  | { type: 'ping' };

export interface ScreencastFrame {
  jpeg: Buffer;
  url: string;
}

export interface CrmController {
  startScreencast(onFrame: (frame: ScreencastFrame) => void): Promise<void>;
  ensureContactsListView(): Promise<{ currentView: CurrentView; formState: FormState }>;
  ensureCreateContactView(): Promise<{ currentView: CurrentView; formState: FormState }>;
  prepareForFieldEdit(): Promise<CurrentView>;
  updateFields(
    updates: ContactFieldUpdates,
    signal?: AbortSignal,
  ): Promise<{
    updatedKeys: ContactFieldKey[];
    formState: FormState;
    currentView: CurrentView;
  }>;
  addAdditionalEmail(email: string, signal?: AbortSignal): Promise<AddEmailResult>;
  removeEmail(
    target: { email?: string; index?: number },
    signal?: AbortSignal,
  ): Promise<RemoveEmailResult>;
  addAdditionalPhone(
    phone: string,
    phoneType?: PhoneType,
    signal?: AbortSignal,
  ): Promise<AddPhoneResult>;
  setPhoneType(
    target: { phoneType: PhoneType; phone?: string; index?: number },
    signal?: AbortSignal,
  ): Promise<SetPhoneTypeResult>;
  removePhone(
    target: { phone?: string; index?: number },
    signal?: AbortSignal,
  ): Promise<RemovePhoneResult>;
  browseAccounts(query?: string, signal?: AbortSignal): Promise<BrowseAccountsResult>;
  closeAccountsModal(signal?: AbortSignal): Promise<CloseAccountsModalResult>;
  selectAccounts(names: string[], signal?: AbortSignal): Promise<SelectAccountsResult>;
  removeAccount(
    target: { name?: string; index?: number },
    signal?: AbortSignal,
  ): Promise<RemoveAccountResult>;
  setAccountTitle(
    target: { title: string; account?: string; index?: number },
    signal?: AbortSignal,
  ): Promise<SetAccountTitleResult>;
  saveContact(forceDuplicate: boolean): Promise<SaveContactResult>;
  cancelContact(): Promise<CancelContactResult>;
  addStreamNote(note: string): Promise<AddStreamNoteResult>;
  readFormState(): Promise<FormState>;
  getCurrentUrl(): string;
  setTheme?(theme: UiTheme): void;
  dispose(): Promise<void>;
}

export interface ToolCallRequest {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ToolResponsePayload {
  id: string;
  name: string;
  response: Record<string, unknown>;
}

export type VoiceSessionEvent =
  | { type: 'audio'; pcm24k: Buffer }
  | { type: 'transcript'; role: 'user' | 'assistant'; text: string; isFinal: boolean }
  | { type: 'interrupt'; bargeInCount: number }
  | { type: 'tool_calls'; calls: ToolCallRequest[] }
  | { type: 'tool_call_cancellation'; ids: string[] }
  | { type: 'latency'; ttfaMs: number; bargeInCount: number }
  | { type: 'error'; message: string; recoverable: boolean }
  | { type: 'close'; reason?: string };

export interface VoiceSession {
  connect(): Promise<void>;
  sendAudioPcm(pcm16k: Buffer): void;
  sendTextTurn(text: string): void;
  sendToolResponses(responses: ToolResponsePayload[]): void;
  onEvent(handler: (event: VoiceSessionEvent) => void): () => void;
  dispose(): Promise<void>;
}

export function createEmptyFormState(): FormState {
  return {
    salutationName: '',
    firstName: '',
    lastName: '',
    accounts: [],
    accountTitles: {},
    email: '',
    additionalEmails: [],
    phone: '',
    phoneType: '',
    additionalPhones: [],
    description: '',
  };
}
