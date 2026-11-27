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
      salutationName: 'Dr.',
      firstName: 'SmokeTest',
      lastName: `Walker${suffix}`,
      email: `smoke.${suffix}@example.com`,
      phone: '415-555-0192',
      phoneType: 'Office',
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

    // Verify phone type change, additional phone rows ('+'), type switching, and removal ('x').
    const addedPhone2 = await crm.addAdditionalPhone('415-555-0188', 'Home');
    if (
      addedPhone2.phones.length !== 2 ||
      addedPhone2.formState.additionalPhones[0]?.type !== 'Home'
    ) {
      throw new Error(`Expected 2 phones with Home type, got: ${JSON.stringify(addedPhone2)}`);
    }

    const updatedPhone2Type = await crm.setPhoneType({ index: 2, phoneType: 'Fax' });
    if (
      updatedPhone2Type.status !== 'updated' ||
      updatedPhone2Type.formState.additionalPhones[0]?.type !== 'Fax'
    ) {
      throw new Error(`Expected row 2 type Fax, got: ${JSON.stringify(updatedPhone2Type)}`);
    }

    const addedPhone3 = await crm.addAdditionalPhone('415-555-0177', 'Other');
    if (addedPhone3.phones.length !== 3) {
      throw new Error(`Expected 3 phones after adding 3rd phone, got: ${JSON.stringify(addedPhone3)}`);
    }

    const removedPhone3 = await crm.removePhone({ phone: '415-555-0177' });
    if (
      removedPhone3.status !== 'removed' ||
      removedPhone3.phones.length !== 2 ||
      removedPhone3.formState.additionalPhones.length !== 1
    ) {
      throw new Error(`Expected 2 phones after removePhone, got: ${JSON.stringify(removedPhone3)}`);
    }

    // Verify browsing, closing the popup via Cancel, selecting multiple accounts via the popup modal, and unlinking one.
    const browsed = await crm.browseAccounts();
    if (browsed.status !== 'open' || browsed.availableAccounts.length < 2) {
      throw new Error(`Expected at least 2 readable accounts, got: ${JSON.stringify(browsed)}`);
    }
    const closedModal = await crm.closeAccountsModal();
    if (closedModal.status !== 'closed') {
      throw new Error(`Expected closed modal status, got: ${JSON.stringify(closedModal)}`);
    }
    const targetAccounts = browsed.availableAccounts.slice(0, 2);
    const selectedAccounts = await crm.selectAccounts(targetAccounts);
    if (
      selectedAccounts.status !== 'selected' ||
      selectedAccounts.accounts.length !== 2
    ) {
      throw new Error(`Expected 2 linked accounts, got: ${JSON.stringify(selectedAccounts)}`);
    }

    // Verify per-account Title add, change, and remove.
    const primaryAccount = targetAccounts[0]!;
    const addedTitle = await crm.setAccountTitle({ index: 1, title: 'VP Sales' });
    if (
      addedTitle.status !== 'updated' ||
      addedTitle.formState.accountTitles[primaryAccount] !== 'VP Sales'
    ) {
      throw new Error(`Expected VP Sales title on account 1, got: ${JSON.stringify(addedTitle)}`);
    }

    const changedTitle = await crm.setAccountTitle({ account: primaryAccount, title: 'CTO' });
    if (
      changedTitle.status !== 'updated' ||
      changedTitle.formState.accountTitles[primaryAccount] !== 'CTO'
    ) {
      throw new Error(`Expected CTO title on account 1, got: ${JSON.stringify(changedTitle)}`);
    }

    const addedSecondTitle = await crm.setAccountTitle({ index: 2, title: 'Advisor' });
    if (addedSecondTitle.status !== 'updated') {
      throw new Error(`Expected Advisor title on account 2, got: ${JSON.stringify(addedSecondTitle)}`);
    }
    const clearedSecondTitle = await crm.setAccountTitle({ index: 2, title: '' });
    if (
      clearedSecondTitle.status !== 'removed' ||
      clearedSecondTitle.formState.accountTitles[targetAccounts[1]!] !== undefined
    ) {
      throw new Error(`Expected removed title on account 2, got: ${JSON.stringify(clearedSecondTitle)}`);
    }

    const removedAccount = await crm.removeAccount({ index: 2 });
    if (
      removedAccount.status !== 'removed' ||
      removedAccount.accounts.length !== 1
    ) {
      throw new Error(`Expected 1 linked account after removeAccount, got: ${JSON.stringify(removedAccount)}`);
    }

    let saved = await crm.saveContact(false);
    if (saved.status === 'duplicate_warning') {
      saved = await crm.saveContact(true);
    }
    if (saved.status !== 'saved') {
      throw new Error(`Unexpected save status: ${JSON.stringify(saved)}`);
    }
    if (saved.savedContact.salutationName !== 'Dr.') {
      throw new Error(`Expected salutationName "Dr.", got: ${JSON.stringify(saved.savedContact)}`);
    }
    if (saved.savedContact.accounts.length !== 1) {
      throw new Error(`Expected 1 linked account saved, got: ${JSON.stringify(saved.savedContact)}`);
    }
    const savedAccountName = saved.savedContact.accounts[0]!;
    if (saved.savedContact.accountTitles[savedAccountName] !== 'CTO') {
      throw new Error(`Expected saved account title "CTO", got: ${JSON.stringify(saved.savedContact)}`);
    }
    if (
      saved.savedContact.phoneType !== 'Office' ||
      saved.savedContact.additionalPhones.length !== 1 ||
      saved.savedContact.additionalPhones[0]?.type !== 'Fax'
    ) {
      throw new Error(`Expected saved Office + additional Fax phone, got: ${JSON.stringify(saved.savedContact)}`);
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
          multiPhoneVerified: true,
          accountsVerified: true,
          accountsModalCloseVerified: true,
          accountTitlesVerified: true,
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
