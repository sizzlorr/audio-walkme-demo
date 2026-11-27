import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from 'playwright';
import {
  CONTACT_FIELD_KEYS,
  createEmptyFormState,
  type AddEmailResult,
  type AddPhoneResult,
  type AddStreamNoteResult,
  type BrowseAccountsResult,
  type CancelContactResult,
  type CloseAccountsModalResult,
  type ContactFieldKey,
  type ContactFieldUpdates,
  type CrmController,
  type CurrentView,
  type FormState,
  type PhoneType,
  type RemoveAccountResult,
  type RemoveEmailResult,
  type RemovePhoneResult,
  type SaveContactResult,
  type ScreencastFrame,
  type SelectAccountsResult,
  type SetAccountTitleResult,
  type SetPhoneTypeResult,
  type UiTheme,
} from '../types.js';
import { isAllowedEspoUrl } from '../utils/validation.js';
import {
  browseAccountsModal,
  closeAccountsModal,
  isAccountsModalOpen,
  removeLinkedAccount,
  selectAccountsViaModal,
  setLinkedAccountTitle,
} from './accounts.js';
import { CursorOverlay } from './cursor-overlay.js';
import {
  addAdditionalEmailRow,
  confirmModalIfVisible,
  dismissModalIfOpen,
  fillBackboneInput,
  removeEmailRow,
} from './form-helpers.js';
import { detectContactView, isContactFormVisible, readContactFormState } from './form-reader.js';
import {
  addAdditionalPhoneRow,
  removePhoneRow,
  selectPhoneTypeAtRow,
  setPhoneTypeRow,
} from './phones.js';
import {
  CONTACTS_LIST_URL_RE,
  EDIT_CONTACT_URL_RE,
  ESPO_BASE_URL,
  ESPO_CONTACTS_LIST_URL,
  SAVED_CONTACT_URL_RE,
  SELECTORS,
} from './selectors.js';

let sharedBrowserPromise: Promise<Browser> | null = null;
let sharedBrowserHeadless: boolean | null = null;

async function getSharedBrowser(headless: boolean): Promise<Browser> {
  if (sharedBrowserPromise && sharedBrowserHeadless === headless) {
    const existing = await sharedBrowserPromise.catch(() => null);
    if (existing?.isConnected()) {
      return existing;
    }
  }
  sharedBrowserHeadless = headless;
  const args =
    process.env.CHROMIUM_NO_SANDBOX === 'true'
      ? ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
      : [];
  sharedBrowserPromise = chromium.launch({ headless, args });
  return sharedBrowserPromise;
}

export async function closeSharedBrowser(): Promise<void> {
  const promise = sharedBrowserPromise;
  sharedBrowserPromise = null;
  sharedBrowserHeadless = null;
  if (!promise) return;
  const browser = await promise.catch(() => null);
  if (browser?.isConnected()) {
    await browser.close().catch(() => undefined);
  }
}

interface PlaywrightCrmOptions {
  headless?: boolean;
  browser?: Browser;
}

export class PlaywrightCrmController implements CrmController {
  private readonly headless: boolean;
  private readonly injectedBrowser?: Browser;
  private readonly overlay = new CursorOverlay();
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private cdp: CDPSession | null = null;
  private disposed = false;

  constructor(options: PlaywrightCrmOptions = {}) {
    this.headless = options.headless ?? process.env.HEADLESS !== 'false';
    this.injectedBrowser = options.browser;
  }

  getCurrentUrl(): string {
    return this.page?.url() ?? '';
  }

  setTheme(theme: UiTheme): void {
    this.overlay.setTheme(theme, this.disposed ? null : this.page);
  }

  private async ensurePage(): Promise<Page> {
    if (this.disposed) {
      throw new Error('PlaywrightCrmController has been disposed.');
    }
    if (this.page && !this.page.isClosed()) {
      return this.page;
    }

    const browser = this.injectedBrowser ?? (await getSharedBrowser(this.headless));
    this.context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    this.page = await this.context.newPage();
    this.page.on('dialog', (dialog) => {
      void dialog.accept().catch(() => undefined);
    });
    return this.page;
  }

  private async safeGoto(page: Page, targetUrl: string): Promise<void> {
    if (!isAllowedEspoUrl(targetUrl)) {
      throw new Error(`Blocked navigation outside allowed origin: ${targetUrl}`);
    }
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  }

