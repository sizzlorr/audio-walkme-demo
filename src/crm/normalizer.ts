import type { ContactFieldUpdates } from '../types.js';

const SPOKEN_DIGIT_WORDS: Record<string, string> = {
  zero: '0',
  oh: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
};

const VALID_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HYPHEN_SPELLED_RE = /(?<![A-Za-z])[A-Za-z](?:-[A-Za-z]){2,}(?![A-Za-z])/g;
const SPACE_SPELLED_RE = /(?<![A-Za-z])[A-Za-z](?:\s+[A-Za-z]){2,}(?![A-Za-z])/g;

function titleCaseLetters(letters: string): string {
  if (!letters) return '';
  return letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase();
}

/**
 * Normalizes spoken or transcribed email addresses idempotently.
 */
export function normalizeEmail(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (VALID_EMAIL_RE.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  return trimmed
    .toLowerCase()
    .replace(/\s*\bat\s+sign\b\s*/g, '@')
    .replace(/\s*\bat\b\s*/g, '@')
    .replace(/\s*\bdot\b\s*/g, '.')
    .replace(/\s*\bunderscore\b\s*/g, '_')
    .replace(/\s*\b(?:dash|hyphen)\b\s*/g, '-')
    .replace(/\s+/g, '');
}

/**
 * Collapses spelled-out letter sequences (3+ consecutive single-letter tokens)
 * while preserving hyphenated names, apostrophes, and 1-2 letter initials.
 */
export function normalizeName(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, ' ');
  if (!collapsed) return '';

  const withHyphensCollapsed = collapsed.replace(HYPHEN_SPELLED_RE, (match) =>
    titleCaseLetters(match.replace(/-/g, '')),
  );

  return withHyphensCollapsed.replace(SPACE_SPELLED_RE, (match) =>
    titleCaseLetters(match.replace(/\s+/g, '')),
  );
}

/**
 * Normalizes spoken or formatted phone numbers idempotently, preserving leading '+'
 * and optional extensions.
 */
export function normalizePhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  let working = trimmed
    .toLowerCase()
    .replace(/\barea\s+code\b/g, ' ')
    .replace(/\bplus\b\s*/g, '+')
    .replace(
      /\b(zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/g,
      (word) => SPOKEN_DIGIT_WORDS[word] ?? word,
    );

  let ext = '';
  const extMatch = working.match(/\b(?:extension|ext\.?|x)\s*([0-9]+)\b/i);
  if (extMatch?.[1]) {
    ext = extMatch[1];
    working = working.slice(0, extMatch.index).trim();
  }

  const hasPlus = working.startsWith('+');
  const digits = working.replace(/\D/g, '');
  if (!digits) {
    return '';
  }

  let formatted: string;
  if (hasPlus) {
    formatted = `+${digits}`;
  } else if (digits.length === 10) {
    formatted = `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  } else if (digits.length === 7) {
    formatted = `${digits.slice(0, 3)}-${digits.slice(3)}`;
  } else if (digits.length === 11 && digits.startsWith('1')) {
    formatted = `1-${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
  } else {
    formatted = digits;
  }

  return ext ? `${formatted} ext ${ext}` : formatted;
}

const SALUTATION_MAP: Record<string, string> = {
  mr: 'Mr.',
  'mr.': 'Mr.',
  mister: 'Mr.',
  ms: 'Ms.',
  'ms.': 'Ms.',
  miss: 'Ms.',
  mrs: 'Mrs.',
  'mrs.': 'Mrs.',
  missus: 'Mrs.',
  dr: 'Dr.',
  'dr.': 'Dr.',
  doctor: 'Dr.',
};

const PHONE_TYPE_MAP: Record<string, string> = {
  mobile: 'Mobile',
  cell: 'Mobile',
  cellphone: 'Mobile',
  'cell phone': 'Mobile',
  office: 'Office',
  work: 'Office',
  business: 'Office',
  home: 'Home',
  personal: 'Home',
  house: 'Home',
  fax: 'Fax',
  other: 'Other',
};

/**
 * Normalizes spoken or shorthand name prefixes (e.g. "dr" / "doctor" -> "Dr.").
 */
export function normalizeSalutation(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return SALUTATION_MAP[trimmed.toLowerCase()] ?? trimmed;
}

/**
 * Normalizes spoken phone type aliases (e.g. "work" -> "Office", "cell" -> "Mobile").
 */
export function normalizePhoneType(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return PHONE_TYPE_MAP[trimmed.toLowerCase()] ?? trimmed;
}

/**
 * Normalizes provided contact fields while preserving explicit empty strings ("")
 * used to clear fields on the CRM form.
 */
export function normalizeContactFields(fields: ContactFieldUpdates): ContactFieldUpdates {
  const out: ContactFieldUpdates = {};

  if (fields.salutationName !== undefined) {
    out.salutationName = normalizeSalutation(fields.salutationName);
  }
  if (fields.firstName !== undefined) {
    out.firstName = normalizeName(fields.firstName);
  }
  if (fields.lastName !== undefined) {
    out.lastName = normalizeName(fields.lastName);
  }
  if (fields.email !== undefined) {
    out.email = normalizeEmail(fields.email);
  }
  if (fields.phone !== undefined) {
    out.phone = normalizePhone(fields.phone);
  }
  if (fields.phoneType !== undefined) {
    out.phoneType = normalizePhoneType(fields.phoneType);
  }
  if (fields.description !== undefined) {
    out.description = fields.description.trim();
  }

  return out;
}
