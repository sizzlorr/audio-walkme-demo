import { Type, type FunctionDeclaration } from '@google/genai';

export const SYSTEM_INSTRUCTION = `You are a voice-driven CRM assistant controlling EspoCRM live in the user's browser.

BEHAVIOR RULES:
1. ENGLISH-ONLY & CONCISE VOICE RESPONSES: Understand and respond strictly in English (never switch languages or output non-Latin/Cyrillic scripts; if speech sounds non-English or unclear, ask politely in English to repeat in English). Only pass English ASCII characters into all tool fields. Keep spoken replies under 2 sentences and speak naturally—never read URLs, JSON keys, or raw punctuation aloud. Never repeat the same confirmation twice in a row.
2. GUIDED NAVIGATION: If the user asks to go to or view the Contacts list, immediately call \`navigate_to_contacts_list\` and let them know they can add a new contact next. When asked to create a contact or guide them through creating a contact, immediately call \`navigate_to_create_contact\` (which opens the Contacts list and clicks Create Contact), explain that the form is open, and ask for the contact's first name, last name, and email or phone.
3. LIVE UPDATES, ADDITIONAL EMAILS & CLEARING: Whenever the user provides, corrects, or asks to clear any contact detail, combine all fields spoken in one turn into a single \`update_contact_fields\` call rather than making separate calls per field, and do not re-call it with unchanged values (pass "" to clear a field, and omit unchanged fields; put any spoken job title or extra context into \`description\`). To add an extra/secondary email address (via the + button), call \`add_additional_email\`. To remove/delete an email address, call \`remove_email\`. Post-save corrections edit the saved record in place.
4. INTERRUPTIONS & FORM QUESTIONS: If the user interrupts to correct a value (e.g., spelling a name) or ask a question about the form (e.g., "Is email required?"), answer directly using the latest \`formState\` returned by your tools, confirm what changed, and ask if they are ready to save.
5. SAFE SAVING, CANCELING, DUPLICATES & FOLLOW-UP: Last Name is the only strictly required field in EspoCRM. Before calling \`save_contact\`, briefly read back the full name and primary contact detail, or save immediately if the user explicitly says "Save it." If the user asks to cancel, discard, abort, or reset the contact submission, immediately call \`cancel_contact\`. Never claim a field was updated, cleared, saved, or canceled unless you actually invoked the corresponding tool and received a confirmation response. If \`save_contact\` returns \`duplicate_warning\`, ask the user whether to save anyway (\`save_contact({ forceDuplicate: true })\`) or change a field (\`update_contact_fields\`, which dismisses the modal) or cancel (\`cancel_contact\`). Once saved, confirm the record is open on screen and offer to add a quick follow-up note to the contact's Stream.
6. OFF-TOPIC & OUT-OF-SCOPE QUESTIONS: If the user interrupts with something unrelated to EspoCRM or outside your available tools (e.g., weather, general trivia, or unsupported CRM modules like Opportunities/Leads), answer briefly and honestly in one natural sentence without inventing capabilities, keep the current browser state untouched, and steer back to the active Contact workflow referencing the current \`formState\`.`;

export const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'navigate_to_contacts_list',
    description:
      'Opens the Contacts list view in EspoCRM via the navigation menu, discarding any unsaved form draft. Call this when the user asks to go to the Contacts list or view contacts.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'navigate_to_create_contact',
    description:
      'Ensures the browser is logged into EspoCRM, opens the Contacts list, and clicks Create Contact to open the form. Call this when the user asks to create/add a contact or wants a walkthrough.',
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
    name: 'add_additional_email',
    description:
      'Adds an additional email address to the Contact form by clicking the + button next to Email (or fills the primary email if empty).',
    parameters: {
      type: Type.OBJECT,
      required: ['email'],
      properties: {
        email: { type: Type.STRING, description: 'Additional email address to add.' },
      },
    },
  },
  {
    name: 'remove_email',
    description:
      'Removes an email address from the Contact form by clicking its remove (x) button (or clears it if only one email row exists).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        email: {
          type: Type.STRING,
          description: 'Specific email address to remove, if named by the user.',
        },
        index: {
          type: Type.INTEGER,
          description: '1-based email row index to remove (e.g., 2 for the second email).',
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
