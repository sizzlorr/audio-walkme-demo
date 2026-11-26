import { PlaywrightCrmController, closeSharedBrowser } from '../src/crm/browser.js';

async function runSmoke(): Promise<void> {
  const suffix = Date.now().toString(36);
  const crm = new PlaywrightCrmController({
    headless: process.env.HEADLESS !== 'false',
  });
  let screencastFrames = 0;

  try {
    await crm.startScreencast(() => {
      screencastFrames += 1;
    });

    // Verify two-step Contacts list -> Create Contact flow, then cancel flow.
    const listNav = await crm.ensureContactsListView();
    if (listNav.currentView !== 'Contact/list') {
      throw new Error(`Expected Contact/list, got: ${listNav.currentView}`);
    }

    await crm.ensureCreateContactView();
    await crm.updateFields({ firstName: 'CancelSmoke' });
    const cancelled = await crm.cancelContact();
    if (cancelled.status !== 'cancelled' || cancelled.formState.firstName !== '') {
      throw new Error(`Unexpected cancel outcome: ${JSON.stringify(cancelled)}`);
    }

    const nav = await crm.ensureCreateContactView();
    const updated = await crm.updateFields({
      firstName: 'SmokeTest',
      lastName: `Walker${suffix}`,
      email: `smoke.${suffix}@example.com`,
      phone: '415-555-0192',
      description: 'QA Verification - PlaywrightCrmController smoke test',
    });

    // Verify adding an additional email via '+' and removing it via 'x'.
    const extraEmail = `alt.${suffix}@example.com`;
    const addedEmail = await crm.addAdditionalEmail(extraEmail);
    if (
      addedEmail.emails.length !== 2 ||
      addedEmail.formState.additionalEmails[0] !== extraEmail
    ) {
      throw new Error(`Expected 2 emails after addAdditionalEmail, got: ${JSON.stringify(addedEmail)}`);
    }

    const removedEmail = await crm.removeEmail({ email: extraEmail });
    if (
      removedEmail.status !== 'removed' ||
      removedEmail.emails.length !== 1 ||
      removedEmail.formState.additionalEmails.length !== 0
    ) {
      throw new Error(`Expected 1 email after removeEmail, got: ${JSON.stringify(removedEmail)}`);
    }

    let saved = await crm.saveContact(false);
    if (saved.status === 'duplicate_warning') {
      saved = await crm.saveContact(true);
    }
    if (saved.status !== 'saved') {
      throw new Error(`Unexpected save status: ${JSON.stringify(saved)}`);
    }

    const posted = await crm.addStreamNote(`Controller smoke note ${suffix}`);
    if (screencastFrames === 0) {
      throw new Error('Expected at least 1 CDP screencast frame.');
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          contactsListView: listNav.currentView,
          cancelledCleanly: cancelled.status === 'cancelled',
          additionalEmailVerified: true,
          initialView: nav.currentView,
          updatedKeys: updated.updatedKeys,
          savedUrl: saved.recordUrl,
          savedContact: saved.savedContact,
          streamPosted: posted.status === 'posted',
          screencastFrames,
        },
        null,
        2,
      ),
    );
  } finally {
    await crm.dispose();
    await closeSharedBrowser();
  }
}

runSmoke().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
