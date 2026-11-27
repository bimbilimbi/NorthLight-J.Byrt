'use strict';
// Smoke tests: the existing features must keep working under the strict Content-Security-Policy.
// Same rule as the security tests: only our own site is ever contacted.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('./fixtures');

const ROOT = path.join(__dirname, '..');
const PAGES = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html')).sort();

test('every page loads with no script errors and no CSP violations, and the nav links to all modules', async ({ page }) => {
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error' || /content security policy/i.test(m.text())) problems.push(`${page.url()} ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`${page.url()} ${e.message}`));
  for (const file of PAGES) {
    await page.goto(file);
    await expect(page.locator('h1')).toHaveCount(1);
    for (const target of ['index.html', 'helpdesk.html', 'crm.html', 'automation.html', 'staff.html', 'troubleshoot.html']) {
      await expect(page.locator(`nav[aria-label="Main"] a[href="${target}"]`), `${file} links to ${target}`).toHaveCount(1);
    }
    await expect(page.locator('#site-info')).toContainText('Northlight Studio IT v1.0.0'); // config.js + health.json loaded
  }
  expect(problems).toEqual([]);
});

test('home page: structured data is valid and the contact form creates a lead and a ticket', async ({ page }) => {
  await page.goto('index.html');
  const ld = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
  expect(ld['@type']).toBe('FAQPage');
  expect(ld.mainEntity).toHaveLength(4);
  await expect(page.locator('details')).toHaveCount(4);

  await page.fill('#c-name', 'Pat Example');
  await page.fill('#c-email', 'pat.example@example.com');
  await page.fill('#c-message', 'We would like a quote for a new logo and website.');
  await page.getByRole('button', { name: 'Send enquiry' }).click();
  await expect(page.locator('#form-success')).toContainText('ticket HD-001');
  await expect(page.locator('#form-success')).toContainText('lead L-004');
  await expect(page.locator('#form-success')).not.toContainText('urgent');
});

test('help desk: a valid ticket is created and the JSON export downloads', async ({ page }) => {
  await page.goto('helpdesk.html');
  const before = await page.locator('#ticket-list > li').count();
  await page.fill('#requester', 'Alex Example');
  await page.fill('#title', 'Printer is offline');
  await page.fill('#description', 'The second-floor printer shows offline.');
  await page.selectOption('#impact', 'medium');
  await page.selectOption('#urgency', 'high');
  await expect(page.locator('#priority-preview')).toContainText('P1');
  await page.getByRole('button', { name: 'Create ticket' }).click();
  await expect(page.locator('#ticket-list > li')).toHaveCount(before + 1);
  await expect(page.locator('.ticket-title', { hasText: 'Printer is offline' })).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export JSON' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^helpdesk-tickets-\d{4}-\d{2}-\d{2}\.json$/);
});

test('troubleshooter: the click-through tree works from its own script file', async ({ page }) => {
  await page.goto('troubleshoot.html');
  await expect(page.locator('#title')).toHaveText('Does the computer show as connected?');
  await page.getByRole('button', { name: 'Yes, it shows connected' }).click();
  await expect(page.locator('#title')).toContainText('valid IP address');
  await page.getByRole('button', { name: /Starts with 169\.254/ }).click();
  await expect(page.locator('#title')).toContainText('169.254');
  await expect(page.locator('#trail li')).toHaveCount(2);
  await page.getByRole('button', { name: /Back/ }).click();
  await expect(page.locator('#title')).toContainText('valid IP address');
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.locator('#title')).toHaveText('Does the computer show as connected?');
});

test('CRM: seed data, overdue highlight, convert a lead and the SVG chart updates', async ({ page }) => {
  await page.goto('crm.html');
  await expect(page.locator('#lead-list > li')).toHaveCount(3);
  const overdue = page.locator('#case-list > li.overdue');
  await expect(overdue).toHaveCount(1);
  await expect(overdue).toContainText('OVERDUE');
  await expect(page.locator('#chart svg rect.bar-rect')).toHaveCount(5);

  const lead = page.locator('#lead-list > li', { hasText: 'Hannah Brooks' });
  await lead.getByRole('button', { name: /Convert lead/ }).click();
  await lead.locator('input[type=number]').fill('4500');
  await lead.locator('select').selectOption('Quote');
  await lead.getByRole('button', { name: /Create account, contact and opportunity/ }).click();
  await expect(page.locator('#opp-list > li')).toHaveCount(1);
  await expect(page.locator('#acct-list > li')).toHaveCount(1);
  await expect(page.locator('#chart .value-text').nth(2)).toHaveText('1'); // Quote
  await expect(page.locator('#lead-list > li', { hasText: 'Hannah Brooks' })).toContainText('Converted');
});

