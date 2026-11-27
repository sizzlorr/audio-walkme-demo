import { timingSafeEqual } from 'node:crypto';
import type { ClientWsMessage } from '../types.js';

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

export const MAX_SHORT_FIELD_LEN = 120;
export const MAX_LONG_FIELD_LEN = 2000;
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

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateAllowedKeys(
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

export function validateAsciiString(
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
