'use strict';
// Tests for staff.js logic (hashing, TOTP, sign-in, roles, joiners, leavers, CSV).
// Uses in-memory storage and Node's built-in Web Crypto. Run: node tools/test-staff.js
const assert = require('node:assert/strict');
const S = require('../staff.js');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const fresh = async () => { S._useMemoryStorage(); await S.init(); };
const user = (username) => S.getUsers().find((u) => u.username === username);
const idOf = (username) => user(username).id;

// Full two-step sign-in with the correct password and a freshly computed code.
async function signIn(username, password, now = Date.now()) {
  const p = await S.checkPassword(username, password);
  if (!p.ok) return p;
  return S.checkSecondFactor(p.userId, await S.totp(user(username).totpSecret, now), now);
}

test('SHA-256 matches known vectors', async () => {
  assert.equal(await S.sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(await S.sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('TOTP matches the RFC 6238 SHA-1 test vectors', async () => {
  const secret = S.base32Encode(new TextEncoder().encode('12345678901234567890'));
  assert.equal(await S.totp(secret, 59 * 1000, 8), '94287082');
  assert.equal(await S.totp(secret, 1111111109 * 1000, 8), '07081804');
  assert.equal(await S.totp(secret, 20000000000 * 1000, 8), '65353130');
});

test('base32 round-trips', () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 255, 17, 99]);
  assert.deepEqual([...S.base32Decode(S.base32Encode(bytes))], [...bytes]);
  assert.throws(() => S.base32Decode('0189'));
});

test('verifyTotp accepts +-1 step, rejects far codes, bad format and replay', async () => {
  const sec = 'KRSXG5CTMVRXEZLU';
  const now = 1_700_000_000_000;
  const cur = await S.totp(sec, now);
  assert.notEqual((await S.verifyTotp(sec, cur, now)).step, null);
  assert.notEqual((await S.verifyTotp(sec, await S.totp(sec, now - 30000), now)).step, null);
  assert.equal((await S.verifyTotp(sec, await S.totp(sec, now - 90000), now)).step, null);
  assert.equal((await S.verifyTotp(sec, '12345', now)).step, null);
  assert.equal((await S.verifyTotp(sec, 'abcdef', now)).step, null);
  const used = (await S.verifyTotp(sec, cur, now)).step;
  const again = await S.verifyTotp(sec, cur, now, used);
  assert.equal(again.step, null);
  assert.equal(again.reused, true);
});

test('seed: six users in three groups, Maya is a new starter, no plain-text passwords stored', async () => {
  await fresh();
  const us = S.getUsers();
  assert.equal(us.length, 6);
  assert.deepEqual([...new Set(us.map((u) => u.group))].sort(), ['Design', 'IT', 'Sales']);
  for (const g of ['Design', 'Sales', 'IT']) assert.equal(us.filter((u) => u.group === g).length, 2);
  assert.equal(user('maya.okafor').starter, true);
  const stored = JSON.stringify(S.getUsers()) + JSON.stringify(S.getAudit());
  for (const d of S.demoLogins()) assert.ok(!stored.includes(d.password), `plain password leaked: ${d.name}`);
  assert.match(user('sam.reyes').hash, /^[0-9a-f]{64}$/);
});

test('sign-in: step 1 rejects wrong password and unknown user with no extra detail', async () => {
  await fresh();
  assert.deepEqual(await S.checkPassword('sam.reyes', 'wrong'), { ok: false });
  assert.deepEqual(await S.checkPassword('nobody', 'wrong'), { ok: false });
  assert.equal((await S.checkPassword('sam.reyes@northlight.example', 'Sam-Demo-2026')).ok, true); // email works too
  assert.equal((await S.checkPassword('SAM.REYES', 'Sam-Demo-2026')).ok, true); // case-insensitive
});

test('sign-in: step 2 needs a valid code; wrong code does not sign in', async () => {
  await fresh();
  const p = await S.checkPassword('aria.lindqvist', 'Aria-Demo-2026');
  const bad = await S.checkSecondFactor(p.userId, '000000');
  assert.equal(bad.ok, false);
  assert.equal(S.currentUser(), null);
  const good = await S.checkSecondFactor(p.userId, await S.totp(user('aria.lindqvist').totpSecret));
  assert.equal(good.ok, true);
  assert.equal(S.currentUser().username, 'aria.lindqvist');
  S.signOut();
  assert.equal(S.currentUser(), null);
});

test('sign-in: a code cannot be used twice', async () => {
  await fresh();
  const now = Date.now();
  assert.equal((await signIn('ben.carter', 'Ben-Demo-2026', now)).ok, true);
  S.signOut();
  const r = await signIn('ben.carter', 'Ben-Demo-2026', now);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'reused');
});

