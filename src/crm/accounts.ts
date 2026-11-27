import type { Page } from 'playwright';
import type {
  BrowseAccountsResult,
  CloseAccountsModalResult,
  RemoveAccountResult,
  SelectAccountsResult,
  SetAccountTitleResult,
} from '../types.js';
import { isEnglishAscii, sanitizeEnglishPunctuation } from '../utils/validation.js';
import type { CursorOverlay } from './cursor-overlay.js';
import { fillBackboneInput } from './form-helpers.js';
import { readContactFormState } from './form-reader.js';
import { SELECTORS } from './selectors.js';

interface ModalAccountRow {
  index: number;
  name: string;
}

const MAX_AVAILABLE_ACCOUNTS = 12;

export async function isAccountsModalOpen(page: Page): Promise<boolean> {
  return page
    .locator(SELECTORS.accountsModalSelectButton)
    .first()
    .isVisible()
    .catch(() => false);
}

async function openAccountsModal(
  page: Page,
  overlay: CursorOverlay,
  signal?: AbortSignal,
): Promise<void> {
  if (!(await isAccountsModalOpen(page))) {
    const trigger = page.locator(SELECTORS.accountsSelectButton).first();
    await trigger.waitFor({ state: 'visible', timeout: 10000 });
    await overlay.animateTo(page, SELECTORS.accountsSelectButton, { signal });
    if (signal?.aborted) {
      throw new DOMException('Accounts lookup cancelled', 'AbortError');
    }
    await trigger.click();

    await page
      .locator(SELECTORS.accountsModalSelectButton)
      .first()
      .waitFor({ state: 'visible', timeout: 10000 });
    await Promise.race([
      page
        .locator(SELECTORS.accountsModalRows)
        .first()
        .waitFor({ state: 'visible', timeout: 5000 })
        .catch(() => undefined),
      page
        .locator('.modal-dialog .list-container')
        .first()
        .waitFor({ state: 'visible', timeout: 5000 })
        .catch(() => undefined),
    ]);
  }
}

async function readVisibleModalAccounts(page: Page): Promise<ModalAccountRow[]> {
  return page.evaluate(
    ({ rowSel, nameSel }) =>
      Array.from(document.querySelectorAll(rowSel))
        .map((row, index) => ({
          index,
          name: (row.querySelector(nameSel)?.textContent ?? '').replace(/\u00A0/g, ' ').trim(),
        }))
        .filter((item) => item.name !== ''),
    { rowSel: SELECTORS.accountsModalRows, nameSel: SELECTORS.accountsModalRowName },
  );
}

function filterReadableAccountNames(rows: ModalAccountRow[]): string[] {
  const names: string[] = [];
  for (const row of rows) {
    const clean = sanitizeEnglishPunctuation(row.name).trim();
    if (clean && isEnglishAscii(clean)) {
      names.push(clean);
    }
    if (names.length >= MAX_AVAILABLE_ACCOUNTS) break;
  }
  return names;
}

function findBestMatch(rows: ModalAccountRow[], query: string): ModalAccountRow | undefined {
  const needle = query.trim().toLowerCase();
  if (!needle) return undefined;
  return (
    rows.find((r) => r.name.trim().toLowerCase() === needle) ??
    rows.find((r) => r.name.toLowerCase().includes(needle))
  );
}

async function searchAccountsModal(
  page: Page,
  overlay: CursorOverlay,
  query: string,
  signal?: AbortSignal,
): Promise<void> {
  const searchInput = page.locator(SELECTORS.accountsModalSearchInput).first();
  await searchInput.waitFor({ state: 'visible', timeout: 10000 });
  await overlay.animateTo(page, SELECTORS.accountsModalSearchInput, { signal });
  if (signal?.aborted) {
    throw new DOMException('Account search cancelled', 'AbortError');
  }
  await fillBackboneInput(searchInput, query);

  const searchBtn = page.locator(SELECTORS.accountsModalSearchButton).first();
  await searchBtn.waitFor({ state: 'visible', timeout: 5000 });
  await overlay.animateTo(page, SELECTORS.accountsModalSearchButton, { signal });
  if (signal?.aborted) {
    throw new DOMException('Account search cancelled', 'AbortError');
  }

  const respPromise = page
    .waitForResponse(
      (res) => res.url().includes('Account') && res.request().method() === 'GET',
      { timeout: 5000 },
    )
    .catch(() => null);
  await searchBtn.click();
  await respPromise;
  await page.waitForTimeout(200);
}

