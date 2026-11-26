export const CONTACT_FIELD_KEYS = [
  'firstName',
  'lastName',
  'email',
  'phone',
  'description',
] as const;

export type ContactFieldKey = (typeof CONTACT_FIELD_KEYS)[number];

export type FormState = Record<ContactFieldKey, string> & {
  additionalEmails: string[];
};

export type ContactFieldUpdates = Partial<Record<ContactFieldKey, string>>;

export type CurrentView =
  | 'Contact/list'
  | 'Contact/create'
  | 'Contact/edit'
  | 'Contact/view'
  | 'other';

export interface NavigateResult {
  status: 'ready';
  currentView: CurrentView;
  formState: FormState;
}

export interface UpdateFieldsResult {
  status: 'updated';
  currentView: CurrentView;
  updatedKeys: ContactFieldKey[];
  formState: FormState;
}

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

export type ToolStatus = 'running' | 'done' | 'cancelled' | 'error';

export type ServerWsEvent =
  | { type: 'state_update'; formState: FormState }
  | {
      type: 'tool_event';
      id: string;
      name: string;
      args: Record<string, unknown>;
      durationMs?: number;
      status: ToolStatus;
      error?: string;
    }
  | { type: 'transcript'; role: 'user' | 'assistant'; text: string; isFinal: boolean }
  | { type: 'latency'; ttfaMs: number; bargeInCount: number }
  | { type: 'interrupt' }
  | { type: 'url_update'; url: string }
  | { type: 'session_status'; state: 'idle' | 'connecting' | 'active' | 'closed' }
  | { type: 'error'; message: string; recoverable: boolean };

export type ClientWsMessage =
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'text_input'; text: string }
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
  saveContact(forceDuplicate: boolean): Promise<SaveContactResult>;
  cancelContact(): Promise<CancelContactResult>;
  addStreamNote(note: string): Promise<AddStreamNoteResult>;
  readFormState(): Promise<FormState>;
  getCurrentUrl(): string;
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
    firstName: '',
    lastName: '',
    email: '',
    additionalEmails: [],
    phone: '',
    description: '',
  };
}