test('role-based access: only active IT users can open IT Admin', async () => {
  await fresh();
  assert.equal(S.canAdmin(null), false);
  assert.equal(S.canAdmin(user('sam.reyes')), true);
  assert.equal(S.canAdmin(user('tom.hale')), true);
  for (const u of ['aria.lindqvist', 'maya.okafor', 'ben.carter', 'priya.nair']) assert.equal(S.canAdmin(user(u)), false);
  // admin actions refuse non-IT actors
  const r = await S.addJoiner(idOf('ben.carter'), { name: 'Eve Test', group: 'Sales', role: 'Rep' });
  assert.equal(r.ok, false);
  assert.equal(S.markLeaver(idOf('maya.okafor'), idOf('ben.carter')).ok, false);
  assert.equal((await S.importCsv(idOf('priya.nair'), 'name,email,group,role\nA B,a@x.co,IT,Y')).ok, false);
  assert.equal(S.getUsers().length, 6);
});

test('joiner: IT can add one; password stored hashed; they can sign in; duplicates and bad input rejected', async () => {
  await fresh();
  const r = await S.addJoiner(idOf('sam.reyes'), { name: 'Lena Fox', group: 'sales', role: 'Account Executive' });
  assert.equal(r.ok, true);
  assert.equal(r.user.username, 'lena.fox');
  assert.equal(r.user.email, 'lena.fox@northlight.example');
  assert.equal(r.user.group, 'Sales');
  assert.ok(r.password.length >= 12);
  assert.ok(!JSON.stringify(S.getUsers()).includes(r.password));
  assert.equal((await signIn('lena.fox', r.password)).ok, true);
  assert.equal((await S.addJoiner(idOf('sam.reyes'), { name: 'Lena Fox', group: 'Sales', role: 'x' })).ok, false);
  assert.equal((await S.addJoiner(idOf('sam.reyes'), { name: '<b>x</b>', group: 'Sales', role: 'x' })).ok, false);
  assert.equal((await S.addJoiner(idOf('sam.reyes'), { name: 'Ok Name', group: 'Finance', role: 'x' })).ok, false);
});

test('leaver: blocked immediately at step 1, session ends, cannot self-remove, can be re-activated', async () => {
  await fresh();
  assert.equal((await signIn('priya.nair', 'Priya-Demo-2026')).ok, true);
  assert.equal(S.currentUser().username, 'priya.nair');
  const sam = idOf('sam.reyes');
  assert.equal(S.markLeaver(sam, sam).ok, false); // not yourself
  assert.equal(S.markLeaver(sam, idOf('priya.nair')).ok, true);
  assert.equal(user('priya.nair').status, 'leaver');
  assert.equal(S.currentUser(), null); // live session ends
  assert.equal((await S.checkPassword('priya.nair', 'Priya-Demo-2026')).ok, false); // correct password, still blocked
  assert.equal(S.markLeaver(sam, idOf('priya.nair')).ok, false); // already a leaver
  assert.equal(S.reactivate(sam, idOf('priya.nair')).ok, true);
  assert.equal((await S.checkPassword('priya.nair', 'Priya-Demo-2026')).ok, true);
});

test('leaver between step 1 and step 2 is blocked at step 2', async () => {
  await fresh();
  const p = await S.checkPassword('ben.carter', 'Ben-Demo-2026');
  S.markLeaver(idOf('sam.reyes'), idOf('ben.carter'));
  const r = await S.checkSecondFactor(p.userId, await S.totp(user('ben.carter').totpSecret));
  assert.equal(r.ok, false);
  assert.equal(S.currentUser(), null);
});

