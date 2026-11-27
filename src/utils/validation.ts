import { timingSafeEqual } from 'node:crypto';
import { normalizePhoneType, normalizeSalutation } from '../crm/normalizer.js';
import {
  CONTACT_FIELD_KEYS,
  PHONE_TYPES,
  SALUTATION_OPTIONS,
  type ClientWsMessage,
  type ContactFieldKey,
  type ContactFieldUpdates,
  type PhoneType,
} from '../types.js';

type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

const ALLOWED_FIELD_SET = new Set<string>(CONTACT_FIELD_KEYS);
const MAX_SHORT_FIELD_LEN = 120;
const MAX_ACCOUNT_TITLE_LEN = 100;
const MAX_LONG_FIELD_LEN = 2000;
const MAX_WS_JSON_BYTES = 8192;
const ENGLISH_ASCII_RE = /^[\x20-\x7E\r\n\t]*$/;

export function sanitizeEnglishPunctuation(value: string): string {
  return value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ');
}

export function isEnglishAscii(value: string): boolean {
  return ENGLISH_ASCII_RE.test(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  prefix = 'Unsupported argument',
): string | null {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      return `${prefix}: ${key}`;
    }
  }
  return null;
}

function validateAsciiString(
  raw: unknown,
  label: string,
  options: {
    maxLen: number;
    trim?: boolean;
    allowEmpty?: boolean;
    emptyError?: string;
    asciiError?: string;
  },
): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: `${label} must be a string.` };
  }
  const normalized = sanitizeEnglishPunctuation(raw);
  const value = options.trim ? normalized.trim() : normalized;
  if (!options.allowEmpty && !value) {
    return { ok: false, error: options.emptyError ?? `${label} must not be empty.` };
  }
  if (!isEnglishAscii(value)) {
    return {
      ok: false,
      error: options.asciiError ?? `${label} must contain English (ASCII) characters only.`,
    };
  }
  if (value.length > options.maxLen) {
    return {
      ok: false,
      error: `${label} exceeds maximum length of ${options.maxLen}.`,
    };
  }
  return { ok: true, value };
}

export function validateUpdateContactArgs(raw: unknown): ValidationResult<ContactFieldUpdates> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const keyError = validateAllowedKeys(raw, ALLOWED_FIELD_SET, 'Unsupported field key');
  if (keyError) {
    return { ok: false, error: keyError };
  }

  const out: ContactFieldUpdates = {};
  for (const [key, val] of Object.entries(raw)) {
    const maxLen = key === 'description' ? MAX_LONG_FIELD_LEN : MAX_SHORT_FIELD_LEN;
    const strRes = validateAsciiString(val, `Field "${key}"`, {
      maxLen,
      allowEmpty: true,
    });
    if (!strRes.ok) {
      return strRes;
    }

    if (key === 'salutationName') {
      const normalized = normalizeSalutation(strRes.value);
      if (
        normalized !== '' &&
        !(SALUTATION_OPTIONS as readonly string[]).includes(normalized)
      ) {
        return {
          ok: false,
          error: 'Field "salutationName" must be one of: Mr., Ms., Mrs., Dr. (or "" to clear).',
        };
      }
      out.salutationName = normalized;
    } else if (key === 'phoneType') {
      const normalized = normalizePhoneType(strRes.value);
      if (!(PHONE_TYPES as readonly string[]).includes(normalized)) {
        return {
          ok: false,
          error: 'Field "phoneType" must be one of: Mobile, Office, Home, Fax, Other.',
        };
      }
      out.phoneType = normalized;
    } else {
      out[key as ContactFieldKey] = strRes.value;
    }
  }

  return { ok: true, value: out };
}

