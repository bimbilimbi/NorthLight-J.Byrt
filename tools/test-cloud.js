'use strict';
// Tests for Module 7: the cloud governance checker (including real exit codes), northlight.cloud.json,
// health.json, config.js consistency, the export-all-data backup builder and the CI/CD gate.
// Run: node tools/test-cloud.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const cloud = require('./check-cloud.js');
const config = require('../config.js');
const site = require('../site.js');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SPEC = JSON.parse(read('northlight.cloud.json'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const tags = () => ({ owner: 'northlight-it', env: 'prod', 'cost-center': 'cc-1001' });
const find = (spec, type) => spec.resources.find((r) => r.type === type);
const errorsOf = (spec, type) => cloud.check(spec).resources.find((r) => r.type === type).errors;

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// ---------- northlight.cloud.json and the checker ----------

test('the real northlight.cloud.json passes: 3 resources with the required tags and valid names', () => {
  const r = cloud.check(SPEC);
  assert.equal(r.errorCount, 0);
  assert.deepEqual(SPEC.resources.map((x) => [x.type, x.name]),
    [['resourceGroup', 'rg-northlight-prod'], ['webApp', 'app-northlight-prod'], ['storageAccount', 'stnorthlightprod']]);
  for (const res of SPEC.resources) assert.deepEqual(Object.keys(res.tags).sort(), ['cost-center', 'env', 'owner']);
});

test('missing tag: each required tag is reported by name', () => {
  for (const t of cloud.REQUIRED_TAGS) {
    const s = clone(SPEC);
    delete find(s, 'webApp').tags[t];
    assert.deepEqual(errorsOf(s, 'webApp'), [`missing required tag "${t}"`]);
    assert.equal(cloud.check(s).errorCount, 1);
  }
});

test('missing tags object, null tags and tags given as a list are all rejected', () => {
  for (const bad of [undefined, null, [], 'owner=x']) {
    const s = clone(SPEC);
    if (bad === undefined) delete find(s, 'storageAccount').tags; else find(s, 'storageAccount').tags = bad;
    assert.match(errorsOf(s, 'storageAccount')[0], /has no tags/);
  }
});

test('empty tag values are rejected: empty string, spaces only, and non-text values', () => {
  for (const [v, re] of [['', /tag "owner" is empty/], ['   ', /tag "owner" is empty/], [null, /must be a text value/], [5, /must be a text value/], [true, /must be a text value/]]) {
    const s = clone(SPEC);
    find(s, 'resourceGroup').tags.owner = v;
    assert.match(errorsOf(s, 'resourceGroup').join(' '), re, JSON.stringify(v));
  }
});

test('tag names are exact: "Owner" or "cost_center" do not count', () => {
  const s = clone(SPEC);
  const t = find(s, 'webApp').tags;
  t.Owner = t.owner; delete t.owner;
  t.cost_center = t['cost-center']; delete t['cost-center'];
  const e = errorsOf(s, 'webApp');
  assert.deepEqual(e, ['missing required tag "owner"', 'missing required tag "cost-center"']);
});

test('naming: resource group rules', () => {
  const bad = { 'northlight-rg': /must start with "rg-"/, 'rg-': /must use/, 'rg-Northlight-Prod': /must use/, 'rg-north light': /must use/,
    'rg--northlight': /must use/, 'rg-northlight-': /must use/, 'rg-northlight.prod': /must use/, ['rg-' + 'a'.repeat(88)]: /1-90 characters/ };
  for (const [name, re] of Object.entries(bad)) {
    const s = clone(SPEC);
    s.resources[0].name = name;
    for (const r of s.resources.slice(1)) r.resourceGroup = name;
    assert.match(cloud.check(s).resources[0].errors.join(' | '), re, name);
  }
  const ok = clone(SPEC);
  ok.resources[0].name = 'rg-' + 'a'.repeat(87); // exactly 90 characters
  for (const r of ok.resources.slice(1)) r.resourceGroup = ok.resources[0].name;
  assert.equal(cloud.check(ok).errorCount, 0);
});

test('naming: web app rules (prefix, characters, hyphen position, 2-60 length)', () => {
  const bad = { 'northlight-app': /must start with "app-"/, 'app-': /must use/, 'App-northlight': /must start with "app-"/, 'app-north_light': /must use/,
    'app-northlight-': /must use/, 'app--x': /must use/, ['app-' + 'a'.repeat(57)]: /2-60 characters/ };
  for (const [name, re] of Object.entries(bad)) {
    const s = clone(SPEC);
    find(s, 'webApp').name = name;
    assert.match(errorsOf(s, 'webApp').join(' | '), re, name);
  }
  const ok = clone(SPEC);
  find(ok, 'webApp').name = 'app-' + 'a'.repeat(56); // exactly 60
  assert.equal(cloud.check(ok).errorCount, 0);
});

test('naming: storage account rules (lowercase letters and numbers only, 3-24)', () => {
  const bad = { 'northlightprod': /must start with "st"/, 'st-northlight-prod': /must use/, 'stNorthlightProd': /must use/, 'st_northlight': /must use/,
    'st': /3-24 characters/, ['st' + 'a'.repeat(23)]: /3-24 characters/, 'stnorth.light': /must use/ };
  for (const [name, re] of Object.entries(bad)) {
    const s = clone(SPEC);
    find(s, 'storageAccount').name = name;
    assert.match(errorsOf(s, 'storageAccount').join(' | '), re, name);
  }
  const ok = clone(SPEC);
  find(ok, 'storageAccount').name = 'st' + 'a'.repeat(22); // exactly 24
  assert.equal(cloud.check(ok).errorCount, 0);
  find(ok, 'storageAccount').name = 'st1';
  assert.equal(cloud.check(ok).errorCount, 0);
});

test('missing, empty or non-text names are rejected', () => {
  for (const name of [undefined, '', '  ', 42, null]) {
    const s = clone(SPEC);
    if (name === undefined) delete find(s, 'webApp').name; else find(s, 'webApp').name = name;
    assert.match(errorsOf(s, 'webApp').join(' '), /name is missing or empty/, String(name));
  }
});

test('structure: unknown type, missing resource group reference, duplicates and missing required resources', () => {
  let s = clone(SPEC);
  s.resources.push({ type: 'database', name: 'db-northlight-prod', tags: tags() });
  assert.match(cloud.check(s).resources[3].errors.join(' '), /unknown resource type "database"/);

  s = clone(SPEC);
  find(s, 'webApp').resourceGroup = 'rg-other-prod';
  assert.match(errorsOf(s, 'webApp').join(' '), /resource group "rg-other-prod" is not defined/);
  delete find(s, 'storageAccount').resourceGroup;
  assert.match(errorsOf(s, 'storageAccount').join(' '), /must name its "resourceGroup"/);

  s = clone(SPEC);
  s.resources.push(clone(find(s, 'webApp')));
  assert.match(cloud.check(s).resources[3].errors.join(' '), /duplicate resource name/);

  s = clone(SPEC);
  s.resources = s.resources.filter((r) => r.type !== 'storageAccount');
  const r = cloud.check(s);
  assert.deepEqual(r.specErrors, ['the specification must define a storage account (type "storageAccount")']);
  assert.equal(r.errorCount, 1);
});

test('bad files: empty, wrong shape and non-object resources are failures, never crashes', () => {
  for (const spec of [null, 5, [], {}, { resources: [] }, { resources: 'x' }]) {
    const r = cloud.check(spec);
    assert.ok(r.errorCount > 0);
    assert.match(r.specErrors[0], /non-empty "resources" list/);
  }
  const r = cloud.check({ resources: [null, 'x', 7] });
  assert.ok(r.errorCount >= 3);
});

test('report text: names the resource and the exact problem; says PASSED or FAILED', () => {
  const s = clone(SPEC);
  delete find(s, 'storageAccount').tags['cost-center'];
  const text = cloud.formatReport(cloud.check(s), 'x.json');
  assert.match(text, /FAIL\s+storageAccount\s+stnorthlightprod\n\s+- missing required tag "cost-center"/);
  assert.match(text, /PASS\s+resourceGroup\s+rg-northlight-prod/);
  assert.match(text, /RESULT: FAILED - 1 problem found/);
  assert.match(cloud.formatReport(cloud.check(SPEC), 'x.json'), /RESULT: PASSED - 3 resources/);
});

function runCli(specObj, raw) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-test-'));
  try {
    const file = path.join(dir, 'spec.json');
    if (specObj !== null) fs.writeFileSync(file, raw !== undefined ? raw : JSON.stringify(specObj));
    return spawnSync(process.execPath, [path.join(__dirname, 'check-cloud.js'), file], { encoding: 'utf8' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('CLI: exits 0 with the real spec and prints PASSED', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'check-cloud.js')], { encoding: 'utf8', cwd: os.tmpdir() });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /RESULT: PASSED/);
});

