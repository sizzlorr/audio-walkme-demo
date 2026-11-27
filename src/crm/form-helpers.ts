import type { Locator, Page } from 'playwright';
import type { AddEmailResult, RemoveEmailResult } from '../types.js';
import type { CursorOverlay } from './cursor-overlay.js';
import { readContactFormState } from './form-reader.js';
import { SELECTORS } from './selectors.js';

export async function fillBackboneInput(locator: Locator, value: string): Promise<void> {
  await locator.fill(value);
  await locator.dispatchEvent('input');
  await locator.dispatchEvent('change');
  await locator.dispatchEvent('blur');
}

export async function dismissModalIfOpen(page: Page): Promise<void> {
  const modal = page.locator(SELECTORS.modalDialog).first();
  if (!(await modal.isVisible().catch(() => false))) {
    return;
  }

  const cancelBtn = page.locator(SELECTORS.modalCancel).first();
  if (await cancelBtn.isVisible().catch(() => false)) {
    await cancelBtn.click().catch(() => undefined);
  } else {
    await page.keyboard.press('Escape').catch(() => undefined);
  }
  await modal.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined);
}

export async function confirmModalIfVisible(
  page: Page,
  overlay: CursorOverlay,
  timeoutMs = 600,
): Promise<boolean> {
  const confirmBtn = page.locator(SELECTORS.modalConfirm).first();
  const visible = await confirmBtn
    .waitFor({ state: 'visible', timeout: timeoutMs })
    .then(() => true)
    .catch(() => false);
  if (!visible) return false;
  await overlay.animateTo(page, SELECTORS.modalConfirm);
  await confirmBtn.click();
  return true;
}

export async function addAdditionalEmailRow(
  page: Page,
  overlay: CursorOverlay,
  email: string,
  signal?: AbortSignal,
): Promise<AddEmailResult> {
  const inputs = page.locator(SELECTORS.emailInputs);
  const count = await inputs.count();
  const existingValues: string[] = [];
  for (let i = 0; i < count; i += 1) {
    existingValues.push((await inputs.nth(i).inputValue()).trim());
  }

  const normalizedTarget = email.trim().toLowerCase();
  if (existingValues.some((val) => val.toLowerCase() === normalizedTarget)) {
    const formState = await readContactFormState(page);
    const emails = [formState.email, ...formState.additionalEmails].filter(Boolean);
    return { status: 'added', email, emails, formState };
  }

  const firstVal = existingValues[0] ?? '';
  if (count === 0 || firstVal === '') {
    const target = inputs.first();
    await target.waitFor({ state: 'visible', timeout: 10000 });
    await overlay.animateTo(page, SELECTORS.emailInputs, { index: 0, signal });
    if (signal?.aborted) {
      throw new DOMException('Add email cancelled', 'AbortError');
    }
    await fillBackboneInput(target, email);
  } else {
    const addBtn = page.locator(SELECTORS.addEmailButton).first();
    await addBtn.waitFor({ state: 'visible', timeout: 10000 });
    await overlay.animateTo(page, SELECTORS.addEmailButton, { signal });
    if (signal?.aborted) {
      throw new DOMException('Add email cancelled', 'AbortError');
    }
    await addBtn.click();

    await page.waitForFunction(
      ({ sel, expected }) => document.querySelectorAll(sel).length >= expected,
      { sel: SELECTORS.emailInputs, expected: count + 1 },
      { timeout: 10000 },
    );

    const newIdx = (await inputs.count()) - 1;
    const target = inputs.nth(newIdx);
    await target.waitFor({ state: 'visible', timeout: 10000 });
    await overlay.animateTo(page, SELECTORS.emailInputs, { index: newIdx, signal });
    if (signal?.aborted) {
      throw new DOMException('Add email cancelled', 'AbortError');
    }
    await fillBackboneInput(target, email);
  }

  const formState = await readContactFormState(page);
  const emails = [formState.email, ...formState.additionalEmails].filter(Boolean);
  return { status: 'added', email, emails, formState };
}

export async function removeEmailRow(
  page: Page,
  overlay: CursorOverlay,
  target: { email?: string; index?: number },
  signal?: AbortSignal,
): Promise<RemoveEmailResult> {
  const inputs = page.locator(SELECTORS.emailInputs);
  const count = await inputs.count();
  const values: string[] = [];
  for (let i = 0; i < count; i += 1) {
    values.push((await inputs.nth(i).inputValue()).trim());
  }
  const nonEmpty = values.filter(Boolean);

  if (nonEmpty.length === 0) {
    return {
      status: 'not_found',
      reason: 'There are no email addresses to remove.',
      emails: [],
      formState: await readContactFormState(page),
    };
  }

  let targetIdx: number;
  if (target.email !== undefined) {
    const needle = target.email.trim().toLowerCase();
    targetIdx = values.findIndex((v) => v.toLowerCase() === needle);
  } else if (target.index !== undefined) {
    targetIdx = target.index - 1;
  } else {
    targetIdx = values.length - 1;
  }

  if (targetIdx < 0 || targetIdx >= values.length || !values[targetIdx]) {
    return {
      status: 'not_found',
      reason: target.email
        ? `Email "${target.email}" was not found on the contact form.`
        : 'Requested email slot was not found.',
      emails: nonEmpty,
      formState: await readContactFormState(page),
    };
  }

  const removedEmail = values[targetIdx] ?? '';
  if (count > 1) {
    const removeBtn = page.locator(SELECTORS.removeEmailButton).nth(targetIdx);
    await removeBtn.waitFor({ state: 'visible', timeout: 10000 });
    await overlay.animateTo(page, SELECTORS.removeEmailButton, {
      index: targetIdx,
      signal,
    });
    if (signal?.aborted) {
      throw new DOMException('Remove email cancelled', 'AbortError');
    }
    await removeBtn.click();
    await page.waitForFunction(
      ({ sel, expected }) => document.querySelectorAll(sel).length <= expected,
      { sel: SELECTORS.emailInputs, expected: count - 1 },
      { timeout: 10000 },
    );
  } else {
    await overlay.animateTo(page, SELECTORS.emailInputs, { index: 0, signal });
    if (signal?.aborted) {
      throw new DOMException('Remove email cancelled', 'AbortError');
    }
    await fillBackboneInput(inputs.first(), '');
  }

  const formState = await readContactFormState(page);
  const emails = [formState.email, ...formState.additionalEmails].filter(Boolean);
  return { status: 'removed', removedEmail, emails, formState };
}