const SAVE_CONTACT_KEYS = new Set(['forceDuplicate']);
const STREAM_NOTE_KEYS = new Set(['note']);
const ADD_EMAIL_KEYS = new Set(['email']);
const REMOVE_EMAIL_KEYS = new Set(['email', 'index']);
const ADD_PHONE_KEYS = new Set(['phone', 'phoneType']);
const SET_PHONE_TYPE_KEYS = new Set(['phoneType', 'phone', 'index']);
const REMOVE_PHONE_KEYS = new Set(['phone', 'index']);
const BROWSE_ACCOUNTS_KEYS = new Set(['query']);
const SELECT_ACCOUNTS_KEYS = new Set(['names']);
const REMOVE_ACCOUNT_KEYS = new Set(['name', 'index']);
const SET_ACCOUNT_TITLE_KEYS = new Set(['title', 'account', 'index']);

export function validateSaveContactArgs(
  raw: unknown,
): ValidationResult<{ forceDuplicate: boolean }> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: { forceDuplicate: false } };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const keyError = validateAllowedKeys(raw, SAVE_CONTACT_KEYS);
  if (keyError) {
    return { ok: false, error: keyError };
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
  const keyError = validateAllowedKeys(raw, STREAM_NOTE_KEYS);
  if (keyError) {
    return { ok: false, error: keyError };
  }

  const noteRes = validateAsciiString(raw.note, '"note"', {
    maxLen: MAX_LONG_FIELD_LEN,
    trim: true,
  });
  return noteRes.ok ? { ok: true, value: { note: noteRes.value } } : noteRes;
}

export function validateAddEmailArgs(raw: unknown): ValidationResult<{ email: string }> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const keyError = validateAllowedKeys(raw, ADD_EMAIL_KEYS);
  if (keyError) {
    return { ok: false, error: keyError };
  }

  const emailRes = validateAsciiString(raw.email, '"email"', {
    maxLen: MAX_SHORT_FIELD_LEN,
    trim: true,
  });
  return emailRes.ok ? { ok: true, value: { email: emailRes.value } } : emailRes;
}

export function validateRemoveEmailArgs(
  raw: unknown,
): ValidationResult<{ email?: string; index?: number }> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: {} };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const keyError = validateAllowedKeys(raw, REMOVE_EMAIL_KEYS);
  if (keyError) {
    return { ok: false, error: keyError };
  }

  const out: { email?: string; index?: number } = {};
  if (raw.email !== undefined) {
    const emailRes = validateAsciiString(raw.email, '"email"', {
      maxLen: MAX_SHORT_FIELD_LEN,
      trim: true,
      emptyError: '"email" must not be empty when provided.',
    });
    if (!emailRes.ok) {
      return emailRes;
    }
    out.email = emailRes.value;
  }

  if (raw.index !== undefined) {
    if (typeof raw.index !== 'number' || !Number.isInteger(raw.index) || raw.index < 1) {
      return { ok: false, error: '"index" must be a positive integer (1 or greater).' };
    }
    out.index = raw.index;
  }

  return { ok: true, value: out };
}

export function validateAddPhoneArgs(
  raw: unknown,
): ValidationResult<{ phone: string; phoneType?: PhoneType }> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const keyError = validateAllowedKeys(raw, ADD_PHONE_KEYS);
  if (keyError) {
    return { ok: false, error: keyError };
  }

  const phoneRes = validateAsciiString(raw.phone, '"phone"', {
    maxLen: MAX_SHORT_FIELD_LEN,
    trim: true,
  });
  if (!phoneRes.ok) {
    return phoneRes;
  }

  const out: { phone: string; phoneType?: PhoneType } = { phone: phoneRes.value };
  if (raw.phoneType !== undefined) {
    const typeRes = validateAsciiString(raw.phoneType, '"phoneType"', {
      maxLen: MAX_SHORT_FIELD_LEN,
      trim: true,
    });
    if (!typeRes.ok) {
      return typeRes;
    }
    const normalized = normalizePhoneType(typeRes.value);
    if (!(PHONE_TYPES as readonly string[]).includes(normalized)) {
      return {
        ok: false,
        error: '"phoneType" must be one of: Mobile, Office, Home, Fax, Other.',
      };
    }
    out.phoneType = normalized as PhoneType;
  }

  return { ok: true, value: out };
}

