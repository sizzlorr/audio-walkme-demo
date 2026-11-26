import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from 'playwright';
import {
  CONTACT_FIELD_KEYS,
  createEmptyFormState,
  type AddEmailResult,
  type AddStreamNoteResult,
  type CancelContactResult,
  type ContactFieldKey,
  type ContactFieldUpdates,
  type CrmController,
  type CurrentView,
  type FormState,
  type RemoveEmailResult,
  type SaveContactResult,
  type ScreencastFrame,
  type UiTheme,
} from '../types.js';
import { isAllowedEspoUrl } from '../utils/validation.js';
import {
  CURSOR_CLICKING_CLASS,
  CURSOR_CLICK_SETTLE_MS,
  CURSOR_GLIDE_MS,
  CURSOR_ID,
  CURSOR_STYLE_ID,
  CURSOR_VISIBLE_CLASS,
  RIPPLE_CLASS,
  computeClickPoint,
  getCursorThemeSpec,
} from './cursor.js';
import {
  CONTACTS_LIST_URL_RE,
  EDIT_CONTACT_URL_RE,
  ESPO_BASE_URL,
  ESPO_CONTACTS_LIST_URL,
  SAVED_CONTACT_URL_RE,
  SELECTORS,
} from './selectors.js';

const HIGHLIGHT_CLASS = 'cw-active-highlight';
const HIGHLIGHT_STYLE_ID = 'cw-highlight-style';
const HIGHLIGHT_CLEAR_MS = 900;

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
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private cdp: CDPSession | null = null;
  private highlightTimer: ReturnType<typeof setTimeout> | null = null;
  private cursorTheme: UiTheme = 'loft';
  private disposed = false;

  constructor(options: PlaywrightCrmOptions = {}) {
    this.headless = options.headless ?? process.env.HEADLESS !== 'false';
    this.injectedBrowser = options.browser;
  }

  getCurrentUrl(): string {
    return this.page?.url() ?? '';
  }

  setTheme(theme: UiTheme): void {
    this.cursorTheme = theme;
    if (this.disposed || !this.page || this.page.isClosed()) return;
    const spec = getCursorThemeSpec(theme);
    void this.page
      .evaluate(
        ({ highlightClass, highlightStyleId, cursorId, cursorStyleId, spec }) => {
          const hlStyle = document.getElementById(highlightStyleId);
          if (hlStyle && hlStyle.dataset.theme !== spec.theme) {
            hlStyle.dataset.theme = spec.theme;
            hlStyle.textContent = `.${highlightClass} { ${spec.highlightRule} }`;
          }

          const curStyle = document.getElementById(cursorStyleId);
          if (curStyle && curStyle.dataset.theme !== spec.theme) {
            curStyle.dataset.theme = spec.theme;
            curStyle.textContent = spec.overlayCss;
          }

          const cur = document.getElementById(cursorId);
          if (cur && cur.dataset.theme !== spec.theme) {
            cur.dataset.theme = spec.theme;
            const svg = cur.querySelector('svg');
            const path = cur.querySelector('path');
            if (svg) {
              svg.setAttribute('shape-rendering', spec.shapeRendering);
            }
            if (path) {
              path.setAttribute('d', spec.pathD);
              path.setAttribute('fill', spec.fill);
              path.setAttribute('stroke', spec.stroke);
              path.setAttribute('stroke-width', spec.strokeWidth);
              path.setAttribute('stroke-linejoin', spec.strokeLinejoin);
            }
          }
        },
        {
          highlightClass: HIGHLIGHT_CLASS,
          highlightStyleId: HIGHLIGHT_STYLE_ID,
          cursorId: CURSOR_ID,
          cursorStyleId: CURSOR_STYLE_ID,
          spec,
        },
      )
      .catch(() => undefined);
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
    const current = page.url();
    if (!isAllowedEspoUrl(current)) {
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
      // Acknowledge immediately so Chrome continues emitting frames.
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

    // Navigate and log into EspoCRM immediately so the viewport never sits on about:blank.
    await this.ensureLoggedIn(page);
  }

  async ensureContactsListView(): Promise<{ currentView: CurrentView; formState: FormState }> {
    const page = await this.ensurePage();
    await this.ensureLoggedIn(page);
    await this.dismissModalIfOpen();

    const createBtn = page.locator(SELECTORS.createContactButton).first();
    if (
      !CONTACTS_LIST_URL_RE.test(page.url()) ||
      !(await createBtn.isVisible().catch(() => false))
    ) {
      const navLink = page.locator(SELECTORS.contactsNavLink).first();
      if (await navLink.isVisible().catch(() => false)) {
        await this.animateCursorToSelector(SELECTORS.contactsNavLink);
        await navLink.click();

        const confirmBtn = page.locator(SELECTORS.modalConfirm).first();
        const confirmedModal = await confirmBtn
          .waitFor({ state: 'visible', timeout: 600 })
          .then(() => true)
          .catch(() => false);
        if (confirmedModal) {
          await this.animateCursorToSelector(SELECTORS.modalConfirm);
          await confirmBtn.click();
        }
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
    await this.dismissModalIfOpen();

    if (!page.url().includes('#Contact/create') || !(await this.isFormInputVisible(page))) {
      const createBtn = page.locator(SELECTORS.createContactButton).first();
      if (
        !CONTACTS_LIST_URL_RE.test(page.url()) ||
        !(await createBtn.isVisible().catch(() => false))
      ) {
        await this.ensureContactsListView();
      }

      await createBtn.waitFor({ state: 'visible', timeout: 20000 });
      await this.animateCursorToSelector(SELECTORS.createContactButton);
      await createBtn.click();
      await page
        .locator(SELECTORS.fields.firstName)
        .first()
        .waitFor({ state: 'visible', timeout: 20000 });
    }

    return {
      currentView: 'Contact/create',
      formState: await this.readFormState(),
    };
  }

  private async isFormInputVisible(page: Page): Promise<boolean> {
    return page
      .locator(SELECTORS.fields.firstName)
      .first()
      .isVisible()
      .catch(() => false);
  }

  async dismissModalIfOpen(): Promise<void> {
    const page = await this.ensurePage();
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

  async prepareForFieldEdit(): Promise<CurrentView> {
    const page = await this.ensurePage();
    await this.ensureLoggedIn(page);
    await this.dismissModalIfOpen();

    const url = page.url();
    if (url.includes('#Contact/create') && (await this.isFormInputVisible(page))) {
      return 'Contact/create';
    }
    if (EDIT_CONTACT_URL_RE.test(url) && (await this.isFormInputVisible(page))) {
      return 'Contact/edit';
    }
    if (SAVED_CONTACT_URL_RE.test(url)) {
      const editBtn = page.locator(SELECTORS.editButton).first();
      if (await editBtn.isVisible().catch(() => false)) {
        await this.animateCursorToSelector(SELECTORS.editButton);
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

  private async animateCursorToSelector(
    selector: string,
    options: { withHighlight?: boolean; signal?: AbortSignal; index?: number } = {},
  ): Promise<void> {
    const withHighlight = options.withHighlight ?? true;
    const signal = options.signal;
    const index = options.index ?? 0;
    const page = await this.ensurePage();

    if (this.highlightTimer) {
      clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }

    const spec = getCursorThemeSpec(this.cursorTheme);

    const geometry = await page
      .evaluate(
        ({
          sel,
          idx,
          highlightClass,
          highlightStyleId,
          cursorId,
          cursorStyleId,
          spec,
        }) => {
          let hlStyle = document.getElementById(highlightStyleId) as HTMLStyleElement | null;
          if (!hlStyle) {
            hlStyle = document.createElement('style');
            hlStyle.id = highlightStyleId;
            document.head.appendChild(hlStyle);
          }
          if (hlStyle.dataset.theme !== spec.theme) {
            hlStyle.dataset.theme = spec.theme;
            hlStyle.textContent = `.${highlightClass} { ${spec.highlightRule} }`;
          }

          let curStyle = document.getElementById(cursorStyleId) as HTMLStyleElement | null;
          if (!curStyle) {
            curStyle = document.createElement('style');
            curStyle.id = cursorStyleId;
            document.head.appendChild(curStyle);
          }
          if (curStyle.dataset.theme !== spec.theme) {
            curStyle.dataset.theme = spec.theme;
            curStyle.textContent = spec.overlayCss;
          }

          let cur = document.getElementById(cursorId);
          if (!cur) {
            cur = document.createElement('div');
            cur.id = cursorId;
            cur.dataset.theme = spec.theme;
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('viewBox', '0 0 24 24');
            svg.setAttribute('shape-rendering', spec.shapeRendering);
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', spec.pathD);
            path.setAttribute('fill', spec.fill);
            path.setAttribute('stroke', spec.stroke);
            path.setAttribute('stroke-width', spec.strokeWidth);
            path.setAttribute('stroke-linejoin', spec.strokeLinejoin);
            svg.appendChild(path);
            cur.appendChild(svg);
            document.body.appendChild(cur);
            void cur.offsetWidth;
          } else if (cur.dataset.theme !== spec.theme) {
            cur.dataset.theme = spec.theme;
            const svg = cur.querySelector('svg');
            const path = cur.querySelector('path');
            if (svg) {
              svg.setAttribute('shape-rendering', spec.shapeRendering);
            }
            if (path) {
              path.setAttribute('d', spec.pathD);
              path.setAttribute('fill', spec.fill);
              path.setAttribute('stroke', spec.stroke);
              path.setAttribute('stroke-width', spec.strokeWidth);
              path.setAttribute('stroke-linejoin', spec.strokeLinejoin);
            }
          }

          for (const prev of document.querySelectorAll(`.${highlightClass}`)) {
            prev.classList.remove(highlightClass);
          }

          const matches = document.querySelectorAll(sel);
          const el = matches[idx] ?? matches[0] ?? null;
          if (!el) return null;

          el.scrollIntoView({ behavior: 'instant', block: 'center' });

          const rect = el.getBoundingClientRect();
          return {
            rect: {
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
            },
            viewport: {
              width: window.innerWidth,
              height: window.innerHeight,
            },
          };
        },
        {
          sel: selector,
          idx: index,
          highlightClass: HIGHLIGHT_CLASS,
          highlightStyleId: HIGHLIGHT_STYLE_ID,
          cursorId: CURSOR_ID,
          cursorStyleId: CURSOR_STYLE_ID,
          spec,
        },
      )
      .catch(() => null);

    if (geometry) {
      const point = computeClickPoint(geometry.rect, geometry.viewport);

      await page
        .evaluate(
          ({ cursorId, visibleClass, x, y }) => {
            const cur = document.getElementById(cursorId);
            if (!cur) return;
            cur.style.transform = `translate3d(${x}px, ${y}px, 0)`;
            cur.classList.add(visibleClass);
          },
          {
            cursorId: CURSOR_ID,
            visibleClass: CURSOR_VISIBLE_CLASS,
            x: point.x,
            y: point.y,
          },
        )
        .catch(() => undefined);

      await delay(CURSOR_GLIDE_MS + 30, undefined, { signal });

      await page
        .evaluate(
          ({ sel, idx, highlightClass, highlight, cursorId, clickingClass, rippleClass, x, y }) => {
            const cur = document.getElementById(cursorId);
            if (cur) {
              cur.classList.add(clickingClass);
              setTimeout(() => cur.classList.remove(clickingClass), 160);
            }

            if (highlight) {
              const matches = document.querySelectorAll(sel);
              const target = matches[idx] ?? matches[0] ?? null;
              if (target) {
                target.classList.add(highlightClass);
              }
            }

            const ripple = document.createElement('div');
            ripple.className = rippleClass;
            ripple.style.left = `${x}px`;
            ripple.style.top = `${y}px`;
            document.body.appendChild(ripple);
            setTimeout(() => ripple.remove(), 440);
          },
          {
            sel: selector,
            idx: index,
            highlightClass: HIGHLIGHT_CLASS,
            highlight: withHighlight,
            cursorId: CURSOR_ID,
            clickingClass: CURSOR_CLICKING_CLASS,
            rippleClass: RIPPLE_CLASS,
            x: point.x,
            y: point.y,
          },
        )
        .catch(() => undefined);

      await delay(CURSOR_CLICK_SETTLE_MS, undefined, { signal });
    }

    if (withHighlight) {
      this.highlightTimer = setTimeout(() => {
        this.highlightTimer = null;
        if (this.disposed || !this.page || this.page.isClosed()) return;
        void this.page
          .evaluate((className) => {
            for (const el of document.querySelectorAll(`.${className}`)) {
              el.classList.remove(className);
            }
          }, HIGHLIGHT_CLASS)
          .catch(() => undefined);
      }, HIGHLIGHT_CLEAR_MS);
    }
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
    if (keysToUpdate.length > 0) {
      for (const key of keysToUpdate) {
        if (signal?.aborted) {
          throw new DOMException('Field update cancelled', 'AbortError');
        }
        const value = updates[key] ?? '';
        const locator = page.locator(SELECTORS.fields[key]).first();
        await locator.waitFor({ state: 'visible', timeout: 10000 });
        await this.animateCursorToSelector(SELECTORS.fields[key], { signal });
        if (signal?.aborted) {
          throw new DOMException('Field update cancelled', 'AbortError');
        }
        await locator.fill(value);
        await locator.dispatchEvent('input');
        await locator.dispatchEvent('change');
        await locator.dispatchEvent('blur');
      }
    }

    return {
      updatedKeys: keysToUpdate,
      formState: await this.readFormState(),
      currentView,
    };
  }

  async addAdditionalEmail(email: string, signal?: AbortSignal): Promise<AddEmailResult> {
    await this.prepareForFieldEdit();
    const page = await this.ensurePage();

    const inputs = page.locator(SELECTORS.emailInputs);
    const count = await inputs.count();
    const existingValues: string[] = [];
    for (let i = 0; i < count; i += 1) {
      existingValues.push((await inputs.nth(i).inputValue()).trim());
    }
    const normalizedTarget = email.trim().toLowerCase();
    if (existingValues.some((val) => val.toLowerCase() === normalizedTarget)) {
      const formState = await this.readFormState();
      const emails = [formState.email, ...formState.additionalEmails].filter(Boolean);
      return { status: 'added', email, emails, formState };
    }
    const firstVal = existingValues[0] ?? '';

    if (count === 0 || firstVal === '') {
      const target = inputs.first();
      await target.waitFor({ state: 'visible', timeout: 10000 });
      await this.animateCursorToSelector(SELECTORS.emailInputs, { index: 0, signal });
      if (signal?.aborted) {
        throw new DOMException('Add email cancelled', 'AbortError');
      }
      await target.fill(email);
      await target.dispatchEvent('input');
      await target.dispatchEvent('change');
      await target.dispatchEvent('blur');
    } else {
      const addBtn = page.locator(SELECTORS.addEmailButton).first();
      await addBtn.waitFor({ state: 'visible', timeout: 10000 });
      await this.animateCursorToSelector(SELECTORS.addEmailButton, { signal });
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
      await this.animateCursorToSelector(SELECTORS.emailInputs, { index: newIdx, signal });
      if (signal?.aborted) {
        throw new DOMException('Add email cancelled', 'AbortError');
      }
      await target.fill(email);
      await target.dispatchEvent('input');
      await target.dispatchEvent('change');
      await target.dispatchEvent('blur');
    }

    const formState = await this.readFormState();
    const emails = [formState.email, ...formState.additionalEmails].filter(Boolean);
    return { status: 'added', email, emails, formState };
  }

  async removeEmail(
    target: { email?: string; index?: number },
    signal?: AbortSignal,
  ): Promise<RemoveEmailResult> {
    await this.prepareForFieldEdit();
    const page = await this.ensurePage();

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
        formState: await this.readFormState(),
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
        formState: await this.readFormState(),
      };
    }

    const removedEmail = values[targetIdx] ?? '';
    if (count > 1) {
      const removeBtns = page.locator(SELECTORS.removeEmailButton);
      const removeBtn = removeBtns.nth(targetIdx);
      await removeBtn.waitFor({ state: 'visible', timeout: 10000 });
      await this.animateCursorToSelector(SELECTORS.removeEmailButton, {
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
      await this.animateCursorToSelector(SELECTORS.emailInputs, { index: 0, signal });
      if (signal?.aborted) {
        throw new DOMException('Remove email cancelled', 'AbortError');
      }
      const firstInput = inputs.first();
      await firstInput.fill('');
      await firstInput.dispatchEvent('input');
      await firstInput.dispatchEvent('change');
      await firstInput.dispatchEvent('blur');
    }

    const formState = await this.readFormState();
    const emails = [formState.email, ...formState.additionalEmails].filter(Boolean);
    return { status: 'removed', removedEmail, emails, formState };
  }

  async readFormState(): Promise<FormState> {
    const page = await this.ensurePage();
    if (await this.isFormInputVisible(page)) {
      return page.evaluate((fieldSelectors) => {
        const firstNameEl = document.querySelector(fieldSelectors.firstName) as
          | HTMLInputElement
          | null;
        const lastNameEl = document.querySelector(fieldSelectors.lastName) as
          | HTMLInputElement
          | null;
        const emailVals = Array.from(document.querySelectorAll(fieldSelectors.email)).map(
          (el) => (el as HTMLInputElement).value ?? '',
        );
        const phoneEl = document.querySelector(fieldSelectors.phone) as
          | HTMLInputElement
          | null;
        const descEl = document.querySelector(fieldSelectors.description) as
          | HTMLTextAreaElement
          | null;
        return {
          firstName: firstNameEl?.value ?? '',
          lastName: lastNameEl?.value ?? '',
          email: emailVals[0] ?? '',
          additionalEmails: emailVals.slice(1).filter((v) => v.trim() !== ''),
          phone: phoneEl?.value ?? '',
          description: descEl?.value ?? '',
        };
      }, SELECTORS.fields);
    }

    if (SAVED_CONTACT_URL_RE.test(page.url())) {
      return page.evaluate((viewSelectors) => {
        const nameRaw =
          (document.querySelector(viewSelectors.name) as HTMLElement | null)?.innerText?.trim() ??
          '';
        const fullName = nameRaw === 'None' ? '' : nameRaw;
        const spaceIdx = fullName.indexOf(' ');
        const firstName = spaceIdx > 0 ? fullName.slice(0, spaceIdx).trim() : '';
        const lastName = spaceIdx > 0 ? fullName.slice(spaceIdx + 1).trim() : fullName;

        const linkedEmails = Array.from(
          document.querySelectorAll(`${viewSelectors.email} a[data-action="mailTo"]`),
        )
          .map((el) => (el as HTMLElement).innerText?.trim() ?? '')
          .filter((v) => v !== '' && v !== 'None');
        const emailRaw =
          (document.querySelector(viewSelectors.email) as HTMLElement | null)?.innerText?.trim() ??
          '';
        const viewEmails =
          linkedEmails.length > 0
            ? linkedEmails
            : emailRaw
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter((s) => s !== '' && s !== 'None');

        const phoneRaw =
          (document.querySelector(viewSelectors.phone) as HTMLElement | null)?.innerText?.trim() ??
          '';
        const descRaw =
          (
            document.querySelector(viewSelectors.description) as HTMLElement | null
          )?.innerText?.trim() ?? '';

        const cleanPhone = phoneRaw === 'None' ? '' : phoneRaw;
        const phone = cleanPhone.replace(/\s+(?:Mobile|Office|Home|Fax|Other)$/i, '').trim();

        return {
          firstName,
          lastName,
          email: viewEmails[0] ?? '',
          additionalEmails: viewEmails.slice(1),
          phone,
          description: descRaw === 'None' ? '' : descRaw,
        };
      }, SELECTORS.viewFields);
    }

    return createEmptyFormState();
  }

  async saveContact(forceDuplicate: boolean): Promise<SaveContactResult> {
    const page = await this.ensurePage();
    await this.ensureLoggedIn(page);

    const modalSave = page.locator(SELECTORS.duplicateModalSave).first();
    if (forceDuplicate && (await modalSave.isVisible().catch(() => false))) {
      await this.animateCursorToSelector(SELECTORS.duplicateModalSave);
      await modalSave.click();
    } else {
      await this.dismissModalIfOpen();
      await this.animateCursorToSelector(SELECTORS.saveButton);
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
        formState: await this.readFormState(),
      };
    }

    const recordUrl = page.url();
    const match = recordUrl.match(SAVED_CONTACT_URL_RE);
    return {
      status: 'saved',
      recordId: match?.[1] ?? '',
      recordUrl,
      savedContact: await this.readFormState(),
    };
  }

  async cancelContact(): Promise<CancelContactResult> {
    const page = await this.ensurePage();
    await this.ensureLoggedIn(page);
    await this.dismissModalIfOpen();

    const cancelBtn = page.locator(SELECTORS.cancelButton).first();
    if (await cancelBtn.isVisible().catch(() => false)) {
      await this.animateCursorToSelector(SELECTORS.cancelButton);
      await cancelBtn.click();

      const confirmBtn = page.locator(SELECTORS.modalConfirm).first();
      const confirmedModal = await confirmBtn
        .waitFor({ state: 'visible', timeout: 600 })
        .then(() => true)
        .catch(() => false);
      if (confirmedModal) {
        await this.animateCursorToSelector(SELECTORS.modalConfirm);
        await confirmBtn.click();
      }

      await page
        .locator(SELECTORS.fields.firstName)
        .first()
        .waitFor({ state: 'hidden', timeout: 5000 })
        .catch(() => undefined);
    }

    const url = page.url();
    const currentView: CurrentView = url.includes('#Contact/create')
      ? 'Contact/create'
      : EDIT_CONTACT_URL_RE.test(url)
        ? 'Contact/edit'
        : SAVED_CONTACT_URL_RE.test(url)
          ? 'Contact/view'
          : CONTACTS_LIST_URL_RE.test(url)
            ? 'Contact/list'
            : 'other';

    return {
      status: 'cancelled',
      currentView,
      formState: await this.readFormState(),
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
      await this.animateCursorToSelector(SELECTORS.streamTabButton);
      await page.locator(SELECTORS.streamTabButton).first().click();
    }

    await noteInput.waitFor({ state: 'visible', timeout: 15000 });
    await this.animateCursorToSelector(SELECTORS.streamNoteInput);
    await noteInput.click();
    await noteInput.fill(note);
    await noteInput.dispatchEvent('input');

    const postBtn = page.locator(SELECTORS.streamPostButton).first();
    await postBtn.waitFor({ state: 'visible', timeout: 10000 });
    await this.animateCursorToSelector(SELECTORS.streamPostButton);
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

    if (this.highlightTimer) {
      clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }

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