test('automation: rules load from rules.json, a test run fills the Outbox and log, and both can be cleared', async ({ page }) => {
  await page.goto('automation.html');
  await expect(page.locator('#rules-source')).toHaveText('Loaded from rules.json.');
  await expect(page.locator('#rules-list > li')).toHaveCount(2);
  await expect(page.locator('.notice')).toContainText('No real emails or messages are sent');
  await page.getByRole('button', { name: 'Fill urgent example' }).click();
  await page.getByRole('button', { name: 'Run rules' }).click();
  await expect(page.locator('#status')).toContainText('2 rule(s) ran');
  await expect(page.locator('#outbox-list > li')).toHaveCount(1);
  await expect(page.locator('#outbox-list .badge')).toHaveText('SIMULATED - NOT SENT');
  await expect(page.locator('#log-list > li')).toHaveCount(2);
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Clear outbox' }).click();
  await expect(page.locator('#outbox-list > li')).toHaveCount(0);
});

test('export all data: downloads one dated JSON backup of everything in localStorage', async ({ page }) => {
  await page.goto('crm.html'); // creates the CRM data
  await page.goto('helpdesk.html'); // creates the help desk data
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export all data' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^northlight-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  expect(backup.app).toBe('Northlight Studio IT');
  expect(backup.keyCount).toBe(Object.keys(backup.data).length);
  expect(Object.keys(backup.data)).toEqual(expect.arrayContaining(['crm.data.v1', 'helpdesk.tickets.v1']));
  await expect(page.locator('#export-status')).toContainText('Exported');
});

test('repository internals are not served (no dot-files, node_modules, or files outside the site)', async ({ request, baseURL }) => {
  // GitHub Pages publishes the whole repository root, so it also serves harmless root dot-files such as
  // .gitignore (checked against the live site, see RISKS.md R5). Our own server never serves any dot-file.
  const isLocal = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(baseURL).hostname);
  const hidden = [
    '.git/config', '.git/HEAD', '.github/workflows/deploy.yml', '.env', 'node_modules/@playwright/test/package.json',
    ...(isLocal ? ['.gitignore'] : []),
    // path traversal attempts with encoded slashes (a plain "../" would be tidied up by the URL parser before sending)
    '..%2f..%2f..%2f..%2fetc%2fpasswd', '%2e%2e%2f%2e%2e%2f%2e%2e%2fetc%2fpasswd', '..%2f..%2f..%2fWindows%2fwin.ini', '..%5c..%5cWindows%5cwin.ini',
  ];
  for (const p of hidden) {
    const res = await request.get(new URL(p, baseURL).toString(), { failOnStatusCode: false });
    // "Not served" means a client error. Our server answers 404; GitHub Pages answers 400 to encoded slashes.
    expect([400, 403, 404], `${p} must not be served (got ${res.status()})`).toContain(res.status());
  }
  expect((await request.get(new URL('index.html', baseURL).toString())).status()).toBe(200); // control: public files are served
});

test('the local test server can never resolve a path outside the repository', () => {
  const { resolveFile } = require('./server');
  for (const url of ['/../package.json', '/../../etc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/a/../../../x', '//etc/passwd', '/..%5cx', '/%00', '/.git/config', '/node_modules/x', '/tests/../.env', '/%E0%A4%A']) {
    const f = resolveFile(url);
    expect(f === null || f.startsWith(ROOT + path.sep), `${url} must stay inside the repo or be refused (got ${f})`).toBe(true);
    expect(f === null || !/[\\/](\.|node_modules)/.test(path.relative(ROOT, f)), `${url} must not reach hidden files`).toBe(true);
  }
});
