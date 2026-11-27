'use strict';
// Tests for crm.js logic: seed data, convert, stages, outcome reasons, cases, chart counts, persistence.
// Uses in-memory storage and a fake clock. Run: node tools/test-crm.js
const assert = require('node:assert/strict');
const C = require('../crm.js');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const HOUR = 3600000;
const NOW = new Date('2026-11-27T12:00:00').getTime();
const fresh = () => { C._useMemoryStorage(); C._setClock(() => NOW); C.init(); };
const d = () => C.getData();

test('first load seeds 3 fake leads and 1 open case that is already overdue', () => {
  fresh();
  assert.equal(d().leads.length, 3);
  assert.ok(d().leads.every((l) => l.status === 'New' && /\.example$/.test(l.email)));
  assert.equal(d().cases.length, 1);
  const c = d().cases[0];
  assert.equal(c.status, 'Open');
  assert.equal(C.caseInfo(c, NOW).overdue, true);
  assert.match(C.caseInfo(c, NOW).text, /^Overdue by 2 h/);
  assert.equal(d().accounts.length + d().contacts.length + d().opps.length, 0);
});

test('seed runs only once: stored data is kept on the next load', () => {
  fresh();
  C.deleteLead('L-001');
  C._reload();
  assert.equal(d().leads.length, 2);
  C.init(); // data exists in storage, so no re-seed
  assert.equal(d().leads.length, 2);
});

test('lead validation: required fields, bad email, length limits', () => {
  fresh();
  let r = C.addLead({ name: '', company: '', email: 'nope' });
  assert.equal(r.ok, false);
  assert.deepEqual(Object.keys(r.errors).sort(), ['company', 'email', 'name']);
  assert.equal(C.addLead({ name: 'x'.repeat(81), company: 'Co' }).errors.name, 'Use 80 characters or fewer.');
  r = C.addLead({ name: ' Ada Fox ', company: 'Fox Ltd', email: '', source: '' });
  assert.equal(r.ok, true);
  assert.equal(r.lead.name, 'Ada Fox');
  assert.equal(r.lead.source, 'Other');
  assert.equal(r.lead.id, 'L-004');
});

test('convert: creates linked account, contact and opportunity, marks the lead converted', () => {
  fresh();
  const r = C.convertLead('L-001', { stage: 'Quote', value: '4500', title: 'Brand refresh' });
  assert.equal(r.ok, true);
  assert.equal(r.opp.stage, 'Quote');
  assert.equal(r.opp.value, 4500);
  assert.equal(r.opp.title, 'Brand refresh');
  assert.equal(r.account.name, 'Brightside Bakery');
  assert.equal(r.contact.name, 'Hannah Brooks');
  assert.equal(r.contact.accountId, r.account.id);
  assert.equal(r.opp.accountId, r.account.id);
  assert.equal(r.opp.contactId, r.contact.id);
  const lead = d().leads.find((l) => l.id === 'L-001');
  assert.equal(lead.status, 'Converted');
  assert.deepEqual(lead.convertedTo, { accountId: r.account.id, contactId: r.contact.id, oppId: r.opp.id });
  assert.equal(d().accounts.length, 1);
  assert.equal(d().contacts.length, 1);
  assert.equal(d().opps.length, 1);
});

test('convert: defaults to Qualified, default title, zero value', () => {
  fresh();
  const r = C.convertLead('L-002');
  assert.equal(r.opp.stage, 'Qualified');
  assert.equal(r.opp.title, 'Harbor & Pine Outfitters - new project');
  assert.equal(r.opp.value, 0);
});

test('convert: rejects Won/Lost/Lead start, bad values, double convert, unknown lead', () => {
  fresh();
  assert.equal(C.convertLead('L-001', { stage: 'Won' }).errors.stage, 'Choose Qualified or Quote.');
  assert.ok(C.convertLead('L-001', { stage: 'Lead' }).errors.stage);
  assert.ok(C.convertLead('L-001', { value: '-5' }).errors.value);
  assert.ok(C.convertLead('L-001', { value: 'abc' }).errors.value);
  assert.equal(d().opps.length, 0); // nothing created on failure
  assert.equal(C.convertLead('L-001').ok, true);
  assert.equal(C.convertLead('L-001').ok, false); // already converted
  assert.equal(C.convertLead('L-999').ok, false);
  assert.equal(d().opps.length, 1);
});

