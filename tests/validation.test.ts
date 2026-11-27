import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isAllowedEspoUrl,
  isAllowedWsOrigin,
  isValidBasicAuth,
  sanitizeEnglishPunctuation,
  validateClientWsMessage,
} from '../src/utils/security.js';
import {
  validateAddEmailArgs,
  validateAddPhoneArgs,
  validateAddStreamNoteArgs,
  validateBrowseAccountsArgs,
  validateRemoveAccountArgs,
  validateRemoveEmailArgs,
  validateRemovePhoneArgs,
  validateSaveContactArgs,
  validateSelectAccountsArgs,
  validateSetAccountTitleArgs,
  validateSetPhoneTypeArgs,
  validateUpdateContactArgs,
} from '../src/utils/validation.js';

describe('tool argument validators', () => {
  it('validates update_contact_fields allowlist and length bounds', () => {
    const ok = validateUpdateContactArgs({ firstName: 'Sarah', description: '' });
    assert.deepEqual(ok, { ok: true, value: { firstName: 'Sarah', description: '' } });

    const unknown = validateUpdateContactArgs({ admin: 'true' });
    assert.equal(unknown.ok, false);

    const nonString = validateUpdateContactArgs({ firstName: 123 });
    assert.equal(nonString.ok, false);

    const tooLong = validateUpdateContactArgs({ firstName: 'a'.repeat(121) });
    assert.equal(tooLong.ok, false);

    const nonEnglish = validateUpdateContactArgs({ firstName: 'Іван' });
    assert.equal(nonEnglish.ok, false);

    const smartQuote = validateUpdateContactArgs({ lastName: 'O’Connor' });
    assert.deepEqual(smartQuote, { ok: true, value: { lastName: "O'Connor" } });

    assert.deepEqual(validateUpdateContactArgs({ salutationName: 'Dr' }), {
      ok: true,
      value: { salutationName: 'Dr.' },
    });
    assert.deepEqual(validateUpdateContactArgs({ salutationName: '' }), {
      ok: true,
      value: { salutationName: '' },
    });
    assert.equal(validateUpdateContactArgs({ salutationName: 'Sir' }).ok, false);

    assert.deepEqual(validateUpdateContactArgs({ phoneType: 'work' }), {
      ok: true,
      value: { phoneType: 'Office' },
    });
    assert.equal(validateUpdateContactArgs({ phoneType: 'Pager' }).ok, false);
    assert.equal(validateUpdateContactArgs({ phoneType: '' }).ok, false);

    assert.equal(sanitizeEnglishPunctuation('Wait… “ok”—yes'), 'Wait... "ok"-yes');
  });

  it('validates save_contact args', () => {
    assert.deepEqual(validateSaveContactArgs(undefined), {
      ok: true,
      value: { forceDuplicate: false },
    });
    assert.deepEqual(validateSaveContactArgs({ forceDuplicate: true }), {
      ok: true,
      value: { forceDuplicate: true },
    });
    assert.equal(validateSaveContactArgs({ forceDuplicate: 'yes' }).ok, false);
    assert.equal(validateSaveContactArgs({ extra: 1 }).ok, false);
  });

  it('validates add_stream_note args', () => {
    assert.deepEqual(validateAddStreamNoteArgs({ note: '  Intro call Monday  ' }), {
      ok: true,
      value: { note: 'Intro call Monday' },
    });
    assert.equal(validateAddStreamNoteArgs({ note: '   ' }).ok, false);
    assert.equal(validateAddStreamNoteArgs({ note: 'Привіт' }).ok, false);
    assert.equal(validateAddStreamNoteArgs({}).ok, false);
  });

  it('validates add_additional_email and remove_email args', () => {
    assert.deepEqual(validateAddEmailArgs({ email: '  alt@example.com ' }), {
      ok: true,
      value: { email: 'alt@example.com' },
    });
    assert.equal(validateAddEmailArgs({ email: '' }).ok, false);
    assert.equal(validateAddEmailArgs({ email: 'пошта@example.com' }).ok, false);

    assert.deepEqual(validateRemoveEmailArgs(undefined), { ok: true, value: {} });
    assert.deepEqual(validateRemoveEmailArgs({ email: 'alt@example.com' }), {
      ok: true,
      value: { email: 'alt@example.com' },
    });
    assert.deepEqual(validateRemoveEmailArgs({ index: 2 }), {
      ok: true,
      value: { index: 2 },
    });
    assert.equal(validateRemoveEmailArgs({ index: 0 }).ok, false);
    assert.equal(validateRemoveEmailArgs({ email: 'тест@example.com' }).ok, false);
  });

  it('validates add_additional_phone, set_phone_type, and remove_phone args', () => {
    assert.deepEqual(validateAddPhoneArgs({ phone: ' 415 555 0188 ', phoneType: 'work' }), {
      ok: true,
      value: { phone: '415 555 0188', phoneType: 'Office' },
    });
    assert.equal(validateAddPhoneArgs({ phone: '' }).ok, false);
    assert.equal(validateAddPhoneArgs({ phone: '415-555-0188', phoneType: 'Pager' }).ok, false);
    assert.equal(validateAddPhoneArgs({ phone: 'тел123' }).ok, false);

    assert.deepEqual(validateSetPhoneTypeArgs({ phoneType: 'cell', index: 2 }), {
      ok: true,
      value: { phoneType: 'Mobile', index: 2 },
    });
    assert.deepEqual(validateSetPhoneTypeArgs({ phoneType: 'Fax', phone: '415-555-0192' }), {
      ok: true,
      value: { phoneType: 'Fax', phone: '415-555-0192' },
    });
    assert.equal(validateSetPhoneTypeArgs({ phoneType: 'Invalid' }).ok, false);
    assert.equal(validateSetPhoneTypeArgs({ phoneType: 'Home', index: 0 }).ok, false);

    assert.deepEqual(validateRemovePhoneArgs(undefined), { ok: true, value: {} });
    assert.deepEqual(validateRemovePhoneArgs({ phone: '415-555-0188' }), {
      ok: true,
      value: { phone: '415-555-0188' },
    });
    assert.deepEqual(validateRemovePhoneArgs({ index: 2 }), { ok: true, value: { index: 2 } });
    assert.equal(validateRemovePhoneArgs({ index: 0 }).ok, false);
  });

  it('validates browse_accounts, select_accounts, and remove_account args', () => {
    assert.deepEqual(validateBrowseAccountsArgs(undefined), { ok: true, value: {} });
    assert.deepEqual(validateBrowseAccountsArgs({ query: ' Janeville ' }), {
      ok: true,
      value: { query: 'Janeville' },
    });
    assert.equal(validateBrowseAccountsArgs({ query: 'Тест' }).ok, false);

    assert.deepEqual(validateSelectAccountsArgs({ names: ['Janeville', 'Intelacard', 'janeville'] }), {
      ok: true,
      value: { names: ['Janeville', 'Intelacard'] },
    });
    assert.equal(validateSelectAccountsArgs({ names: [] }).ok, false);
    assert.equal(validateSelectAccountsArgs({ names: ['Тест'] }).ok, false);

    assert.deepEqual(validateRemoveAccountArgs(undefined), { ok: true, value: {} });
    assert.deepEqual(validateRemoveAccountArgs({ name: 'Janeville' }), {
      ok: true,
      value: { name: 'Janeville' },
    });
    assert.deepEqual(validateRemoveAccountArgs({ index: 2 }), {
      ok: true,
      value: { index: 2 },
    });
    assert.equal(validateRemoveAccountArgs({ index: 0 }).ok, false);

    assert.deepEqual(validateSetAccountTitleArgs({ account: 'Janeville', title: '  VP Sales ' }), {
      ok: true,
      value: { account: 'Janeville', title: 'VP Sales' },
    });
    assert.deepEqual(validateSetAccountTitleArgs({ index: 1, title: '' }), {
      ok: true,
      value: { index: 1, title: '' },
    });
    assert.equal(validateSetAccountTitleArgs({ account: 'Janeville' }).ok, false);
    assert.equal(validateSetAccountTitleArgs({ title: 'a'.repeat(101) }).ok, false);
    assert.equal(validateSetAccountTitleArgs({ title: 'Директор' }).ok, false);
    assert.equal(validateSetAccountTitleArgs({ title: 'CTO', index: 0 }).ok, false);
    assert.equal(validateSetAccountTitleArgs({ title: 'CTO', extra: 1 }).ok, false);
  });
});