export function validateSetPhoneTypeArgs(
  raw: unknown,
): ValidationResult<{ phoneType: PhoneType; phone?: string; index?: number }> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const keyError = validateAllowedKeys(raw, SET_PHONE_TYPE_KEYS);
  if (keyError) {
    return { ok: false, error: keyError };
  }

  const typeRes = validateAsciiString(raw.phoneType, '"phoneType"', {
    maxLen: MAX_SHORT_FIELD_LEN,
    trim: true,
  });
  if (!typeRes.ok) {
    return typeRes;
  }
  const normalized = normalizePhoneType(typeRes.value);
  if (!(PHONE_TYPES as readonly string[]).includes(normalized)) {
    return {
      ok: false,
      error: '"phoneType" must be one of: Mobile, Office, Home, Fax, Other.',
    };
  }

  const out: { phoneType: PhoneType; phone?: string; index?: number } = {
    phoneType: normalized as PhoneType,
  };
  if (raw.phone !== undefined) {
    const phoneRes = validateAsciiString(raw.phone, '"phone"', {
      maxLen: MAX_SHORT_FIELD_LEN,
      trim: true,
      emptyError: '"phone" must not be empty when provided.',
    });
    if (!phoneRes.ok) {
      return phoneRes;
    }
    out.phone = phoneRes.value;
  }

  if (raw.index !== undefined) {
    if (typeof raw.index !== 'number' || !Number.isInteger(raw.index) || raw.index < 1) {
      return { ok: false, error: '"index" must be a positive integer (1 or greater).' };
    }
    out.index = raw.index;
  }

  return { ok: true, value: out };
}

export function validateRemovePhoneArgs(
  raw: unknown,
): ValidationResult<{ phone?: string; index?: number }> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: {} };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const keyError = validateAllowedKeys(raw, REMOVE_PHONE_KEYS);
  if (keyError) {
    return { ok: false, error: keyError };
  }

  const out: { phone?: string; index?: number } = {};
  if (raw.phone !== undefined) {
    const phoneRes = validateAsciiString(raw.phone, '"phone"', {
      maxLen: MAX_SHORT_FIELD_LEN,
      trim: true,
      emptyError: '"phone" must not be empty when provided.',
    });
    if (!phoneRes.ok) {
      return phoneRes;
    }
    out.phone = phoneRes.value;
  }

  if (raw.index !== undefined) {
    if (typeof raw.index !== 'number' || !Number.isInteger(raw.index) || raw.index < 1) {
      return { ok: false, error: '"index" must be a positive integer (1 or greater).' };
    }
    out.index = raw.index;
  }

  return { ok: true, value: out };
}

export function validateBrowseAccountsArgs(raw: unknown): ValidationResult<{ query?: string }> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: {} };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const keyError = validateAllowedKeys(raw, BROWSE_ACCOUNTS_KEYS);
  if (keyError) {
    return { ok: false, error: keyError };
  }
  if (raw.query === undefined) {
    return { ok: true, value: {} };
  }

  const queryRes = validateAsciiString(raw.query, '"query"', {
    maxLen: MAX_SHORT_FIELD_LEN,
    trim: true,
    allowEmpty: true,
  });
  if (!queryRes.ok) {
    return queryRes;
  }
  return queryRes.value ? { ok: true, value: { query: queryRes.value } } : { ok: true, value: {} };
}

export function validateSelectAccountsArgs(
  raw: unknown,
): ValidationResult<{ names: string[] }> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const keyError = validateAllowedKeys(raw, SELECT_ACCOUNTS_KEYS);
  if (keyError) {
    return { ok: false, error: keyError };
  }
  if (!Array.isArray(raw.names) || raw.names.length === 0) {
    return { ok: false, error: '"names" must be a non-empty array of account names.' };
  }
  if (raw.names.length > 10) {
    return { ok: false, error: '"names" cannot contain more than 10 entries at once.' };
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw.names) {
    const itemRes = validateAsciiString(item, 'Account name', {
      maxLen: MAX_SHORT_FIELD_LEN,
      trim: true,
    });
    if (!itemRes.ok) {
      return itemRes;
    }
    const lower = itemRes.value.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(itemRes.value);
    }
  }

  return { ok: true, value: { names: out } };
}

