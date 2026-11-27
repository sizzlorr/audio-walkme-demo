import type { Page } from 'playwright';
import { createEmptyFormState, type CurrentView, type FormState } from '../types.js';
import {
  CONTACTS_LIST_URL_RE,
  EDIT_CONTACT_URL_RE,
  SAVED_CONTACT_URL_RE,
  SELECTORS,
} from './selectors.js';

export async function isContactFormVisible(page: Page): Promise<boolean> {
  return page
    .locator(SELECTORS.fields.firstName)
    .first()
    .isVisible()
    .catch(() => false);
}

export function detectContactView(url: string): CurrentView {
  if (url.includes('#Contact/create')) return 'Contact/create';
  if (EDIT_CONTACT_URL_RE.test(url)) return 'Contact/edit';
  if (SAVED_CONTACT_URL_RE.test(url)) return 'Contact/view';
  if (CONTACTS_LIST_URL_RE.test(url)) return 'Contact/list';
  return 'other';
}

export async function readContactFormState(page: Page): Promise<FormState> {
  if (await isContactFormVisible(page)) {
    return page.evaluate(
      ({ fieldSelectors, accountsLinkedItems, phoneBlocks }) => {
        const salutationEl = document.querySelector(fieldSelectors.salutationName) as
          | HTMLSelectElement
          | null;
        const firstNameEl = document.querySelector(fieldSelectors.firstName) as
          | HTMLInputElement
          | null;
        const lastNameEl = document.querySelector(fieldSelectors.lastName) as
          | HTMLInputElement
          | null;
        const accountNames: string[] = [];
        const accountTitles: Record<string, string> = {};
        for (const item of Array.from(document.querySelectorAll(accountsLinkedItems))) {
          const nameEl = item.querySelector('.link-item-name');
          const name = (nameEl?.textContent ?? '').replace(/\u00A0/g, ' ').trim();
          if (!name) continue;
          accountNames.push(name);
          const roleEl = item.querySelector(
            'input.role[data-column="role"]',
          ) as HTMLInputElement | null;
          const title = (roleEl?.value ?? '').trim();
          if (title) {
            accountTitles[name] = title;
          }
        }
        const emailVals = Array.from(document.querySelectorAll(fieldSelectors.email)).map(
          (el) => (el as HTMLInputElement).value ?? '',
        );
        const phoneRows = Array.from(document.querySelectorAll(phoneBlocks)).map((block) => {
          const input = block.querySelector('input.phone-number') as HTMLInputElement | null;
          const select = block.querySelector(
            'select[data-property-type="type"]',
          ) as HTMLSelectElement | null;
          return {
            number: input?.value ?? '',
            type: select?.value ?? '',
          };
        });
        const fallbackPhoneEl = document.querySelector(fieldSelectors.phone) as
          | HTMLInputElement
          | null;
        const fallbackTypeEl = document.querySelector(fieldSelectors.phoneType) as
          | HTMLSelectElement
          | null;
        const primaryPhone = phoneRows[0]?.number ?? fallbackPhoneEl?.value ?? '';
        const primaryPhoneType = phoneRows[0]?.type ?? fallbackTypeEl?.value ?? '';
        const additionalPhones = phoneRows
          .slice(1)
          .filter((row) => row.number.trim() !== '');
        const descEl = document.querySelector(fieldSelectors.description) as
          | HTMLTextAreaElement
          | null;
        return {
          salutationName: salutationEl?.value ?? '',
          firstName: firstNameEl?.value ?? '',
          lastName: lastNameEl?.value ?? '',
          accounts: accountNames,
          accountTitles,
          email: emailVals[0] ?? '',
          additionalEmails: emailVals.slice(1).filter((v) => v.trim() !== ''),
          phone: primaryPhone,
          phoneType: primaryPhoneType,
          additionalPhones,
          description: descEl?.value ?? '',
        };
      },
      {
        fieldSelectors: SELECTORS.fields,
        accountsLinkedItems: SELECTORS.accountsLinkedItems,
        phoneBlocks: SELECTORS.phoneBlocks,
      },
    );
  }

  if (SAVED_CONTACT_URL_RE.test(page.url())) {
    return page.evaluate((viewSelectors) => {
      const nameRaw =
        (document.querySelector(viewSelectors.name) as HTMLElement | null)?.innerText?.trim() ??
        '';
      const fullName = nameRaw === 'None' ? '' : nameRaw;
      const salutationMatch = fullName.match(/^(Mr\.|Ms\.|Mrs\.|Dr\.)(?:\s+(.*))?$/);
      const salutationName = salutationMatch ? (salutationMatch[1] ?? '') : '';
      const nameWithoutPrefix = salutationMatch
        ? (salutationMatch[2] ?? '').trim()
        : fullName;
      const spaceIdx = nameWithoutPrefix.indexOf(' ');
      const firstName = spaceIdx > 0 ? nameWithoutPrefix.slice(0, spaceIdx).trim() : '';
      const lastName =
        spaceIdx > 0 ? nameWithoutPrefix.slice(spaceIdx + 1).trim() : nameWithoutPrefix;

      const accountTitles: Record<string, string> = {};
      const itemAccounts: string[] = [];
      for (const item of Array.from(
        document.querySelectorAll(`${viewSelectors.accounts} .link-multiple-item`),
      )) {
        const link = item.querySelector('a[href^="#Account/view/"]') as HTMLElement | null;
        const name = (link?.innerText ?? '').replace(/\u00A0/g, ' ').trim();
        if (!name || name === 'None') continue;
        itemAccounts.push(name);
        const titleEl = item.querySelector('span.text-muted.small') as HTMLElement | null;
        const title = (titleEl?.innerText ?? '').replace(/\u00A0/g, ' ').trim();
        if (title) {
          accountTitles[name] = title;
        }
      }
      const linkedAccounts = Array.from(
        document.querySelectorAll(`${viewSelectors.accounts} a[href^="#Account/view/"]`),
      )
        .map((el) => (el as HTMLElement).innerText?.trim() ?? '')
        .filter((v) => v !== '' && v !== 'None');
      const accountsRaw =
        (document.querySelector(viewSelectors.accounts) as HTMLElement | null)?.innerText?.trim() ??
        '';
      const accounts =
        itemAccounts.length > 0
          ? itemAccounts
          : linkedAccounts.length > 0
            ? linkedAccounts
            : accountsRaw
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter((s) => s !== '' && s !== 'None');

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

      const phoneContainer = document.querySelector(viewSelectors.phone) as HTMLElement | null;
      const phoneBlockTexts = Array.from(
        document.querySelectorAll(`${viewSelectors.phone} > div`),
      )
        .map((el) => (el as HTMLElement).innerText?.replace(/\s+/g, ' ').trim() ?? '')
        .filter((v) => v !== '' && v !== 'None');
      const phoneRaw = phoneContainer?.innerText?.trim() ?? '';
      const phoneLines =
        phoneBlockTexts.length > 0
          ? phoneBlockTexts
          : phoneRaw
              .split(/\r?\n/)
              .map((s) => s.replace(/\s+/g, ' ').trim())
              .filter((s) => s !== '' && s !== 'None');

      const canonicalTypes = ['Mobile', 'Office', 'Home', 'Fax', 'Other'];
      const parsedPhones = phoneLines.map((line) => {
        const match = line.match(/^(.*?)(?:\s+(Mobile|Office|Home|Fax|Other))$/i);
        const rawType = match?.[2] ?? '';
        const canonicalType =
          canonicalTypes.find((t) => t.toLowerCase() === rawType.toLowerCase()) ?? 'Mobile';
        const number = (match ? (match[1] ?? '') : line).trim();
        return { number, type: number ? canonicalType : '' };
      }).filter((entry) => entry.number !== '');

      const descRaw =
        (
          document.querySelector(viewSelectors.description) as HTMLElement | null
        )?.innerText?.trim() ?? '';

      return {
        salutationName,
        firstName,
        lastName,
        accounts,
        accountTitles,
        email: viewEmails[0] ?? '',
        additionalEmails: viewEmails.slice(1),
        phone: parsedPhones[0]?.number ?? '',
        phoneType: parsedPhones[0]?.type ?? '',
        additionalPhones: parsedPhones.slice(1),
        description: descRaw === 'None' ? '' : descRaw,
      };
    }, SELECTORS.viewFields);
  }

  return createEmptyFormState();
}
