import { normalizePhoneType, normalizeSalutation } from '../crm/normalizer.js';
import {
  CONTACT_FIELD_KEYS,
  PHONE_TYPES,
  SALUTATION_OPTIONS,
  type ContactFieldKey,
  type ContactFieldUpdates,
  type PhoneType,
} from '../types.js';
import {
  MAX_LONG_FIELD_LEN,
  MAX_SHORT_FIELD_LEN,
  isPlainObject,
  validateAllowedKeys,
  validateAsciiString,
  type ValidationResult,
} from './security.js';

const ALLOWED_FIELD_SET = new Set<string>(CONTACT_FIELD_KEYS);
const MAX_ACCOUNT_TITLE_LEN = 100;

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

function validatePositiveIndex(raw: unknown): ValidationResult<number> {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
    return { ok: false, error: '"index" must be a positive integer (1 or greater).' };
  }
  return { ok: true, value: raw };
}

function validatePhoneTypeValue(raw: unknown, label: string): ValidationResult<PhoneType> {
  const typeRes = validateAsciiString(raw, label, {
    maxLen: MAX_SHORT_FIELD_LEN,
    trim: true,
    allowEmpty: true,
  });
  if (!typeRes.ok) {
    return typeRes;
  }
  const normalized = normalizePhoneType(typeRes.value);
  if (!(PHONE_TYPES as readonly string[]).includes(normalized)) {
    return {
      ok: false,
      error: `${label} must be one of: Mobile, Office, Home, Fax, Other.`,
    };
  }
  return { ok: true, value: normalized as PhoneType };
}

function validateOptionalTargetArgs<K extends 'email' | 'phone' | 'name'>(
  raw: unknown,
  stringKey: K,
  allowedKeys: ReadonlySet<string>,
): ValidationResult<Partial<Record<K, string>> & { index?: number }> {
  if (raw === undefined || raw === null) {
    return { ok: true, value: {} };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Arguments must be a JSON object.' };
  }
  const keyError = validateAllowedKeys(raw, allowedKeys);
  if (keyError) {
    return { ok: false, error: keyError };
  }

  const out: Partial<Record<K, string>> & { index?: number } = {};
  if (raw[stringKey] !== undefined) {
    const label = `"${stringKey}"`;
    const strRes = validateAsciiString(raw[stringKey], label, {
      maxLen: MAX_SHORT_FIELD_LEN,
      trim: true,
      emptyError: `${label} must not be empty when provided.`,
    });
    if (!strRes.ok) {
      return strRes;
    }
    (out as Record<string, string | number | undefined>)[stringKey] = strRes.value;
  }

  if (raw.index !== undefined) {
    const idxRes = validatePositiveIndex(raw.index);
    if (!idxRes.ok) {
      return idxRes;
    }
    out.index = idxRes.value;
  }

  return { ok: true, value: out };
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
    if (key === 'phoneType') {
      const typeRes = validatePhoneTypeValue(val, 'Field "phoneType"');
      if (!typeRes.ok) {
        return typeRes;
      }
      out.phoneType = typeRes.value;
      continue;
    }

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
    } else {
      out[key as ContactFieldKey] = strRes.value;
    }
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
  return validateOptionalTargetArgs(raw, 'email', REMOVE_EMAIL_KEYS);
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
    const typeRes = validatePhoneTypeValue(raw.phoneType, '"phoneType"');
    if (!typeRes.ok) {
      return typeRes;
    }
    out.phoneType = typeRes.value;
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

  const typeRes = validatePhoneTypeValue(raw.phoneType, '"phoneType"');
  if (!typeRes.ok) {
    return typeRes;
  }

  const out: { phoneType: PhoneType; phone?: string; index?: number } = {
    phoneType: typeRes.value,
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
    const idxRes = validatePositiveIndex(raw.index);
    if (!idxRes.ok) {
      return idxRes;
    }
    out.index = idxRes.value;
  }

  return { ok: true, value: out };
}

export function validateRemovePhoneArgs(
  raw: unknown,
): ValidationResult<{ phone?: string; index?: number }> {
  return validateOptionalTargetArgs(raw, 'phone', REMOVE_PHONE_KEYS);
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
  return validateOptionalTargetArgs(raw, 'name', REMOVE_ACCOUNT_KEYS);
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
    const idxRes = validatePositiveIndex(raw.index);
    if (!idxRes.ok) {
      return idxRes;
    }
    out.index = idxRes.value;
  }

  return { ok: true, value: out };
}