async function resetModalSearchIfActive(page: Page): Promise<void> {
  const resetBtn = page.locator(SELECTORS.accountsModalResetButton).first();
  if (await resetBtn.isVisible().catch(() => false)) {
    const respPromise = page
      .waitForResponse(
        (res) => res.url().includes('Account') && res.request().method() === 'GET',
        { timeout: 5000 },
      )
      .catch(() => null);
    await resetBtn.click();
    await respPromise;
    await page.waitForTimeout(200);
  }
}

async function clickModalSelectAndWaitClose(
  page: Page,
  overlay: CursorOverlay,
  signal?: AbortSignal,
): Promise<void> {
  const selectBtn = page.locator(SELECTORS.accountsModalSelectButton).first();
  await page.waitForFunction(
    (sel) => {
      const btn = document.querySelector(sel) as HTMLButtonElement | null;
      return Boolean(btn && !btn.disabled && !btn.classList.contains('disabled'));
    },
    SELECTORS.accountsModalSelectButton,
    { timeout: 5000 },
  );
  await overlay.animateTo(page, SELECTORS.accountsModalSelectButton, { signal });
  if (signal?.aborted) {
    throw new DOMException('Select accounts cancelled', 'AbortError');
  }
  await selectBtn.click();
  await page
    .locator(SELECTORS.accountsModalSelectButton)
    .first()
    .waitFor({ state: 'hidden', timeout: 5000 });
}

async function checkModalRowCheckbox(
  page: Page,
  overlay: CursorOverlay,
  rowIndex: number,
  signal?: AbortSignal,
): Promise<void> {
  const checkboxSelector = `${SELECTORS.accountsModalRows} ${SELECTORS.accountsModalRowCheckbox}`;
  const checkbox = page
    .locator(SELECTORS.accountsModalRows)
    .nth(rowIndex)
    .locator(SELECTORS.accountsModalRowCheckbox)
    .first();
  await checkbox.waitFor({ state: 'visible', timeout: 5000 });
  await overlay.animateTo(page, checkboxSelector, { index: rowIndex, signal });
  if (signal?.aborted) {
    throw new DOMException('Select accounts cancelled', 'AbortError');
  }
  if (!(await checkbox.isChecked().catch(() => false))) {
    await checkbox.click();
  }
}

export async function browseAccountsModal(
  page: Page,
  overlay: CursorOverlay,
  query?: string,
  signal?: AbortSignal,
): Promise<BrowseAccountsResult> {
  await openAccountsModal(page, overlay, signal);
  if (query) {
    await searchAccountsModal(page, overlay, query, signal);
  } else {
    await resetModalSearchIfActive(page);
  }

  const availableAccounts = filterReadableAccountNames(await readVisibleModalAccounts(page));
  const formState = await readContactFormState(page);
  return {
    status: 'open',
    ...(query ? { query } : {}),
    availableAccounts,
    accounts: formState.accounts,
    formState,
  };
}

