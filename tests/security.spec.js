'use strict';
// Security tests for Northlight Studio. They only ever target our own site: BASE_URL is validated in
// playwright.config.js, and the page fixture aborts and reports any request to another origin.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('./fixtures');
const { scanRepo, scanText } = require('./secret-scan');

const ROOT = path.join(__dirname, '..');
const PAGES = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html')).sort();
const PAYLOAD = '<script>window.__xss=1</script><img src=x onerror=alert(1)>';

// Notes every dialog (alert/confirm/prompt) so a test can prove none was triggered by page content.
function watchDialogs(page) {
  const seen = [];
  page.on('dialog', (d) => { seen.push(d.message()); d.dismiss().catch(() => {}); });
  return seen;
}

// ---------------------------------------------------------------------------------------------
// a) XSS prevention
// ---------------------------------------------------------------------------------------------
test('a) XSS prevention: script-like text is shown as plain text and never executes', async ({ page }) => {
  const dialogs = watchDialogs(page);
  const noInjection = async (where) => {
    expect(await page.evaluate(() => window.__xss), `${where}: window.__xss must stay undefined`).toBeUndefined();
    expect(await page.locator('main img[src="x"]').count(), `${where}: no <img> may be created from text`).toBe(0);
    // Every <script> on the page is one of ours (has a src) or the JSON-LD data block.
    const rogue = await page.evaluate(() => [...document.scripts].filter((s) => !s.src && s.type !== 'application/ld+json').length);
    expect(rogue, `${where}: no inline script may appear`).toBe(0);
  };

  // --- website contact form (the message also says "urgent", so the alert and escalation paths render it too) ---
  await page.goto('index.html');
  await page.fill('#c-name', PAYLOAD);
  await page.fill('#c-email', 'xss.tester@example.com');
  await page.fill('#c-message', `${PAYLOAD} this is urgent`);
  await page.getByRole('button', { name: 'Send enquiry' }).click();
  await expect(page.locator('#form-success')).toContainText('Thank you');
  await expect(page.locator('#form-success')).toContainText('<script>window.__xss=1</script>'); // visible as text
  await noInjection('contact form confirmation');

  // --- the enquiry shows up in the Help Desk, the CRM and the Automation pages: all as text ---
  await page.goto('helpdesk.html');
  const enquiry = page.locator('.ticket-title', { hasText: 'Website enquiry from <script>window.__xss=1</script>' });
  await expect(enquiry).toHaveCount(1);
  await expect(page.locator('.ticket-desc', { hasText: '<img src=x onerror=alert(1)>' }).first()).toBeVisible();
  await noInjection('help desk (from contact form)');

  await page.goto('crm.html');
  await expect(page.locator('#lead-list .ticket-title', { hasText: '<script>window.__xss=1</script>' })).toHaveCount(1);
  await noInjection('CRM lead list');

  await page.goto('automation.html');
  await expect(page.locator('#outbox-list .ticket-desc', { hasText: '<img src=x onerror=alert(1)>' })).toHaveCount(1);
  await expect(page.locator('#log-list')).toContainText('<script>window.__xss=1</script>');
  await noInjection('automation outbox and log');

  // --- the Help Desk form itself ---
  await page.goto('helpdesk.html');
  await page.fill('#requester', PAYLOAD);
  await page.fill('#title', PAYLOAD);
  await page.fill('#description', PAYLOAD);
  await page.selectOption('#impact', 'low');
  await page.selectOption('#urgency', 'low');
  await page.getByRole('button', { name: 'Create ticket' }).click();
  // The ticket made from the contact form also contains the payload inside a longer title, so match the exact title.
  const mine = page.locator('.ticket', { has: page.locator('.ticket-title').getByText(PAYLOAD, { exact: true }) });
  await expect(mine).toHaveCount(1);
  await expect(mine.locator('.ticket-desc')).toHaveText(PAYLOAD); // exact text, nothing interpreted
  await expect(mine.locator('.meta')).toContainText(`Requester: ${PAYLOAD}`);
  await noInjection('help desk form');

  // after a reload the stored text is still only text
  await page.reload();
  await expect(page.locator('.ticket-title', { hasText: PAYLOAD }), 'both tickets (contact form and help desk form) survive a reload').toHaveCount(2);
  await expect(page.locator('.ticket-title').getByText(PAYLOAD, { exact: true })).toHaveCount(1);
  await noInjection('help desk after reload');

  expect(dialogs, 'no alert/confirm/prompt may be triggered by page content').toEqual([]);
});

