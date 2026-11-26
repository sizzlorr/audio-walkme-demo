import {
  CONTACT_FIELD_KEYS,
  type ClientWsMessage,
  type ContactFieldKey,
  type ContactFieldUpdates,
} from '../types.js';

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

const ALLOWED_FIELD_SET = new Set<string>(CONTACT_FIELD_KEYS);
const MAX_SHORT_FIELD_LEN = 120;
const MAX_LONG_FIELD_LEN = 2000;
const MAX_WS_JSON_BYTES = 8192;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateUpdateContactArgs(raw: unknown): ValidationResult<ContactFieldUpdates> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }

  const out: ContactFieldUpdates = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!ALLOWED_FIELD_SET.has(key)) {
      return { ok: false, error: `Unsupported field key: ${key}` };
    }
    if (typeof val !== 'string') {
      return { ok: false, error: `Field "${key}" must be a string.` };
    }
    const maxLen = key === 'description' ? MAX_LONG_FIELD_LEN : MAX_SHORT_FIELD_LEN;
    if (val.length > maxLen) {
      return { ok: false, error: `Field "${key}" exceeds maximum length of ${maxLen}.` };
    }
    out[key as ContactFieldKey] = val;
  }

  return { ok: true, value: out };
}

export function validateSaveContactArgs(
  raw: unknown,
): ValidationResult<{ forceDuplicate: boolean }> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: { forceDuplicate: false } };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }

  for (const key of Object.keys(raw)) {
    if (key !== 'forceDuplicate') {
      return { ok: false, error: `Unsupported argument: ${key}` };
    }
  }

  if (raw.forceDuplicate !== undefined && typeof raw.forceDuplicate !== 'boolean') {
    return { ok: false, error: '"forceDuplicate" must be a boolean.' };
  }

  return { ok: true, value: { forceDuplicate: Boolean(raw.forceDuplicate) } };
}

export function validateAddStreamNoteArgs(raw: unknown): ValidationResult<{ note: string }> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }

  for (const key of Object.keys(raw)) {
    if (key !== 'note') {
      return { ok: false, error: `Unsupported argument: ${key}` };
    }
  }

  if (typeof raw.note !== 'string') {
    return { ok: false, error: '"note" must be a string.' };
  }

  const trimmed = raw.note.trim();
  if (!trimmed) {
    return { ok: false, error: '"note" must not be empty.' };
  }
  if (trimmed.length > MAX_LONG_FIELD_LEN) {
    return { ok: false, error: `"note" exceeds maximum length of ${MAX_LONG_FIELD_LEN}.` };
  }

  return { ok: true, value: { note: trimmed } };
}

export function validateClientWsMessage(rawText: string): ValidationResult<ClientWsMessage> {
  if (Buffer.byteLength(rawText, 'utf8') > MAX_WS_JSON_BYTES) {
    return { ok: false, error: 'WebSocket message exceeds maximum size.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Invalid JSON payload.' };
  }

  if (!isPlainObject(parsed) || typeof parsed.type !== 'string') {
    return { ok: false, error: 'Message must be an object with a string "type".' };
  }

  switch (parsed.type) {
    case 'start':
    case 'stop':
    case 'ping':
      return { ok: true, value: { type: parsed.type } };
    case 'text_input': {
      if (typeof parsed.text !== 'string') {
        return { ok: false, error: '"text" must be a string.' };
      }
      const trimmed = parsed.text.trim();
      if (!trimmed) {
        return { ok: false, error: '"text" must not be empty.' };
      }
      if (trimmed.length > MAX_LONG_FIELD_LEN) {
        return { ok: false, error: `"text" exceeds maximum length of ${MAX_LONG_FIELD_LEN}.` };
      }
      return { ok: true, value: { type: 'text_input', text: trimmed } };
    }
    default:
      return { ok: false, error: `Unsupported message type: ${parsed.type}` };
  }
}

export function isAllowedEspoUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && parsed.hostname === 'demo.us.espocrm.com';
  } catch {
    return false;
  }
}

export function isAllowedWsOrigin(
  origin: string | undefined,
  allowedPort: number,
  extraHost?: string,
): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const allowedHosts = new Set(['localhost', '127.0.0.1']);
    if (extraHost && extraHost !== '0.0.0.0') {
      allowedHosts.add(extraHost);
    }
    if (!allowedHosts.has(parsed.hostname)) {
      return false;
    }
    const effectivePort =
      parsed.port !== '' ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
    return effectivePort === allowedPort;
  } catch {
    return false;
  }
}
