import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isAllowedEspoUrl,
  isAllowedWsOrigin,
  isValidBasicAuth,
  sanitizeEnglishPunctuation,
  validateAddEmailArgs,
  validateAddStreamNoteArgs,
  validateClientWsMessage,
  validateRemoveEmailArgs,
  validateSaveContactArgs,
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
