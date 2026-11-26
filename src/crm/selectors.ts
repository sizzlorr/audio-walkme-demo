import type { ContactFieldKey } from '../types.js';

export const ESPO_BASE_URL = 'https://demo.us.espocrm.com/';
export const ESPO_CREATE_CONTACT_URL = 'https://demo.us.espocrm.com/#Contact/create';
export const SAVED_CONTACT_URL_RE = /#Contact\/view\/([a-z0-9]+)/i;
export const EDIT_CONTACT_URL_RE = /#Contact\/edit\/([a-z0-9]+)/i;

export const SELECTORS = {
  authShell: '.navbar-nav',
  loginButton: 'button#btn-login, button[type="submit"]',
  fields: {
    firstName: 'input[data-name="firstName"]',
    lastName: 'input[data-name="lastName"]',
    email:
      'div[data-name="emailAddress"] input.email-address, div[data-name="emailAddress"] input[type="email"]',
    phone: 'div[data-name="phoneNumber"] input.phone-number',
    description: 'textarea[data-name="description"]',
  } satisfies Record<ContactFieldKey, string>,
  viewFields: {
    name: 'div.field[data-name="name"]',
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