test('CLI: exits 1 and prints the error for a missing tag, an empty tag and a bad name', () => {
  let s = clone(SPEC);
  delete find(s, 'webApp').tags.env;
  let r = runCli(s);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /missing required tag "env"/);
  assert.match(r.stderr, /RESULT: FAILED/);

  s = clone(SPEC);
  find(s, 'resourceGroup').tags['cost-center'] = ' ';
  r = runCli(s);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /tag "cost-center" is empty/);

  s = clone(SPEC);
  find(s, 'storageAccount').name = 'st-Northlight-Prod';
  r = runCli(s);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /storage account name "st-Northlight-Prod" must use lowercase letters and numbers only/);
});

test('CLI: exits 1 with a clear message when the file is missing or is not JSON', () => {
  let r = runCli(null);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ERROR: cannot read .* as JSON/);
  r = runCli({}, '{ not json');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ERROR: cannot read/);
});

// ---------- health.json ----------

test('health.json: app name, semantic version, ISO build date, and the name matches config.js', () => {
  const h = JSON.parse(read('health.json'));
  assert.equal(h.app, 'Northlight Studio IT');
  assert.equal(h.version, '1.0.0');
  assert.match(h.version, /^\d+\.\d+\.\d+$/);
  assert.match(h.buildDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(!Number.isNaN(new Date(h.buildDate).getTime()));
  assert.equal(h.app, config.appName);
  assert.equal(SPEC.name, config.appName);
});

// ---------- config.js ----------

test('config.js: app name, environment label, default response targets, frozen', () => {
  assert.equal(config.appName, 'Northlight Studio IT');
  assert.equal(typeof config.environment, 'string');
  assert.ok(config.environment);
  assert.deepEqual(Object.fromEntries(Object.entries(config.responseTargets).map(([k, v]) => [k, v.minutes])), { P1: 15, P2: 60, P3: 240 });
  assert.ok(Object.isFrozen(config) && Object.isFrozen(config.storageKeys) && Object.isFrozen(config.responseTargets.P1));
  assert.throws(() => { 'use strict'; config.storageKeys.crm = 'x'; });
});

test('config.js: storage keys are unique and every module falls back to the same values', () => {
  const keys = Object.values(config.storageKeys);
  assert.equal(new Set(keys).size, keys.length);
  const usedBy = { 'helpdesk.js': ['helpdesk'], 'crm.js': ['crm'], 'staff.js': ['staffUsers', 'staffAudit', 'staffSession'], 'automation.js': ['automationOutbox', 'automationLog', 'helpdesk'] };
  for (const [file, names] of Object.entries(usedBy)) {
    const src = read(file);
    assert.match(src, /NorthlightConfig/, `${file} should read shared settings`);
    for (const n of names) assert.ok(src.includes(`'${config.storageKeys[n]}'`), `${file} fallback for ${n} must equal config.js`);
  }
  const help = read('helpdesk.js');
  for (const [p, t] of Object.entries(config.responseTargets)) {
    assert.ok(help.includes(`${p}: { minutes: ${t.minutes}, label: '${t.label}' }`), `helpdesk.js fallback for ${p} must equal config.js`);
  }
});

test('every page loads config.js before its own scripts, and site.js last', () => {
  for (const page of ['index', 'helpdesk', 'crm', 'automation', 'staff', 'troubleshoot']) {
    const html = read(`${page}.html`);
    const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
    assert.equal(srcs[0], 'config.js', page);
    assert.equal(srcs[srcs.length - 1], 'site.js', page);
    assert.ok(html.includes('id="export-all"'), `${page} has the export button`);
    assert.ok(html.includes('id="export-status"'), `${page} has the export status line`);
  }
});

// ---------- Export all data ----------

function fakeStorage(obj) {
  const keys = Object.keys(obj);
  return { length: keys.length, key: (i) => keys[i] ?? null, getItem: (k) => (k in obj ? obj[k] : null) };
}

test('export: file name is northlight-backup-YYYY-MM-DD.json using the local date', () => {
  assert.equal(site.backupFileName(new Date(2026, 10, 27, 23, 59)), 'northlight-backup-2026-11-27.json');
  assert.equal(site.backupFileName(new Date(2026, 0, 5, 0, 1)), 'northlight-backup-2026-01-05.json');
});

test('export: collects every localStorage key (including keys this app does not own) as one object', () => {
  const store = fakeStorage({
    [config.storageKeys.helpdesk]: JSON.stringify([{ id: 'HD-001', title: 'x' }]),
    [config.storageKeys.crm]: JSON.stringify({ leads: [{ id: 'L-001' }], seq: { L: 1 } }),
    [config.storageKeys.staffUsers]: '[]',
    [config.storageKeys.automationOutbox]: '[{"id":"OB-001"}]',
    'some.other.key': 'plain text, not json',
    'zero': '0',
  });
  const b = site.buildBackup(store, { app: 'Northlight Studio IT', version: '1.0.0', environment: 'production' }, new Date('2026-11-27T10:00:00Z'));
  assert.equal(b.app, 'Northlight Studio IT');
  assert.equal(b.version, '1.0.0');
  assert.equal(b.exportedAt, '2026-11-27T10:00:00.000Z');
  assert.equal(b.keyCount, 6);
  assert.deepEqual(Object.keys(b.data), [...Object.keys(b.data)].sort());
  assert.deepEqual(b.data[config.storageKeys.helpdesk], [{ id: 'HD-001', title: 'x' }]);
  assert.deepEqual(b.data[config.storageKeys.crm].leads, [{ id: 'L-001' }]);
  assert.equal(b.data['some.other.key'], 'plain text, not json');
  assert.equal(b.data.zero, 0);
});

test('export: valid JSON text file, empty storage gives keyCount 0, bad values are kept as text', () => {
  const empty = site.buildBackup(fakeStorage({}), { app: 'a', environment: 'e' }, new Date());
  assert.equal(empty.keyCount, 0);
  assert.deepEqual(empty.data, {});
  assert.equal(empty.version, 'unknown');
  const b = site.buildBackup(fakeStorage({ broken: '{not json', ok: '{"a":1}' }), { app: 'a', environment: 'e' }, new Date());
  assert.equal(b.data.broken, '{not json');
  assert.deepEqual(JSON.parse(JSON.stringify(b)), b); // the whole backup survives stringify and parse
});

test('export: the staff login session (sessionStorage) is never part of the localStorage backup', () => {
  const src = read('site.js');
  assert.ok(!/sessionStorage/.test(src.replace(/\/\/.*$/gm, '')), 'site.js must only read localStorage');
});

// ---------- CI/CD gate ----------

test('workflow: official Pages actions, required permissions, and a check job that gates deployment', () => {
  const y = read('.github/workflows/deploy.yml');
  assert.match(y, /permissions:\n\s+contents: read\n\s+pages: write\n\s+id-token: write/);
  for (const a of ['actions/checkout@v4', 'actions/configure-pages@v5', 'actions/upload-pages-artifact@v3', 'actions/deploy-pages@v4']) assert.ok(y.includes(a), a);
  assert.match(y, /path: '\.'/);
  const checkJob = y.slice(y.indexOf('\n  check:'), y.indexOf('\n  deploy:'));
  assert.ok(checkJob.length > 0, 'a "check" job must come before the "deploy" job');
  assert.match(checkJob, /node tools\/check-cloud\.js/);
  assert.match(checkJob, /tools\/test-\*\.js/); // every test-*.js, including test-tools.js
  const deployJob = y.slice(y.indexOf('\n  deploy:'));
  assert.match(deployJob, /needs: check/);
  assert.ok(!/continue-on-error/.test(y), 'a failing check must not be allowed to continue');
  assert.ok(!/\|\| true/.test(y), 'check commands must not swallow failures');
});

test('workflow: the only thing installed in CI is Playwright (from the lockfile), and its tests gate the deploy', () => {
  const y = read('.github/workflows/deploy.yml');
  assert.ok(/npm ci\b/.test(y), 'dependencies come from package-lock.json');
  assert.ok(!/npm (install|i)\b|yarn|pnpm|pip install|npx -y/.test(y), 'no unlocked or other package managers');
  assert.match(y, /npx playwright install --with-deps chromium/);
  assert.match(y, /npx playwright test/);
  const checkJob = y.slice(y.indexOf('\n  check:'), y.indexOf('\n  deploy:'));
  assert.match(checkJob, /npm ci/);
  assert.match(checkJob, /npx playwright test/, 'Playwright tests must run in the check job, before deploy');
  assert.ok(checkJob.indexOf('node tools/check-cloud.js') < checkJob.indexOf('npx playwright test'));
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies, undefined, 'the site has no runtime dependencies');
  assert.deepEqual(Object.keys(pkg.devDependencies), ['@playwright/test']);
  assert.match(pkg.devDependencies['@playwright/test'], /^\d+\.\d+\.\d+$/, 'Playwright is pinned to an exact version');
  assert.ok(fs.existsSync(path.join(ROOT, 'package-lock.json')), 'npm ci needs package-lock.json');
  assert.ok(/^node_modules\/?$/m.test(read('.gitignore')), 'node_modules must be git-ignored');
});

test('every tools/test-*.js file exists so the CI loop has something to run', () => {
  const files = fs.readdirSync(__dirname).filter((f) => /^test-.*\.js$/.test(f));
  for (const f of ['test-tools.js', 'test-staff.js', 'test-crm.js', 'test-automation.js', 'test-cloud.js']) assert.ok(files.includes(f), f);
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log(`  ok   ${t.name}`);
    } catch (err) {
      failed++;
      console.log(`  FAIL ${t.name}\n       ${String(err.message).split('\n').join('\n       ')}`);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} tests passed`);
  process.exitCode = failed ? 1 : 0;
})();
