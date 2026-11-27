import type { ContactFieldKey } from '../types.js';

export const ESPO_BASE_URL = 'https://demo.us.espocrm.com/';
export const ESPO_CONTACTS_LIST_URL = 'https://demo.us.espocrm.com/#Contact';
export const CONTACTS_LIST_URL_RE = /#Contact(?:\/list)?$/i;
export const SAVED_CONTACT_URL_RE = /#Contact\/view\/([a-z0-9]+)/i;
export const EDIT_CONTACT_URL_RE = /#Contact\/edit\/([a-z0-9]+)/i;

export const SELECTORS = {
  authShell: '.navbar-nav',
  loginButton: 'button#btn-login, button[type="submit"]',
  contactsNavLink: 'li[data-name="Contact"] a',
  contactsListContainer: '.list-container',
  createContactButton:
    'a[data-name="create"][data-action="create"], button[data-name="create"][data-action="create"]',
  fields: {
    salutationName: 'select[data-name="salutationName"]',
    firstName: 'input[data-name="firstName"]',
    lastName: 'input[data-name="lastName"]',
    email:
      'div[data-name="emailAddress"] input.email-address, div[data-name="emailAddress"] input[type="email"]',
    phone: 'div[data-name="phoneNumber"] input.phone-number',
    phoneType: 'div[data-name="phoneNumber"] select[data-property-type="type"]',
    description: 'textarea[data-name="description"]',
  } satisfies Record<ContactFieldKey, string>,
  salutationTrigger: 'div[data-name="name"] .selectize-input',
  salutationOption: 'div[data-name="name"] .selectize-dropdown .option',
  emailInputs: 'div[data-name="emailAddress"] input.email-address',
  addEmailButton: 'div[data-name="emailAddress"] button[data-action="addEmailAddress"]',
  removeEmailButton: 'div[data-name="emailAddress"] button[data-action="removeEmailAddress"]',
  phoneBlocks: 'div[data-name="phoneNumber"] .phone-number-block',
  phoneInputs: 'div[data-name="phoneNumber"] input.phone-number',
  phoneTypeSelects: 'div[data-name="phoneNumber"] select[data-property-type="type"]',
  phoneTypeTriggers: 'div[data-name="phoneNumber"] .selectize-input',
  addPhoneButton: 'div[data-name="phoneNumber"] button[data-action="addPhoneNumber"]',
  removePhoneButton: 'div[data-name="phoneNumber"] button[data-action="removePhoneNumber"]',
  accountsSelectButton: 'div[data-name="accounts"] button[data-action="selectLink"]',
  accountsLinkedItems: 'div[data-name="accounts"] .link-container .list-group-item',
  accountsLinkedName: 'div[data-name="accounts"] .link-container .link-item-name',
  accountsTitleInputs: 'div[data-name="accounts"] .link-container input.role[data-column="role"]',
  accountsUnlinkButton: 'div[data-name="accounts"] .link-container a[data-action="clearLink"]',
  accountsModalSelectButton: '.modal-dialog button[data-name="select"]',
  accountsModalCancelButton: '.modal-dialog button[data-name="cancel"]',
  accountsModalCloseButton: '.modal-dialog .close',
  accountsModalSearchInput: '.modal-dialog input.text-filter[data-name="textFilter"]',
  accountsModalSearchButton: '.modal-dialog button[data-action="search"]',
  accountsModalResetButton: '.modal-dialog button[data-action="reset"]',
  accountsModalRows: '.modal-dialog table tbody tr',
  accountsModalRowName: 'td[data-name="name"] a.link',
  accountsModalRowCheckbox: 'input.record-checkbox',
  viewFields: {
    name: 'div.field[data-name="name"]',
    accounts: 'div.field[data-name="accounts"]',
    email: 'div.field[data-name="emailAddress"]',
    phone: 'div.field[data-name="phoneNumber"]',
    description: 'div.field[data-name="description"]',
  },
  saveButton: 'button[data-action="save"]',
  cancelButton: 'button[data-action="cancel"], button[data-action="cancelEdit"]',
  editButton: 'button[data-action="edit"]',
  duplicateModalSave:
    '.modal-dialog button[data-name="save"], .modal-dialog button[data-action="save"]',
  modalDialog: '.modal-dialog',
  modalConfirm:
    '.modal-dialog button[data-name="confirm"], .modal-dialog button[data-action="confirm"], .modal-dialog button.btn-danger',
  modalCancel:
    '.modal-dialog button[data-name="cancel"], .modal-dialog .close, .modal-dialog button[data-dismiss="modal"]',
  validationError: '.popover-content, .alert-danger',
  streamTabButton: 'button[data-tab="1"]',
  streamNoteInput: '.panel-stream textarea[data-name="post"], .panel-stream textarea',
  streamPostButton: '.panel-stream button.post, .panel-stream button[data-action="post"]',
} as const;
