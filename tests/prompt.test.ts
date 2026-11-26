import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CONTACT_FIELD_KEYS } from '../src/types.js';
import { SYSTEM_INSTRUCTION, TOOL_DECLARATIONS } from '../src/voice/prompt.js';

describe('prompt & tool declarations', () => {
  it('declares all 8 expected CRM tools', () => {
    assert.deepEqual(
      TOOL_DECLARATIONS.map((t) => t.name),
      [
        'navigate_to_contacts_list',
        'navigate_to_create_contact',
        'update_contact_fields',
        'add_additional_email',
        'remove_email',
        'save_contact',
        'cancel_contact',
        'add_stream_note',
      ],
    );
  });

  it('aligns update_contact_fields properties strictly with CONTACT_FIELD_KEYS', () => {
    const updateTool = TOOL_DECLARATIONS.find((t) => t.name === 'update_contact_fields');
    assert.ok(updateTool?.parameters?.properties);
    assert.deepEqual(Object.keys(updateTool.parameters.properties), [...CONTACT_FIELD_KEYS]);
  });

  it('marks note as required on add_stream_note and includes all 6 behavior rules', () => {
    const streamTool = TOOL_DECLARATIONS.find((t) => t.name === 'add_stream_note');
    assert.deepEqual(streamTool?.parameters?.required, ['note']);
    for (const rulePrefix of ['1.', '2.', '3.', '4.', '5.', '6.']) {
      assert.ok(SYSTEM_INSTRUCTION.includes(rulePrefix));
    }
  });
});