export async function closeAccountsModal(
  page: Page,
  overlay: CursorOverlay,
  signal?: AbortSignal,
): Promise<CloseAccountsModalResult> {
  const modal = page.locator(SELECTORS.modalDialog).first();
  if (!(await modal.isVisible().catch(() => false))) {
    const formState = await readContactFormState(page);
    return {
      status: 'already_closed',
      accounts: formState.accounts,
      formState,
    };
  }

  const cancelBtn = page.locator(SELECTORS.accountsModalCancelButton).first();
  const closeBtn = page.locator(SELECTORS.accountsModalCloseButton).first();

  if (await cancelBtn.isVisible().catch(() => false)) {
    await overlay.animateTo(page, SELECTORS.accountsModalCancelButton, { signal });
    if (signal?.aborted) {
      throw new DOMException('Close accounts modal cancelled', 'AbortError');
    }
    await cancelBtn.click();
  } else if (await closeBtn.isVisible().catch(() => false)) {
    await overlay.animateTo(page, SELECTORS.accountsModalCloseButton, { signal });
    if (signal?.aborted) {
      throw new DOMException('Close accounts modal cancelled', 'AbortError');
    }
    await closeBtn.click();
  } else {
    await page.keyboard.press('Escape');
  }

  await modal.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined);

  if (await modal.isVisible().catch(() => false)) {
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click().catch(() => undefined);
    }
    await page.keyboard.press('Escape').catch(() => undefined);
    await modal.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => undefined);
  }

  if (await modal.isVisible().catch(() => false)) {
    throw new Error('Failed to close the Accounts popup modal.');
  }

  const formState = await readContactFormState(page);
  return {
    status: 'closed',
    accounts: formState.accounts,
    formState,
  };
}

export async function selectAccountsViaModal(
  page: Page,
  overlay: CursorOverlay,
  names: string[],
  signal?: AbortSignal,
): Promise<SelectAccountsResult> {
  const initialState = await readContactFormState(page);
  const alreadyPresent: string[] = [];
  const pendingNames: string[] = [];

  for (const name of names) {
    const existing = initialState.accounts.find(
      (a) => a.toLowerCase() === name.trim().toLowerCase(),
    );
    if (existing) {
      alreadyPresent.push(existing);
    } else {
      pendingNames.push(name);
    }
  }

  const newlySelected: string[] = [];
  const notFound: string[] = [];
  let availableAccounts: string[] = [];

  if (pendingNames.length > 0) {
    await openAccountsModal(page, overlay, signal);
    const visibleRows = await readVisibleModalAccounts(page);
    const matchedInPass1: Array<{ row: ModalAccountRow; requested: string }> = [];
    const remaining: string[] = [];
    const pickedIndices = new Set<number>();

    for (const reqName of pendingNames) {
      const match = findBestMatch(visibleRows, reqName);
      if (match && !pickedIndices.has(match.index)) {
        pickedIndices.add(match.index);
        matchedInPass1.push({ row: match, requested: reqName });
      } else if (!match) {
        remaining.push(reqName);
      }
    }

    if (matchedInPass1.length > 0) {
      for (const item of matchedInPass1) {
        await checkModalRowCheckbox(page, overlay, item.row.index, signal);
        newlySelected.push(item.row.name);
      }
      await clickModalSelectAndWaitClose(page, overlay, signal);
    }

    for (const reqName of remaining) {
      if (signal?.aborted) {
        throw new DOMException('Select accounts cancelled', 'AbortError');
      }
      await openAccountsModal(page, overlay, signal);
      await searchAccountsModal(page, overlay, reqName, signal);
      const rows = await readVisibleModalAccounts(page);
      const match = findBestMatch(rows, reqName);
      if (match) {
        await checkModalRowCheckbox(page, overlay, match.index, signal);
        await clickModalSelectAndWaitClose(page, overlay, signal);
        newlySelected.push(match.name);
      } else {
        notFound.push(reqName);
      }
    }

    if (notFound.length > 0) {
      await openAccountsModal(page, overlay, signal);
      await resetModalSearchIfActive(page);
      availableAccounts = filterReadableAccountNames(await readVisibleModalAccounts(page));
    }
  } else if (await isAccountsModalOpen(page)) {
    await closeAccountsModal(page, overlay, signal);
  }

  const formState = await readContactFormState(page);
  const selected = [...new Set([...alreadyPresent, ...newlySelected])];

  if (selected.length === 0 && notFound.length > 0) {
    return {
      status: 'not_found',
      notFound,
      availableAccounts,
      accounts: formState.accounts,
      formState,
    };
  }

  return {
    status: 'selected',
    selected,
    notFound,
    ...(availableAccounts.length > 0 ? { availableAccounts } : {}),
    accounts: formState.accounts,
    formState,
  };
}

