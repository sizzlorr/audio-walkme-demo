import type { Page } from 'playwright';
import {
  PHONE_TYPES,
  type AddPhoneResult,
  type FormState,
  type PhoneEntry,
  type PhoneType,
  type RemovePhoneResult,
  type SetPhoneTypeResult,
} from '../types.js';
import type { CursorOverlay } from './cursor-overlay.js';
import { fillBackboneInput } from './form-helpers.js';
import { readContactFormState } from './form-reader.js';
import { normalizePhone } from './normalizer.js';
import { SELECTORS } from './selectors.js';

function buildPhoneEntries(formState: FormState): PhoneEntry[] {
  const entries: PhoneEntry[] = [];
  if (formState.phone.trim()) {
    entries.push({
      number: formState.phone,
      type: formState.phoneType || 'Mobile',
    });
  }
  for (const extra of formState.additionalPhones) {
    if (extra.number.trim()) {
      entries.push(extra);
    }
  }
  return entries;
}

/**
 * Selects a phone type ("Mobile" | "Office" | "Home" | "Fax" | "Other") on the given row.
 */
export async function selectPhoneTypeAtRow(
  page: Page,
  overlay: CursorOverlay,
  rowIdx: number,
  phoneType: PhoneType,
  signal?: AbortSignal,
): Promise<void> {
  if (!(PHONE_TYPES as readonly string[]).includes(phoneType)) {
    throw new Error(`Unsupported phone type: ${phoneType}`);
  }

  const typeSelect = page.locator(SELECTORS.phoneTypeSelects).nth(rowIdx);
  await typeSelect.waitFor({ state: 'attached', timeout: 10000 });
  const currentVal = await typeSelect.inputValue().catch(() => '');
  if (currentVal === phoneType) {
    return;
  }

  const trigger = page.locator(SELECTORS.phoneTypeTriggers).nth(rowIdx);
  await trigger.waitFor({ state: 'visible', timeout: 10000 });
  await overlay.animateTo(page, SELECTORS.phoneTypeTriggers, { index: rowIdx, signal });
  if (signal?.aborted) {
    throw new DOMException('Phone type update cancelled', 'AbortError');
  }
  await trigger.click();

  const option = page
    .locator(SELECTORS.phoneBlocks)
    .nth(rowIdx)
    .locator(`.selectize-dropdown .option[data-value="${phoneType}"]`)
    .first();
  await option.waitFor({ state: 'visible', timeout: 5000 });

  const visibleOptionSelector = `div[data-name="phoneNumber"] .selectize-dropdown[style*="block"] .option[data-value="${phoneType}"]`;
  await overlay.animateTo(page, visibleOptionSelector, { index: 0, signal });
  if (signal?.aborted) {
    throw new DOMException('Phone type update cancelled', 'AbortError');
  }
  await option.click();

  await page
    .waitForFunction(
      ({ sel, idx, expected }) => {
        const el = document.querySelectorAll(sel)[idx] as HTMLSelectElement | undefined;
        return el?.value === expected;
      },
      { sel: SELECTORS.phoneTypeSelects, idx: rowIdx, expected: phoneType },
      { timeout: 3000 },
    )
    .catch(() => undefined);
}

/**
 * Adds a phone number row (filling an empty primary/existing row or clicking '+' first),
 * optionally setting its type ("Mobile" | "Office" | "Home" | "Fax" | "Other").
 */
export async function addAdditionalPhoneRow(
  page: Page,
  overlay: CursorOverlay,
  phone: string,
  phoneType?: PhoneType,
  signal?: AbortSignal,
): Promise<AddPhoneResult> {
  const inputs = page.locator(SELECTORS.phoneInputs);
  const count = await inputs.count();
  const existingValues: string[] = [];
  for (let i = 0; i < count; i += 1) {
    existingValues.push((await inputs.nth(i).inputValue()).trim());
  }

  const normalizedTarget = normalizePhone(phone);
  const existingIdx = existingValues.findIndex(
    (val) => val !== '' && normalizePhone(val) === normalizedTarget,
  );
  if (existingIdx !== -1) {
    if (phoneType) {
      await selectPhoneTypeAtRow(page, overlay, existingIdx, phoneType, signal);
    }
    const formState = await readContactFormState(page);
    const resolvedType = (await page
      .locator(SELECTORS.phoneTypeSelects)
      .nth(existingIdx)
      .inputValue()
      .catch(() => 'Mobile')) as PhoneType;
    return {
      status: 'added',
      phone,
      phoneType: phoneType ?? (resolvedType || 'Mobile'),
      phones: buildPhoneEntries(formState),
      formState,
    };
  }

  const emptyIdx = existingValues.findIndex((val) => val === '');
  let targetIdx = 0;

  if (count === 0 || emptyIdx !== -1) {
    targetIdx = emptyIdx !== -1 ? emptyIdx : 0;
    if (phoneType) {
      await selectPhoneTypeAtRow(page, overlay, targetIdx, phoneType, signal);
    }
    const target = inputs.nth(targetIdx);
    await target.waitFor({ state: 'visible', timeout: 10000 });
    await overlay.animateTo(page, SELECTORS.phoneInputs, { index: targetIdx, signal });
    if (signal?.aborted) {
      throw new DOMException('Add phone cancelled', 'AbortError');
    }
    await fillBackboneInput(target, phone);
  } else {
    const addBtn = page.locator(SELECTORS.addPhoneButton).first();
    await addBtn.waitFor({ state: 'visible', timeout: 10000 });
    await overlay.animateTo(page, SELECTORS.addPhoneButton, { signal });
    if (signal?.aborted) {
      throw new DOMException('Add phone cancelled', 'AbortError');
    }
    await addBtn.click();

    await page.waitForFunction(
      ({ sel, expected }) => document.querySelectorAll(sel).length >= expected,
      { sel: SELECTORS.phoneInputs, expected: count + 1 },
      { timeout: 10000 },
    );

    targetIdx = (await inputs.count()) - 1;
    if (phoneType) {
      await selectPhoneTypeAtRow(page, overlay, targetIdx, phoneType, signal);
    }
    const target = inputs.nth(targetIdx);
    await target.waitFor({ state: 'visible', timeout: 10000 });
    await overlay.animateTo(page, SELECTORS.phoneInputs, { index: targetIdx, signal });
    if (signal?.aborted) {
      throw new DOMException('Add phone cancelled', 'AbortError');
    }
    await fillBackboneInput(target, phone);
  }

  const formState = await readContactFormState(page);
  const actualType = (await page
    .locator(SELECTORS.phoneTypeSelects)
    .nth(targetIdx)
    .inputValue()
    .catch(() => 'Mobile')) as PhoneType;

  return {
    status: 'added',
    phone,
    phoneType: phoneType ?? (actualType || 'Mobile'),
    phones: buildPhoneEntries(formState),
    formState,
  };
}