test('convert: reuses an existing account with the same company name', () => {
  fresh();
  C.addAccount({ name: 'brightside bakery' });
  const r = C.convertLead('L-001');
  assert.equal(r.reusedAccount, true);
  assert.equal(d().accounts.length, 1);
  assert.equal(r.opp.accountId, d().accounts[0].id);
});

test('converted leads are kept as records and cannot be deleted; new ones can', () => {
  fresh();
  C.convertLead('L-001');
  assert.equal(C.deleteLead('L-001').ok, false);
  assert.equal(C.deleteLead('L-002').ok, true);
  assert.equal(d().leads.length, 2);
});

test('stages: move through all five, counts follow, unknown stage rejected', () => {
  fresh();
  const ids = ['L-001', 'L-002', 'L-003'].map((l) => C.convertLead(l, { stage: 'Qualified' }).opp.id);
  assert.deepEqual(C.stageCounts(), { Lead: 0, Qualified: 3, Quote: 0, Won: 0, Lost: 0 });
  C.setStage(ids[0], 'Quote');
  C.setStage(ids[1], 'Won');
  C.setStage(ids[2], 'Lost');
  assert.deepEqual(C.stageCounts(), { Lead: 0, Qualified: 0, Quote: 1, Won: 1, Lost: 1 });
  C.setStage(ids[0], 'Lead');
  assert.equal(C.stageCounts().Lead, 1);
  assert.equal(C.setStage(ids[0], 'Archived').ok, false);
  assert.equal(C.setStage('O-999', 'Won').ok, false);
});

test('outcome reason: only for Won/Lost, max 140, trimmed, cleared when the stage changes', () => {
  fresh();
  const id = C.convertLead('L-001').opp.id;
  assert.equal(C.setReason(id, 'Great fit').ok, false); // still Qualified
  C.setStage(id, 'Won');
  assert.equal(d().opps[0].closedAt, NOW);
  assert.equal(C.setReason(id, '  Referred by a happy client  ').ok, true);
  assert.equal(d().opps[0].reason, 'Referred by a happy client');
  assert.equal(C.setReason(id, 'x'.repeat(141)).errors.reason, 'Use 140 characters or fewer.');
  assert.equal(d().opps[0].reason, 'Referred by a happy client');
  C.setStage(id, 'Lost'); // Won -> Lost: the old win reason must not stay
  assert.equal(d().opps[0].reason, '');
  C.setReason(id, 'Budget cut');
  C.setStage(id, 'Quote'); // reopened
  assert.equal(d().opps[0].reason, '');
  assert.equal(d().opps[0].closedAt, null);
});

test('manual opportunity needs an existing account; contacts and accounts are managed', () => {
  fresh();
  assert.ok(C.addOpp({ title: 'X', accountId: 'A-404' }).errors.account);
  const a = C.addAccount({ name: 'Orchard Co', industry: 'Retail' }).account;
  assert.ok(C.addAccount({ name: 'ORCHARD CO' }).errors.name); // duplicate
  const o = C.addOpp({ title: 'Signage', accountId: a.id, value: '1200', stage: 'Lead' });
  assert.equal(o.ok, true);
  const c = C.addContact({ name: 'Pia Orchard', email: 'pia@orchard.example', accountId: a.id });
  assert.equal(c.ok, true);
  assert.equal(C.addContact({ name: 'Nobody', accountId: 'A-404' }).ok, false);
  assert.equal(C.deleteAccount(a.id).ok, false); // has an opportunity
  C.deleteOpp(o.opp.id);
  C.deleteContact(c.contact.id);
  assert.equal(C.deleteAccount(a.id).ok, true);
});

test('deleting a contact detaches it from opportunities', () => {
  fresh();
  const r = C.convertLead('L-001');
  assert.equal(C.deleteContact(r.contact.id).ok, true);
  assert.equal(d().opps[0].contactId, null);
});

test('cases: validation and defaults', () => {
  fresh();
  const bad = C.addCase({ subject: '', customer: '', priority: 'P9', due: NaN });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['customer', 'due', 'priority', 'subject']);
  const ok = C.addCase({ subject: 'Printer offline', customer: 'Fernhill', priority: 'P1', due: NOW + HOUR });
  assert.equal(ok.ok, true);
  assert.equal(ok.case.status, 'Open');
  assert.equal(ok.case.id, 'S-002');
});