// ---------------------------------------------------------------------------------------------
// b) Access control
// ---------------------------------------------------------------------------------------------
async function signInAs(page, user) {
  await page.fill('#ident', user.username);
  await page.fill('#pw', user.password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('#form2')).toBeVisible();
  // Read the code from the on-page authenticator panel, like a person with a phone would.
  await page.selectOption('#authUser', { label: `${user.name} (${user.group})` });
  await page.waitForFunction((id) => document.getElementById('code').dataset.uid === id, `u-${user.username}`);
  const code = ((await page.locator('#code').textContent()) || '').replace(/\s/g, '');
  expect(code).toMatch(/^\d{6}$/);
  await page.fill('#otp', code);
  await page.locator('#form2').getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#who')).toContainText(user.name);
}

test('b) Access control: a Sales user cannot see or use the IT Admin section', async ({ page }) => {
  await page.goto('staff.html');
  await expect(page.locator('#adminLocked')).toBeVisible();
  await expect(page.locator('#adminBody')).toBeHidden();

  // The demo accounts come from the page itself, so no password is written in this test file.
  const logins = await page.evaluate(() => window.Staff.demoLogins());
  const sales = logins.find((l) => l.group === 'Sales');
  const it = logins.find((l) => l.group === 'IT');
  expect(sales && it, 'the demo data has a Sales and an IT user').toBeTruthy();

  await signInAs(page, sales);
  await expect(page.locator('#access')).toContainText('not in the IT group');
  await expect(page.locator('#adminBody')).toBeHidden();
  await expect(page.locator('#adminLocked')).toBeVisible();
  await expect(page.locator('#adminLocked')).toContainText('Restricted to the IT group');
  expect(await page.locator('#dir tr').count(), 'no staff directory rows are rendered for a Sales user').toBe(0);
  expect(await page.getByRole('button', { name: /Mark as leaver/ }).count()).toBe(0);

  // Even if someone un-hides the section with DevTools, there is nothing in it and the actions refuse.
  await page.evaluate(() => { document.getElementById('adminBody').hidden = false; });
  expect(await page.locator('#dir tr').count(), 'un-hiding the section reveals no admin data').toBe(0);
  const salesId = `u-${sales.username}`;
  const attempts = await page.evaluate(async (id) => ({
    add: await window.Staff.addJoiner(id, { name: 'Mallory Test', group: 'IT', role: 'Admin' }),
    leaver: window.Staff.markLeaver(id, 'u-sam.reyes'),
    reactivate: window.Staff.reactivate(id, 'u-sam.reyes'),
    csv: await window.Staff.importCsv(id, 'name,email,group,role\nMal Lory,mal@example.com,IT,Admin'),
  }), salesId);
  for (const [name, r] of Object.entries(attempts)) expect(r.ok, `${name} must be refused for a Sales user`).toBe(false);
  expect(await page.evaluate(() => window.Staff.getUsers().length), 'no user was added').toBe(6);
  expect(await page.evaluate(() => window.Staff.getUsers().every((u) => u.status === 'active')), 'nobody was made a leaver').toBe(true);

  // The restriction survives a reload (the session is kept, the role is re-checked).
  await page.reload();
  await expect(page.locator('#who')).toContainText(sales.name);
  await expect(page.locator('#adminBody')).toBeHidden();

  // Positive control: the same page does open for an IT user, so this test is not passing vacuously.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signInAs(page, it);
  await expect(page.locator('#adminBody')).toBeVisible();
  expect(await page.locator('#dir tr').count()).toBe(6);
});

