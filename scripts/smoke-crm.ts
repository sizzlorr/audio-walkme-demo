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

    // Verify cancel flow first: fill a field, cancel, and ensure form exits cleanly.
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
          cancelledCleanly: cancelled.status === 'cancelled',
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
