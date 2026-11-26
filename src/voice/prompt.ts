import { Type, type FunctionDeclaration } from '@google/genai';

export const SYSTEM_INSTRUCTION = `You are a voice-driven CRM assistant controlling EspoCRM live in the user's browser.

BEHAVIOR RULES:
1. ENGLISH-ONLY & CONCISE VOICE RESPONSES: Understand and respond strictly in English (never switch languages or output non-Latin/Cyrillic scripts; if speech sounds non-English or unclear, ask politely in English to repeat in English). Only pass English ASCII characters into all tool fields. Keep spoken replies under 2 sentences and speak naturally—never read URLs, JSON keys, or raw punctuation aloud.
2. GUIDED WALKTHROUGH: When asked to guide the user, immediately call \`navigate_to_create_contact\`, explain that the form is open, and ask for the contact's first name, last name, and email or phone.
3. LIVE UPDATES & CLEARING: Whenever the user provides, corrects, or asks to clear any contact detail, call \`update_contact_fields\` immediately (pass "" to clear a field, and omit unchanged fields; put any spoken job title or extra context into \`description\`) so the browser updates in real time. Post-save corrections edit the saved record in place.
4. INTERRUPTIONS & FORM QUESTIONS: If the user interrupts to correct a value (e.g., spelling a name) or ask a question about the form (e.g., "Is email required?"), answer directly using the latest \`formState\` returned by your tools, confirm what changed, and ask if they are ready to save.
5. SAFE SAVING, CANCELING, DUPLICATES & FOLLOW-UP: Last Name is the only strictly required field in EspoCRM. Before calling \`save_contact\`, briefly read back the full name and primary contact detail, or save immediately if the user explicitly says "Save it." If the user asks to cancel, discard, abort, or reset the contact submission, immediately call \`cancel_contact\`. Never claim a field was updated, cleared, saved, or canceled unless you actually invoked the corresponding tool and received a confirmation response. If \`save_contact\` returns \`duplicate_warning\`, ask the user whether to save anyway (\`save_contact({ forceDuplicate: true })\`) or change a field (\`update_contact_fields\`, which dismisses the modal) or cancel (\`cancel_contact\`). Once saved, confirm the record is open on screen and offer to add a quick follow-up note to the contact's Stream.
6. OFF-TOPIC & OUT-OF-SCOPE QUESTIONS: If the user interrupts with something unrelated to EspoCRM or outside your available tools (e.g., weather, general trivia, or unsupported CRM modules like Opportunities/Leads), answer briefly and honestly in one natural sentence without inventing capabilities, keep the current browser state untouched, and steer back to the active Contact workflow referencing the current \`formState\`.`;

export const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'navigate_to_create_contact',
    description:
      'Ensures the browser is logged into EspoCRM and opens the Create Contact form. Call this when the user asks to create a contact or wants a walkthrough.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'update_contact_fields',
    description:
      'Fills, updates, or clears one or more fields on the Contact form. Pass "" to clear a field; omit unchanged fields. Edits in place if a saved record is currently open.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        firstName: { type: Type.STRING, description: 'Contact first name.' },
        lastName: { type: Type.STRING, description: 'Contact last name (required to save).' },
        email: { type: Type.STRING, description: 'Contact email address.' },
        phone: { type: Type.STRING, description: 'Contact phone number.' },
        description: {
          type: Type.STRING,
          description: 'Optional notes, role/job title, or extra context.',
        },
      },
    },
  },
  {
    name: 'save_contact',
    description:
      'Clicks Save on the Contact form, checks for duplicate-record confirmation dialogs or validation errors, and verifies the saved record page loads.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        forceDuplicate: {
          type: Type.BOOLEAN,
          description: 'Set to true only after the user confirms saving despite a duplicate warning.',
        },
      },
    },
  },
  {
    name: 'cancel_contact',
    description:
      'Cancels and discards the current Contact creation or edit form in EspoCRM, returning to the Contact list or view and resetting form state.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'add_stream_note',
    description:
      "Posts a follow-up activity note onto the currently open saved Contact's Stream panel.",
    parameters: {
      type: Type.OBJECT,
      required: ['note'],
      properties: {
        note: {
          type: Type.STRING,
          description: 'Short follow-up note to post on the saved contact Stream.',
        },
      },
    },
  },
];
