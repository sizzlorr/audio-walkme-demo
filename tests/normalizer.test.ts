import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeContactFields,
  normalizeEmail,
  normalizeName,
  normalizePhone,
  normalizePhoneType,
  normalizeSalutation,
} from '../src/crm/normalizer.js';

describe('normalizeEmail', () => {
  it('converts spoken email tokens and strips whitespace', () => {
    assert.equal(normalizeEmail('Sarah at acme dot io'), 'sarah@acme.io');
    assert.equal(
      normalizeEmail('john underscore doe dash 1 at sub dot example dot com'),
      'john_doe-1@sub.example.com',
    );
    assert.equal(normalizeEmail('jane hyphen smith at sign corp dot org'), 'jane-smith@corp.org');
  });

  it('leaves already-valid emails untouched except trim/lowercase', () => {
    assert.equal(normalizeEmail('  Sarah.At@Acme.IO  '), 'sarah.at@acme.io');
    assert.equal(normalizeEmail('pat@dot.com'), 'pat@dot.com');
  });

  it('is idempotent and preserves empty string', () => {
    assert.equal(normalizeEmail(''), '');
    assert.equal(normalizeEmail('   '), '');
    const once = normalizeEmail('Alex at mail dot net');
    assert.equal(normalizeEmail(once), once);
  });
});

describe('normalizeName', () => {
  it('collapses 3+ consecutive single-letter spelled tokens', () => {
    assert.equal(normalizeName('J-E-N-K-I-N-S-O-N'), 'Jenkinson');
    assert.equal(normalizeName('J e n k i n s o n'), 'Jenkinson');
    assert.equal(normalizeName('Sarah J e n k i n s o n'), 'Sarah Jenkinson');
  });

  it('preserves hyphenated names, apostrophes, and 1-2 letter initials', () => {
    assert.equal(normalizeName('Jean-Luc'), 'Jean-Luc');
    assert.equal(normalizeName("O'Connor"), "O'Connor");
    assert.equal(normalizeName('J R'), 'J R');
    assert.equal(normalizeName('A-B'), 'A-B');
    assert.equal(normalizeName('McDonald'), 'McDonald');
  });

  it('is idempotent and preserves empty string', () => {
    assert.equal(normalizeName(''), '');
    const once = normalizeName('S-M-I-T-H');
    assert.equal(normalizeName(once), once);
  });
});

describe('normalizePhone', () => {
  it('formats 7-digit, 10-digit, international, and extension numbers', () => {
    assert.equal(normalizePhone('555 0192'), '555-0192');
    assert.equal(normalizePhone('(415) 555-0192'), '415-555-0192');
    assert.equal(normalizePhone('plus one 415 555 0192'), '+14155550192');
    assert.equal(normalizePhone('area code four one five five five five zero one nine two'), '415-555-0192');
    assert.equal(normalizePhone('415-555-0192 extension 42'), '415-555-0192 ext 42');
  });

  it('is idempotent and preserves empty string', () => {
    assert.equal(normalizePhone(''), '');
    assert.equal(normalizePhone('   '), '');
    for (const sample of ['555-0192', '415-555-0192', '+14155550192', '415-555-0192 ext 42']) {
      assert.equal(normalizePhone(normalizePhone(sample)), sample);
    }
  });
});

describe('normalizeSalutation', () => {
  it('normalizes spoken prefixes idempotently and preserves empty string', () => {
    assert.equal(normalizeSalutation('dr'), 'Dr.');
    assert.equal(normalizeSalutation('Doctor'), 'Dr.');
    assert.equal(normalizeSalutation('mister'), 'Mr.');
    assert.equal(normalizeSalutation('ms.'), 'Ms.');
    assert.equal(normalizeSalutation('Mrs'), 'Mrs.');
    assert.equal(normalizeSalutation(''), '');
    assert.equal(normalizeSalutation(normalizeSalutation('Dr.')), 'Dr.');
  });
});

describe('normalizePhoneType', () => {
  it('normalizes spoken phone types idempotently and preserves empty string', () => {
    assert.equal(normalizePhoneType('work'), 'Office');
    assert.equal(normalizePhoneType('Business'), 'Office');
    assert.equal(normalizePhoneType('cell phone'), 'Mobile');
    assert.equal(normalizePhoneType('personal'), 'Home');
    assert.equal(normalizePhoneType('fax'), 'Fax');
    assert.equal(normalizePhoneType('OTHER'), 'Other');
    assert.equal(normalizePhoneType(''), '');
    assert.equal(normalizePhoneType(normalizePhoneType('Office')), 'Office');
  });
});

describe('normalizeContactFields', () => {
  it('normalizes provided fields and preserves explicit empty strings for clearing', () => {
    assert.deepEqual(
      normalizeContactFields({
        salutationName: 'doctor',
        firstName: 'Jean-Luc',
        lastName: 'P-I-C-A-R-D',
        email: 'picard at starfleet dot org',
        phone: '415 555 0192',
        phoneType: 'work',
        description: '',
      }),
      {
        salutationName: 'Dr.',
        firstName: 'Jean-Luc',
        lastName: 'Picard',
        email: 'picard@starfleet.org',
        phone: '415-555-0192',
        phoneType: 'Office',
        description: '',
      },
    );
  });
});