/**
 * Updates the type dropdown of an existing phone row (defaults to row 0 / primary).
 */
export async function setPhoneTypeRow(
  page: Page,
  overlay: CursorOverlay,
  target: { phoneType: PhoneType; phone?: string; index?: number },
  signal?: AbortSignal,
): Promise<SetPhoneTypeResult> {
  const inputs = page.locator(SELECTORS.phoneInputs);
  const count = await inputs.count();
  const values: string[] = [];
  for (let i = 0; i < count; i += 1) {
    values.push((await inputs.nth(i).inputValue()).trim());
  }

  let targetIdx = 0;
  if (target.phone !== undefined) {
    const needle = normalizePhone(target.phone);
    targetIdx = values.findIndex((val) => val !== '' && normalizePhone(val) === needle);
  } else if (target.index !== undefined) {
    targetIdx = target.index - 1;
  }

  if (targetIdx < 0 || targetIdx >= count) {
    const formState = await readContactFormState(page);
    return {
      status: 'not_found',
      reason: target.phone
        ? `Phone number "${target.phone}" was not found on the contact form.`
        : 'Requested phone slot was not found.',
      phones: buildPhoneEntries(formState),
      formState,
    };
  }

  await selectPhoneTypeAtRow(page, overlay, targetIdx, target.phoneType, signal);
  const formState = await readContactFormState(page);
  return {
    status: 'updated',
    phoneType: target.phoneType,
    index: targetIdx + 1,
    phones: buildPhoneEntries(formState),
    formState,
  };
}

/**
 * Removes a phone row by clicking its '×' button (or clears row 0 if only one row exists).
 */
export async function removePhoneRow(
  page: Page,
  overlay: CursorOverlay,
  target: { phone?: string; index?: number },
  signal?: AbortSignal,
): Promise<RemovePhoneResult> {
  const inputs = page.locator(SELECTORS.phoneInputs);
  const count = await inputs.count();
  const values: string[] = [];
  for (let i = 0; i < count; i += 1) {
    values.push((await inputs.nth(i).inputValue()).trim());
  }
  const nonEmpty = values.filter(Boolean);

  if (nonEmpty.length === 0) {
    const formState = await readContactFormState(page);
    return {
      status: 'not_found',
      reason: 'There are no phone numbers to remove.',
      phones: buildPhoneEntries(formState),
      formState,
    };
  }

  let targetIdx: number;
  if (target.phone !== undefined) {
    const needle = normalizePhone(target.phone);
    targetIdx = values.findIndex((v) => v !== '' && normalizePhone(v) === needle);
  } else if (target.index !== undefined) {
    targetIdx = target.index - 1;
  } else {
    targetIdx = values.length - 1;
  }

  if (targetIdx < 0 || targetIdx >= values.length || !values[targetIdx]) {
    const formState = await readContactFormState(page);
    return {
      status: 'not_found',
      reason: target.phone
        ? `Phone number "${target.phone}" was not found on the contact form.`
        : 'Requested phone slot was not found.',
      phones: buildPhoneEntries(formState),
      formState,
    };
  }

  const removedPhone = values[targetIdx] ?? '';
  if (count > 1) {
    const removeBtn = page.locator(SELECTORS.removePhoneButton).nth(targetIdx);
    await removeBtn.waitFor({ state: 'visible', timeout: 10000 });
    await overlay.animateTo(page, SELECTORS.removePhoneButton, {
      index: targetIdx,
      signal,
    });
    if (signal?.aborted) {
      throw new DOMException('Remove phone cancelled', 'AbortError');
    }
    await removeBtn.click();
    await page.waitForFunction(
      ({ sel, expected }) => document.querySelectorAll(sel).length <= expected,
      { sel: SELECTORS.phoneInputs, expected: count - 1 },
      { timeout: 10000 },
    );
  } else {
    await overlay.animateTo(page, SELECTORS.phoneInputs, { index: 0, signal });
    if (signal?.aborted) {
      throw new DOMException('Remove phone cancelled', 'AbortError');
    }
    await fillBackboneInput(inputs.first(), '');
  }

  const formState = await readContactFormState(page);
  return {
    status: 'removed',
    removedPhone,
    phones: buildPhoneEntries(formState),
    formState,
  };
}