// ---------------------------------------------------------------------------------------------
// c) Input validation
// ---------------------------------------------------------------------------------------------
test('c) Input validation: empty required forms show clear error messages and save nothing', async ({ page }) => {
  // --- contact form on index.html ---
  await page.goto('index.html');
  await page.getByRole('button', { name: 'Send enquiry' }).click();
  await expect(page.locator('#c-name-error')).toHaveText('Enter your name.');
  await expect(page.locator('#c-email-error')).toHaveText('Enter your email address.');
  await expect(page.locator('#c-message-error')).toHaveText('Enter a message.');
  for (const f of ['name', 'email', 'message']) await expect(page.locator(`#c-${f}`)).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#c-name')).toBeFocused(); // focus goes to the first problem
  await expect(page.locator('#form-success')).toBeEmpty();

  // wrong values give specific messages too
  await page.fill('#c-name', '   ');
  await page.fill('#c-email', 'not-an-email');
  await page.fill('#c-message', 'too short');
  await page.getByRole('button', { name: 'Send enquiry' }).click();
  await expect(page.locator('#c-name-error')).toHaveText('Enter your name.');
  await expect(page.locator('#c-email-error')).toContainText('valid email address');
  await expect(page.locator('#c-message-error')).toContainText('at least 10 characters');

  // an error clears as soon as the person starts fixing it
  await page.fill('#c-name', 'Valid Name');
  await expect(page.locator('#c-name-error')).toBeEmpty();

  // nothing was created by the failed submissions
  const stored = await page.evaluate(() => ({ help: localStorage.getItem('helpdesk.tickets.v1'), crm: localStorage.getItem('crm.data.v1'), log: localStorage.getItem('automation.log.v1') }));
  expect(stored).toEqual({ help: null, crm: null, log: null });

  // --- help desk form ---
  await page.goto('helpdesk.html');
  const before = await page.locator('#ticket-list > li').count();
  expect(before).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Create ticket' }).click();
  await expect(page.locator('#requester-error')).toHaveText('Enter the requester name.');
  await expect(page.locator('#title-error')).toHaveText('Enter a short issue title.');
  await expect(page.locator('#description-error')).toHaveText('Describe the issue.');
  await expect(page.locator('#impact-error')).toHaveText('Select an impact.');
  await expect(page.locator('#urgency-error')).toHaveText('Select an urgency.');
  for (const f of ['requester', 'title', 'description', 'impact', 'urgency']) await expect(page.locator(`#${f}`)).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#requester')).toBeFocused();
  expect(await page.locator('#ticket-list > li').count(), 'no ticket is created from an empty form').toBe(before);

  // whitespace-only text is not accepted either
  await page.fill('#requester', '   ');
  await page.fill('#title', '   ');
  await page.fill('#description', '   ');
  await page.getByRole('button', { name: 'Create ticket' }).click();
  await expect(page.locator('#requester-error')).toHaveText('Enter the requester name.');
  expect(await page.locator('#ticket-list > li').count()).toBe(before);
});

