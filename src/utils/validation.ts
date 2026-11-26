import { timingSafeEqual } from 'node:crypto';
import {
  CONTACT_FIELD_KEYS,
  type ClientWsMessage,
  type ContactFieldKey,
  type ContactFieldUpdates,
} from '../types.js';

type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

const ALLOWED_FIELD_SET = new Set<string>(CONTACT_FIELD_KEYS);
const MAX_SHORT_FIELD_LEN = 120;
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
    const clean = sanitizeEnglishPunctuation(val);
    if (!isEnglishAscii(clean)) {
      return {
        ok: false,
        error: `Field "${key}" must contain English (ASCII) characters only.`,
      };
    }
    const maxLen = key === 'description' ? MAX_LONG_FIELD_LEN : MAX_SHORT_FIELD_LEN;
    if (clean.length > maxLen) {
      return { ok: false, error: `Field "${key}" exceeds maximum length of ${maxLen}.` };
    }
    out[key as ContactFieldKey] = clean;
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

  const trimmed = sanitizeEnglishPunctuation(raw.note).trim();
  if (!trimmed) {
    return { ok: false, error: '"note" must not be empty.' };
  }
  if (!isEnglishAscii(trimmed)) {
    return { ok: false, error: '"note" must contain English (ASCII) characters only.' };
  }
  if (trimmed.length > MAX_LONG_FIELD_LEN) {
    return { ok: false, error: `"note" exceeds maximum length of ${MAX_LONG_FIELD_LEN}.` };
  }

  return { ok: true, value: { note: trimmed } };
}

export function validateAddEmailArgs(raw: unknown): ValidationResult<{ email: string }> {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }

  for (const key of Object.keys(raw)) {
    if (key !== 'email') {
      return { ok: false, error: `Unsupported argument: ${key}` };
    }
  }

  if (typeof raw.email !== 'string') {
    return { ok: false, error: '"email" must be a string.' };
  }

  const clean = sanitizeEnglishPunctuation(raw.email).trim();
  if (!clean) {
    return { ok: false, error: '"email" must not be empty.' };
  }
  if (!isEnglishAscii(clean)) {
    return { ok: false, error: '"email" must contain English (ASCII) characters only.' };
  }
  if (clean.length > MAX_SHORT_FIELD_LEN) {
    return { ok: false, error: `"email" exceeds maximum length of ${MAX_SHORT_FIELD_LEN}.` };
  }

  return { ok: true, value: { email: clean } };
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

  for (const key of Object.keys(raw)) {
    if (key !== 'email' && key !== 'index') {
      return { ok: false, error: `Unsupported argument: ${key}` };
    }
  }

  const out: { email?: string; index?: number } = {};
  if (raw.email !== undefined) {
    if (typeof raw.email !== 'string') {
      return { ok: false, error: '"email" must be a string.' };
    }
    const clean = sanitizeEnglishPunctuation(raw.email).trim();
    if (!clean) {
      return { ok: false, error: '"email" must not be empty when provided.' };
    }
    if (!isEnglishAscii(clean)) {
      return { ok: false, error: '"email" must contain English (ASCII) characters only.' };
    }
    if (clean.length > MAX_SHORT_FIELD_LEN) {
      return { ok: false, error: `"email" exceeds maximum length of ${MAX_SHORT_FIELD_LEN}.` };
    }
    out.email = clean;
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
      if (typeof parsed.text !== 'string') {
        return { ok: false, error: '"text" must be a string.' };
      }
      const trimmed = sanitizeEnglishPunctuation(parsed.text).trim();
      if (!trimmed) {
        return { ok: false, error: '"text" must not be empty.' };
      }
      if (!isEnglishAscii(trimmed)) {
        return { ok: false, error: 'Only English (ASCII) text is supported.' };
      }
      if (trimmed.length > MAX_LONG_FIELD_LEN) {
        return { ok: false, error: `"text" exceeds maximum length of ${MAX_LONG_FIELD_LEN}.` };
      }
      return { ok: true, value: { type: 'text_input', text: trimmed } };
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