export function validateRemoveAccountArgs(
  raw: unknown,
): ValidationResult<{ name?: string; index?: number }> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: {} };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const keyError = validateAllowedKeys(raw, REMOVE_ACCOUNT_KEYS);
  if (keyError) {
    return { ok: false, error: keyError };
  }

  const out: { name?: string; index?: number } = {};
  if (raw.name !== undefined) {
    const nameRes = validateAsciiString(raw.name, '"name"', {
      maxLen: MAX_SHORT_FIELD_LEN,
      trim: true,
      emptyError: '"name" must not be empty when provided.',
    });
    if (!nameRes.ok) {
      return nameRes;
    }
    out.name = nameRes.value;
  }

  if (raw.index !== undefined) {
    if (typeof raw.index !== 'number' || !Number.isInteger(raw.index) || raw.index < 1) {
      return { ok: false, error: '"index" must be a positive integer (1 or greater).' };
    }
    out.index = raw.index;
  }

  return { ok: true, value: out };
}

export function validateSetAccountTitleArgs(
  raw: unknown,
): ValidationResult<{ title: string; account?: string; index?: number }> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const keyError = validateAllowedKeys(raw, SET_ACCOUNT_TITLE_KEYS);
  if (keyError) {
    return { ok: false, error: keyError };
  }

  const titleRes = validateAsciiString(raw.title, '"title"', {
    maxLen: MAX_ACCOUNT_TITLE_LEN,
    trim: true,
    allowEmpty: true,
  });
  if (!titleRes.ok) {
    return titleRes;
  }

  const out: { title: string; account?: string; index?: number } = {
    title: titleRes.value,
  };
  if (raw.account !== undefined) {
    const accountRes = validateAsciiString(raw.account, '"account"', {
      maxLen: MAX_SHORT_FIELD_LEN,
      trim: true,
      emptyError: '"account" must not be empty when provided.',
    });
    if (!accountRes.ok) {
      return accountRes;
    }
    out.account = accountRes.value;
  }

  if (raw.index !== undefined) {
    if (typeof raw.index !== 'number' || !Number.isInteger(raw.index) || raw.index < 1) {
      return { ok: false, error: '"index" must be a positive integer (1 or greater).' };
    }
    out.index = raw.index;
  }

  return { ok: true, value: out };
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
      const textRes = validateAsciiString(parsed.text, '"text"', {
        maxLen: MAX_LONG_FIELD_LEN,
        trim: true,
        asciiError: 'Only English (ASCII) text is supported.',
      });
      return textRes.ok ? { ok: true, value: { type: 'text_input', text: textRes.value } } : textRes;
    }
    case 'set_theme': {
      if (parsed.theme !== 'loft' && parsed.theme !== 'lego') {
        return { ok: false, error: '"theme" must be "loft" or "lego".' };
      }
      return { ok: true, value: { type: 'set_theme', theme: parsed.theme } };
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
  options?: { allowedOrigins?: readonly string[]; requestHost?: string },
): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (options?.allowedOrigins && options.allowedOrigins.length > 0) {
      return options.allowedOrigins.includes(parsed.origin);
    }
    if (parsed.protocol === 'https:' && options?.requestHost && parsed.host === options.requestHost) {
      return true;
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

export function isValidBasicAuth(
  authHeader: string | undefined,
  expectedPassword: string,
): boolean {
  if (!expectedPassword) return true;
  if (!authHeader || !authHeader.startsWith('Basic ')) return false;
  const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
  const colonIdx = decoded.indexOf(':');
  if (colonIdx === -1) return false;
  const providedBuf = Buffer.from(decoded.slice(colonIdx + 1), 'utf8');
  const expectedBuf = Buffer.from(expectedPassword, 'utf8');
  return providedBuf.length === expectedBuf.length && timingSafeEqual(providedBuf, expectedBuf);
}