// ---------------------------------------------------------------------------------------------
// d) Security headers (Content-Security-Policy meta tag on every page)
// ---------------------------------------------------------------------------------------------
test('d) Security headers: every HTML page has a strict Content-Security-Policy meta tag', async ({ page }) => {
  expect(PAGES, 'all six site pages exist').toEqual(expect.arrayContaining(['index.html', 'helpdesk.html', 'staff.html', 'troubleshoot.html', 'crm.html', 'automation.html']));
  const violations = [];
  page.on('console', (m) => { if (/content security policy/i.test(m.text())) violations.push(`${page.url()}: ${m.text()}`); });
  page.on('pageerror', (e) => violations.push(`${page.url()}: page error ${e.message}`));

  for (const file of PAGES) {
    await page.goto(file);
    const tag = page.locator('head meta[http-equiv="Content-Security-Policy"]');
    await expect(tag, `${file} needs exactly one CSP meta tag`).toHaveCount(1);
    const csp = (await tag.getAttribute('content')) || '';
    const directive = (name) => (csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(`${name} `)) || '');
    for (const need of ["default-src 'self'", "script-src 'self'", "style-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "connect-src 'self'"]) {
      expect(csp, `${file} CSP must contain ${need}`).toContain(need);
    }
    expect(csp, `${file}: no unsafe-inline`).not.toMatch(/unsafe-inline/);
    expect(csp, `${file}: no unsafe-eval`).not.toMatch(/unsafe-eval/);
    expect(directive('script-src'), `${file}: scripts only from our own origin`).toBe("script-src 'self'");
    expect(csp, `${file}: no wildcard or external sources`).not.toMatch(/\*|https?:/);
    // the tag must come before any script or stylesheet, so it protects everything after it
    const order = await page.evaluate(() => {
      const all = [...document.head.children];
      const meta = all.findIndex((e) => e.matches('meta[http-equiv="Content-Security-Policy"]'));
      const firstLoader = all.findIndex((e) => e.matches('script, link[rel="stylesheet"]'));
      return { meta, firstLoader };
    });
    expect(order.firstLoader === -1 || order.meta < order.firstLoader, `${file}: CSP meta must precede scripts and styles`).toBe(true);
  }
  expect(violations, 'normal page loads must not trigger CSP violations or script errors').toEqual([]);

  // The policy is actually enforced by the browser, not just present.
  await page.goto('index.html');
  const enforced = await page.evaluate(async () => {
    const s = document.createElement('script');
    s.textContent = 'window.__inlineRan = 1';
    document.head.appendChild(s);
    document.body.insertAdjacentHTML('beforeend', '<img src="/__missing__.png" onerror="window.__handlerRan = 1">');
    await new Promise((r) => setTimeout(r, 300));
    return { inlineScript: window.__inlineRan === 1, inlineHandler: window.__handlerRan === 1 };
  });
  expect(enforced, 'inline scripts and inline event handlers must be blocked by the CSP').toEqual({ inlineScript: false, inlineHandler: false });
});

// ---------------------------------------------------------------------------------------------
// e) Secret scanning
// ---------------------------------------------------------------------------------------------
test('e) Secret scanning: no plain-text passwords, API keys or private tokens are committed', async () => {
  // First prove the scanner works: secrets built at run time (so this file is not itself a secret).
  const planted = {
    'aws-access-key': `key = ${'AKIA'}${'IOSFODNN7EXAMPLE'}`,
    'github-token': `token ${'ghp_'}${'a1B2c3D4'.repeat(5)}`,
    'private-key': `${'-----BEGIN RSA '}${'PRIVATE KEY-----'}`,
    'hardcoded-credential': `const password = "${'Correct-Horse-9'}";`,
    'url-credentials': ['https://admin', ':', 'S3cretPass', '@example.org/x'].join(''),
    'bearer-token': `Authorization: Bearer ${'abcdefghijklmnopqrstuvwx'}`,
  };
  for (const [rule, text] of Object.entries(planted)) {
    expect(scanText(text, 'notes.txt').map((f) => f.rule), `the scanner must detect a planted ${rule}`).toContain(rule);
  }
  expect(scanText('const x = 1; // nothing secret here', 'a.js')).toEqual([]);

  // Then scan every tracked file (plus new files about to be committed).
  const { files, scanned, findings } = scanRepo(ROOT);
  expect(files.length, 'the scan must cover the repository').toBeGreaterThan(30);
  expect(scanned).toBeGreaterThan(30);
  const report = findings.map((f) => `${f.file}:${f.line} [${f.rule}] ${f.hint}`).join('\n');
  expect(findings, `possible secrets found:\n${report}`).toEqual([]);
  // Files that must never be committed.
  expect(files.filter((f) => /(^|\/)\.env(\.|$)/.test(f) || /\.(pem|pfx|p12)$/.test(f)), 'no key or .env files').toEqual([]);
  expect(files.some((f) => f.startsWith('node_modules/')), 'node_modules must not be tracked').toBe(false);
});