describe('WebSocket & URL security validators', () => {
  it('validates client WS JSON messages', () => {
    assert.deepEqual(validateClientWsMessage('{"type":"start"}'), {
      ok: true,
      value: { type: 'start' },
    });
    assert.deepEqual(validateClientWsMessage('{"type":"text_input","text":"  Hello "}'), {
      ok: true,
      value: { type: 'text_input', text: 'Hello' },
    });
    assert.equal(validateClientWsMessage('not-json').ok, false);
    assert.equal(validateClientWsMessage('{"type":"text_input","text":""}').ok, false);
    assert.equal(validateClientWsMessage('{"type":"text_input","text":"Привіт"}').ok, false);
    assert.equal(validateClientWsMessage('{"type":"eval","code":"1"}').ok, false);
    assert.deepEqual(validateClientWsMessage('{"type":"set_theme","theme":"lego"}'), {
      ok: true,
      value: { type: 'set_theme', theme: 'lego' },
    });
    assert.deepEqual(validateClientWsMessage('{"type":"set_theme","theme":"loft"}'), {
      ok: true,
      value: { type: 'set_theme', theme: 'loft' },
    });
    assert.equal(validateClientWsMessage('{"type":"set_theme","theme":"neon"}').ok, false);
  });

  it('enforces demo.us.espocrm.com HTTPS URL boundary', () => {
    assert.equal(isAllowedEspoUrl('https://demo.us.espocrm.com/#Contact/create'), true);
    assert.equal(isAllowedEspoUrl('http://demo.us.espocrm.com/'), false);
    assert.equal(isAllowedEspoUrl('https://evil.example.com/'), false);
    assert.equal(isAllowedEspoUrl('javascript:alert(1)'), false);
  });

  it('validates local WebSocket origins strictly', () => {
    assert.equal(isAllowedWsOrigin('http://localhost:3000', 3000), true);
    assert.equal(isAllowedWsOrigin('http://127.0.0.1:3000', 3000), true);
    assert.equal(isAllowedWsOrigin('http://localhost:9999', 3000), false);
    assert.equal(isAllowedWsOrigin('https://evil.example.com', 3000), false);
    assert.equal(isAllowedWsOrigin(undefined, 3000), false);
    assert.equal(
      isAllowedWsOrigin('https://demo-xyz.a.run.app', 8080, '0.0.0.0', {
        requestHost: 'demo-xyz.a.run.app',
      }),
      true,
    );
    assert.equal(
      isAllowedWsOrigin('https://evil.example.com', 8080, '0.0.0.0', {
        requestHost: 'demo-xyz.a.run.app',
      }),
      false,
    );
    assert.equal(
      isAllowedWsOrigin('https://custom.example.com', 8080, '0.0.0.0', {
        allowedOrigins: ['https://custom.example.com'],
      }),
      true,
    );
  });

  it('validates HTTP Basic Auth with constant-time password check', () => {
    const valid = `Basic ${Buffer.from('demo:secret123').toString('base64')}`;
    const wrong = `Basic ${Buffer.from('demo:nope').toString('base64')}`;
    assert.equal(isValidBasicAuth(valid, 'secret123'), true);
    assert.equal(isValidBasicAuth(wrong, 'secret123'), false);
    assert.equal(isValidBasicAuth(undefined, 'secret123'), false);
    assert.equal(isValidBasicAuth('Bearer abc', 'secret123'), false);
  });
});