test('a leaver IT user loses admin rights; last active IT user cannot be removed', async () => {
  await fresh();
  const sam = idOf('sam.reyes'), tom = idOf('tom.hale');
  assert.equal(S.markLeaver(sam, tom).ok, true);
  assert.equal(S.canAdmin(user('tom.hale')), false);
  assert.equal((await S.addJoiner(tom, { name: 'Zed Zed', group: 'IT', role: 'x' })).ok, false); // ex-admin refused
  const r = S.markLeaver(tom, sam);
  assert.equal(r.ok, false);
  assert.equal(S.getUsers().filter((u) => u.group === 'IT' && u.status === 'active').length, 1);
});

test('persistence: users, leavers and audit survive a reload from storage', async () => {
  S._useMemoryStorage();
  await S.init();
  S.markLeaver(idOf('sam.reyes'), idOf('ben.carter'));
  await S.addJoiner(idOf('sam.reyes'), { name: 'Lena Fox', group: 'Sales', role: 'Rep' });
  S.save();
  const before = JSON.stringify([S.getUsers(), S.getAudit()]);
  S._reload(); // drop in-memory state and read it back from storage
  assert.equal(JSON.stringify([S.getUsers(), S.getAudit()]), before);
  assert.equal(user('ben.carter').status, 'leaver');
  assert.ok(user('lena.fox'));
  assert.equal((await S.checkPassword('ben.carter', 'Ben-Demo-2026')).ok, false);
});

test('CSV parser handles quotes, commas, CRLF, BOM and blank lines', () => {
  const rows = S.parseCsv('﻿name,role\r\n"Fox, Lena","Say ""hi"""\r\n\r\nBob,Dev\n');
  assert.deepEqual(rows, [['name', 'role'], ['Fox, Lena', 'Say "hi"'], ['Bob', 'Dev']]);
});

test('CSV import: adds valid rows (hashed), skips bad/duplicate rows with reasons, generates blank passwords', async () => {
  await fresh();
  const sam = idOf('sam.reyes');
  const csv = [
    'Name,Email,Group,Role,Password',
    'Lena Fox,lena.fox@northlight.example,Sales,Account Executive,Fake-Pass-123',
    'Omar Diaz,omar.diaz@northlight.example,design,Designer,',
    'Bad Email,not-an-email,Sales,Rep,Fake-Pass-123',
    'Wrong Group,wg@northlight.example,Finance,Rep,Fake-Pass-123',
    'Short Pw,sp@northlight.example,IT,Rep,abc',
    'Lena Again,lena.fox@northlight.example,Sales,Rep,Fake-Pass-123',
    'Sam Dupe,sam.reyes@northlight.example,IT,Rep,Fake-Pass-123',
  ].join('\n');
  const r = await S.importCsv(sam, csv);
  assert.equal(r.ok, true);
  assert.deepEqual(r.added.map((a) => a.username), ['lena.fox', 'omar.diaz']);
  assert.equal(r.skipped.length, 5);
  assert.deepEqual(r.skipped.map((s) => s.row), [3, 4, 5, 6, 7]);
  assert.equal(r.added[0].password, null); // supplied password is never echoed back
  assert.ok(r.added[1].password && r.added[1].password.length >= 12); // generated for blank
  assert.equal(S.getUsers().length, 8);
  assert.ok(!JSON.stringify(S.getUsers()).includes('Fake-Pass-123'));
  assert.equal((await signIn('lena.fox', 'Fake-Pass-123')).ok, true);
  assert.equal((await signIn('omar.diaz', r.added[1].password)).ok, true);
});

test('CSV import: rejects missing header, empty input, no rows and too many rows', async () => {
  await fresh();
  const sam = idOf('sam.reyes');
  assert.equal((await S.importCsv(sam, '')).ok, false);
  assert.equal((await S.importCsv(sam, 'Lena Fox,a@b.co,Sales,Rep')).ok, false); // no header
  assert.equal((await S.importCsv(sam, 'name,email,group,role')).ok, false); // header only
  const many = 'name,email,group,role\n' + Array.from({ length: 101 }, (_, i) => `N${i},n${i}@x.co,IT,R`).join('\n');
  assert.equal((await S.importCsv(sam, many)).ok, false);
  assert.equal(S.getUsers().length, 6);
});

test('audit log keeps only the latest 20 entries', async () => {
  await fresh();
  for (let i = 0; i < 30; i++) await S.checkPassword('nobody', 'x');
  assert.equal(S.getAudit().length, 20);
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