export async function removeLinkedAccount(
  page: Page,
  overlay: CursorOverlay,
  target: { name?: string; index?: number },
  signal?: AbortSignal,
): Promise<RemoveAccountResult> {
  const currentState = await readContactFormState(page);
  const accounts = currentState.accounts;
  if (accounts.length === 0) {
    return {
      status: 'not_found',
      reason: 'There are no linked accounts to remove.',
      accounts: [],
      formState: currentState,
    };
  }

  let targetIdx = accounts.length - 1;
  if (target.name !== undefined) {
    const needle = target.name.trim().toLowerCase();
    targetIdx = accounts.findIndex((a) => a.toLowerCase() === needle);
    if (targetIdx === -1) {
      targetIdx = accounts.findIndex((a) => a.toLowerCase().includes(needle));
    }
  } else if (target.index !== undefined) {
    targetIdx = target.index - 1;
  }

  if (targetIdx < 0 || targetIdx >= accounts.length) {
    return {
      status: 'not_found',
      reason: target.name
        ? `Account "${target.name}" is not currently linked to this contact.`
        : 'Requested account slot was not found.',
      accounts,
      formState: currentState,
    };
  }

  const removedAccount = accounts[targetIdx] ?? '';
  const unlinkBtn = page.locator(SELECTORS.accountsUnlinkButton).nth(targetIdx);
  await unlinkBtn.waitFor({ state: 'visible', timeout: 10000 });
  await overlay.animateTo(page, SELECTORS.accountsUnlinkButton, {
    index: targetIdx,
    signal,
  });
  if (signal?.aborted) {
    throw new DOMException('Remove account cancelled', 'AbortError');
  }
  await unlinkBtn.click();

  await page.waitForFunction(
    ({ sel, expected }) => document.querySelectorAll(sel).length <= expected,
    { sel: SELECTORS.accountsLinkedItems, expected: accounts.length - 1 },
    { timeout: 10000 },
  );

  const formState = await readContactFormState(page);
  return {
    status: 'removed',
    removedAccount,
    accounts: formState.accounts,
    formState,
  };
}

export async function setLinkedAccountTitle(
  page: Page,
  overlay: CursorOverlay,
  target: { title: string; account?: string; index?: number },
  signal?: AbortSignal,
): Promise<SetAccountTitleResult> {
  const currentState = await readContactFormState(page);
  const accounts = currentState.accounts;
  if (accounts.length === 0) {
    return {
      status: 'not_found',
      reason: 'There are no linked accounts on this contact. Link an account first.',
      accounts: [],
      accountTitles: {},
      formState: currentState,
    };
  }

  let targetIdx = accounts.length - 1;
  if (target.account !== undefined) {
    const needle = target.account.trim().toLowerCase();
    targetIdx = accounts.findIndex((a) => a.toLowerCase() === needle);
    if (targetIdx === -1) {
      targetIdx = accounts.findIndex((a) => a.toLowerCase().includes(needle));
    }
  } else if (target.index !== undefined) {
    targetIdx = target.index - 1;
  }

  if (targetIdx < 0 || targetIdx >= accounts.length) {
    return {
      status: 'not_found',
      reason: target.account
        ? `Account "${target.account}" is not currently linked to this contact.`
        : 'Requested linked account slot was not found.',
      accounts,
      accountTitles: currentState.accountTitles,
      formState: currentState,
    };
  }

  const titleInput = page.locator(SELECTORS.accountsTitleInputs).nth(targetIdx);
  await titleInput.waitFor({ state: 'visible', timeout: 10000 });
  await overlay.animateTo(page, SELECTORS.accountsTitleInputs, {
    index: targetIdx,
    signal,
  });
  if (signal?.aborted) {
    throw new DOMException('Set account title cancelled', 'AbortError');
  }
  await fillBackboneInput(titleInput, target.title);

  const formState = await readContactFormState(page);
  return {
    status: target.title === '' ? 'removed' : 'updated',
    account: accounts[targetIdx] ?? '',
    title: target.title,
    accounts: formState.accounts,
    accountTitles: formState.accountTitles,
    formState,
  };
}