test('overdue: only when not Resolved and past due; text switches to "Due in"', () => {
  fresh();
  const future = C.addCase({ subject: 'a', customer: 'b', priority: 'P3', due: NOW + 3 * HOUR }).case;
  assert.deepEqual(C.caseInfo(future, NOW), { overdue: false, text: 'Due in 3 h' });
  assert.equal(C.caseInfo(future, NOW + 3 * HOUR + 60000).overdue, true); // 1 minute past due
  assert.equal(C.caseInfo(future, NOW + 3 * HOUR).overdue, false); // exactly due is not yet overdue
  const seeded = d().cases[0];
  assert.equal(C.stats(NOW).overdueCases, 1);
  C.setCaseStatus(seeded.id, 'In progress');
  assert.equal(C.caseInfo(d().cases[0], NOW).overdue, true); // still overdue while in progress
  C.setCaseStatus(seeded.id, 'Resolved');
  assert.deepEqual(C.caseInfo(d().cases[0], NOW), { overdue: false, text: 'Resolved' });
  assert.equal(d().cases[0].resolvedAt, NOW);
  assert.equal(C.stats(NOW).overdueCases, 0);
  assert.equal(C.stats(NOW).openCases, 1);
  C.setCaseStatus(seeded.id, 'Open'); // reopened
  assert.equal(d().cases[0].resolvedAt, null);
  assert.equal(C.caseInfo(d().cases[0], NOW).overdue, true);
});

test('stats: open pipeline and won value', () => {
  fresh();
  const a = C.convertLead('L-001', { value: '1000' }).opp.id;
  const b = C.convertLead('L-002', { value: '2500' }).opp.id;
  C.convertLead('L-003', { value: '400', stage: 'Quote' });
  C.setStage(b, 'Won');
  C.setStage(a, 'Lost');
  const s = C.stats(NOW);
  assert.equal(s.opps, 3);
  assert.equal(s.openValue, 400);
  assert.equal(s.wonValue, 2500);
});

test('persistence: everything survives a reload, ids keep counting up after deletes', () => {
  fresh();
  const o = C.convertLead('L-001', { stage: 'Quote' }).opp;
  C.setStage(o.id, 'Won');
  C.setReason(o.id, 'Fast turnaround');
  C.addCase({ subject: 'Colour mismatch', customer: 'Brightside Bakery', priority: 'P1', due: NOW + HOUR });
  const before = JSON.stringify(d());
  C._reload();
  assert.equal(JSON.stringify(d()), before);
  assert.equal(d().opps[0].reason, 'Fast turnaround');
  C.deleteOpp(o.id);
  C._reload();
  const next = C.convertLead('L-002').opp;
  assert.equal(next.id, 'O-002'); // O-001 is not reused
});

test('damaged storage falls back to a clean seed instead of crashing', () => {
  for (const garbage of ['{not json', '42', 'null', '"text"', '{"leads":"x","opps":[1,null,{"id":"O-1","title":"t","stage":"Nope"}]}']) {
    C._useMemoryStorage();
    C._setClock(() => NOW);
    C._setRaw(garbage);
    assert.doesNotThrow(() => C.init(), garbage);
    if (garbage.startsWith('{"leads"')) {
      // valid JSON with bad entries: bad rows are dropped, the app still works
      assert.equal(d().opps.length, 0);
      assert.equal(d().leads.length, 0);
    } else {
      assert.equal(d().leads.length, 3, `re-seeded after: ${garbage}`);
      assert.equal(d().cases.length, 1);
    }
    assert.equal(C.addLead({ name: 'Still Works', company: 'Co' }).ok, true);
  }
});

test('reset restores the demo data', () => {
  fresh();
  C.convertLead('L-001');
  C.reset();
  assert.equal(d().leads.length, 3);
  assert.equal(d().opps.length, 0);
  assert.equal(d().cases.length, 1);
});

(() => {
  let failed = 0;
  for (const t of tests) {
    try {
      t.fn();
      console.log(`  ok   ${t.name}`);
    } catch (err) {
      failed++;
      console.log(`  FAIL ${t.name}\n       ${String(err.message).split('\n').join('\n       ')}`);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} tests passed`);
  process.exitCode = failed ? 1 : 0;
})();