  private async ensureLoggedIn(page: Page): Promise<void> {
    if (!isAllowedEspoUrl(page.url())) {
      await this.safeGoto(page, ESPO_BASE_URL);
    }

    await Promise.race([
      page.locator(SELECTORS.authShell).first().waitFor({ state: 'visible', timeout: 20000 }),
      page.locator(SELECTORS.loginButton).first().waitFor({ state: 'visible', timeout: 20000 }),
    ]);

    if (!(await page.locator(SELECTORS.authShell).first().isVisible().catch(() => false))) {
      await page.locator(SELECTORS.loginButton).first().click();
      await page.locator(SELECTORS.authShell).first().waitFor({ state: 'visible', timeout: 20000 });
    }
  }

  async startScreencast(onFrame: (frame: ScreencastFrame) => void): Promise<void> {
    const page = await this.ensurePage();
    if (this.cdp) return;

    const cdp = await page.context().newCDPSession(page);
    this.cdp = cdp;

    cdp.on('Page.screencastFrame', (event) => {
      void cdp
        .send('Page.screencastFrameAck', { sessionId: event.sessionId })
        .catch(() => undefined);
      if (this.disposed) return;
      onFrame({
        jpeg: Buffer.from(event.data, 'base64'),
        url: page.url(),
      });
    });

    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 75,
      maxWidth: 1280,
      everyNthFrame: 1,
    });

    await this.ensureLoggedIn(page);
  }

  async ensureContactsListView(): Promise<{ currentView: CurrentView; formState: FormState }> {
    const page = await this.ensurePage();
    await this.ensureLoggedIn(page);
    await dismissModalIfOpen(page);

    const createBtn = page.locator(SELECTORS.createContactButton).first();
    if (
      !CONTACTS_LIST_URL_RE.test(page.url()) ||
      !(await createBtn.isVisible().catch(() => false))
    ) {
      const navLink = page.locator(SELECTORS.contactsNavLink).first();
      if (await navLink.isVisible().catch(() => false)) {
        await this.overlay.animateTo(page, SELECTORS.contactsNavLink);
        await navLink.click();
        await confirmModalIfVisible(page, this.overlay);
      } else {
        await this.safeGoto(page, ESPO_CONTACTS_LIST_URL);
      }

      await Promise.race([
        createBtn.waitFor({ state: 'visible', timeout: 20000 }),
        page
          .locator(SELECTORS.contactsListContainer)
          .first()
          .waitFor({ state: 'visible', timeout: 20000 }),
      ]);
    }

    return {
      currentView: 'Contact/list',
      formState: createEmptyFormState(),
    };
  }

  async ensureCreateContactView(): Promise<{ currentView: CurrentView; formState: FormState }> {
    const page = await this.ensurePage();
    await this.ensureLoggedIn(page);
    await dismissModalIfOpen(page);

    if (!page.url().includes('#Contact/create') || !(await isContactFormVisible(page))) {
      const createBtn = page.locator(SELECTORS.createContactButton).first();
      if (
        !CONTACTS_LIST_URL_RE.test(page.url()) ||
        !(await createBtn.isVisible().catch(() => false))
      ) {
        await this.ensureContactsListView();
      }

      await createBtn.waitFor({ state: 'visible', timeout: 20000 });
      await this.overlay.animateTo(page, SELECTORS.createContactButton);
      await createBtn.click();
      await page
        .locator(SELECTORS.fields.firstName)
        .first()
        .waitFor({ state: 'visible', timeout: 20000 });
    }

    return {
      currentView: 'Contact/create',
      formState: await readContactFormState(page),
    };
  }

  async prepareForFieldEdit(): Promise<CurrentView> {
    const page = await this.ensurePage();
    await this.ensureLoggedIn(page);
    await dismissModalIfOpen(page);

    const url = page.url();
    if (url.includes('#Contact/create') && (await isContactFormVisible(page))) {
      return 'Contact/create';
    }
    if (EDIT_CONTACT_URL_RE.test(url) && (await isContactFormVisible(page))) {
      return 'Contact/edit';
    }
    if (SAVED_CONTACT_URL_RE.test(url)) {
      const editBtn = page.locator(SELECTORS.editButton).first();
      if (await editBtn.isVisible().catch(() => false)) {
        await this.overlay.animateTo(page, SELECTORS.editButton);
        await editBtn.click();
        await page
          .locator(SELECTORS.fields.firstName)
          .first()
          .waitFor({ state: 'visible', timeout: 15000 });
        return 'Contact/edit';
      }
    }

    await this.ensureCreateContactView();
    return 'Contact/create';
  }

  async updateFields(
    updates: ContactFieldUpdates,
    signal?: AbortSignal,
  ): Promise<{
    updatedKeys: ContactFieldKey[];
    formState: FormState;
    currentView: CurrentView;
  }> {
    const currentView = await this.prepareForFieldEdit();
    const page = await this.ensurePage();

    const keysToUpdate = CONTACT_FIELD_KEYS.filter((key) => updates[key] !== undefined);
    for (const key of keysToUpdate) {
      if (signal?.aborted) {
        throw new DOMException('Field update cancelled', 'AbortError');
      }
      const value = updates[key] ?? '';
      if (key === 'salutationName') {
        const trigger = page.locator(SELECTORS.salutationTrigger).first();
        await trigger.waitFor({ state: 'visible', timeout: 10000 });
        await this.overlay.animateTo(page, SELECTORS.salutationTrigger, { signal });
        if (signal?.aborted) {
          throw new DOMException('Field update cancelled', 'AbortError');
        }
        await trigger.click();

        const optionSelector = `${SELECTORS.salutationOption}[data-value="${value}"]`;
        const option = page.locator(optionSelector).first();
        await option.waitFor({ state: 'visible', timeout: 5000 });
        await this.overlay.animateTo(page, optionSelector, { signal });
        if (signal?.aborted) {
          throw new DOMException('Field update cancelled', 'AbortError');
        }
        await option.click();
        continue;
      }

      if (key === 'phoneType') {
        await selectPhoneTypeAtRow(page, this.overlay, 0, value as PhoneType, signal);
        continue;
      }

      const locator = page.locator(SELECTORS.fields[key]).first();
      await locator.waitFor({ state: 'visible', timeout: 10000 });
      await this.overlay.animateTo(page, SELECTORS.fields[key], { signal });
      if (signal?.aborted) {
        throw new DOMException('Field update cancelled', 'AbortError');
      }
      await fillBackboneInput(locator, value);
    }

    return {
      updatedKeys: keysToUpdate,
      formState: await readContactFormState(page),
      currentView,
    };
  }

  async addAdditionalEmail(email: string, signal?: AbortSignal): Promise<AddEmailResult> {
    await this.prepareForFieldEdit();
    return addAdditionalEmailRow(await this.ensurePage(), this.overlay, email, signal);
  }

  async removeEmail(
    target: { email?: string; index?: number },
    signal?: AbortSignal,
  ): Promise<RemoveEmailResult> {
    await this.prepareForFieldEdit();
    return removeEmailRow(await this.ensurePage(), this.overlay, target, signal);
  }

  async addAdditionalPhone(
    phone: string,
    phoneType?: PhoneType,
    signal?: AbortSignal,
  ): Promise<AddPhoneResult> {
    await this.prepareForFieldEdit();
    return addAdditionalPhoneRow(
      await this.ensurePage(),
      this.overlay,
      phone,
      phoneType,
      signal,
    );
  }

  async setPhoneType(
    target: { phoneType: PhoneType; phone?: string; index?: number },
    signal?: AbortSignal,
  ): Promise<SetPhoneTypeResult> {
    await this.prepareForFieldEdit();
    return setPhoneTypeRow(await this.ensurePage(), this.overlay, target, signal);
  }

  async removePhone(
    target: { phone?: string; index?: number },
    signal?: AbortSignal,
  ): Promise<RemovePhoneResult> {
    await this.prepareForFieldEdit();
    return removePhoneRow(await this.ensurePage(), this.overlay, target, signal);
  }

  async browseAccounts(query?: string, signal?: AbortSignal): Promise<BrowseAccountsResult> {
    const page = await this.ensurePage();
    if (!(await isAccountsModalOpen(page)) || !(await isContactFormVisible(page))) {
      await this.prepareForFieldEdit();
    }
    return browseAccountsModal(page, this.overlay, query, signal);
  }

  async selectAccounts(names: string[], signal?: AbortSignal): Promise<SelectAccountsResult> {
    const page = await this.ensurePage();
    if (!(await isAccountsModalOpen(page)) || !(await isContactFormVisible(page))) {
      await this.prepareForFieldEdit();
    }
    return selectAccountsViaModal(page, this.overlay, names, signal);
  }

  async removeAccount(
    target: { name?: string; index?: number },
    signal?: AbortSignal,
  ): Promise<RemoveAccountResult> {
    await this.prepareForFieldEdit();
    return removeLinkedAccount(await this.ensurePage(), this.overlay, target, signal);
  }

  async setAccountTitle(
    target: { title: string; account?: string; index?: number },
    signal?: AbortSignal,
  ): Promise<SetAccountTitleResult> {
    await this.prepareForFieldEdit();
    return setLinkedAccountTitle(await this.ensurePage(), this.overlay, target, signal);
  }

  async closeAccountsModal(signal?: AbortSignal): Promise<CloseAccountsModalResult> {
    const page = await this.ensurePage();
    await this.ensureLoggedIn(page);
    return closeAccountsModal(page, this.overlay, signal);
  }

  readFormState(): Promise<FormState> {
    return this.ensurePage().then((page) => readContactFormState(page));
  }

  async saveContact(forceDuplicate: boolean): Promise<SaveContactResult> {
    const page = await this.ensurePage();
    await this.ensureLoggedIn(page);

    const modalSave = page.locator(SELECTORS.duplicateModalSave).first();
    if (forceDuplicate && (await modalSave.isVisible().catch(() => false))) {
      await this.overlay.animateTo(page, SELECTORS.duplicateModalSave);
      await modalSave.click();
    } else {
      await dismissModalIfOpen(page);
      await this.overlay.animateTo(page, SELECTORS.saveButton);
      await page.locator(SELECTORS.saveButton).first().click();
    }

    const outcome = await Promise.race([
      page
        .waitForURL(SAVED_CONTACT_URL_RE, { timeout: 15000 })
        .then(() => 'saved' as const),
      modalSave.waitFor({ state: 'visible', timeout: 15000 }).then(() => 'duplicate' as const),
      page
        .locator(SELECTORS.validationError)
        .first()
        .waitFor({ state: 'visible', timeout: 15000 })
        .then(() => 'error' as const),
    ]);

    if (outcome === 'duplicate') {
      return {
        status: 'duplicate_warning',
        message:
          'EspoCRM flagged a potential duplicate contact. Ask the user whether to save anyway or edit/cancel.',
      };
    }

    if (outcome === 'error') {
      const reason =
        (await page
          .locator(SELECTORS.validationError)
          .first()
          .innerText()
          .catch(() => 'Validation error while saving contact.')) ||
        'Validation error while saving contact.';
      return {
        status: 'validation_error',
        reason: reason.trim(),
        formState: await readContactFormState(page),
      };
    }

    const recordUrl = page.url();
    const match = recordUrl.match(SAVED_CONTACT_URL_RE);
    return {
      status: 'saved',
      recordId: match?.[1] ?? '',
      recordUrl,
      savedContact: await readContactFormState(page),
    };
  }

  async cancelContact(): Promise<CancelContactResult> {
    const page = await this.ensurePage();
    await this.ensureLoggedIn(page);
    await dismissModalIfOpen(page);

    const cancelBtn = page.locator(SELECTORS.cancelButton).first();
    if (await cancelBtn.isVisible().catch(() => false)) {
      await this.overlay.animateTo(page, SELECTORS.cancelButton);
      await cancelBtn.click();
      await confirmModalIfVisible(page, this.overlay);

      await page
        .locator(SELECTORS.fields.firstName)
        .first()
        .waitFor({ state: 'hidden', timeout: 5000 })
        .catch(() => undefined);
    }

    return {
      status: 'cancelled',
      currentView: detectContactView(page.url()),
      formState: await readContactFormState(page),
    };
  }

  async addStreamNote(note: string): Promise<AddStreamNoteResult> {
    const page = await this.ensurePage();
    if (!SAVED_CONTACT_URL_RE.test(page.url())) {
      throw new Error(
        'Cannot post a Stream note because no saved Contact detail view is currently open.',
      );
    }

    const noteInput = page.locator(SELECTORS.streamNoteInput).first();
    if (!(await noteInput.isVisible().catch(() => false))) {
      await this.overlay.animateTo(page, SELECTORS.streamTabButton);
      await page.locator(SELECTORS.streamTabButton).first().click();
    }

    await noteInput.waitFor({ state: 'visible', timeout: 15000 });
    await this.overlay.animateTo(page, SELECTORS.streamNoteInput);
    await noteInput.click();
    await noteInput.fill(note);
    await noteInput.dispatchEvent('input');

    const postBtn = page.locator(SELECTORS.streamPostButton).first();
    await postBtn.waitFor({ state: 'visible', timeout: 10000 });
    await this.overlay.animateTo(page, SELECTORS.streamPostButton);
    await postBtn.click();

    await page.waitForFunction(
      (sel) => {
        const el = document.querySelector(sel) as HTMLTextAreaElement | null;
        return !el || el.value.trim() === '';
      },
      SELECTORS.streamNoteInput,
      { timeout: 10000 },
    );

    return { status: 'posted', note };
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.overlay.clearTimer();

    if (this.cdp) {
      await this.cdp.send('Page.stopScreencast').catch(() => undefined);
      await this.cdp.detach().catch(() => undefined);
      this.cdp = null;
    }

    if (this.page && !this.page.isClosed()) {
      await this.page.close().catch(() => undefined);
    }
    this.page = null;

    if (this.context) {
      await this.context.close().catch(() => undefined);
      this.context = null;
    }
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.dispose();
  }
}
