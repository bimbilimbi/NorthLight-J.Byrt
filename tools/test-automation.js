'use strict';
// Tests for the automation engine: rules.json, loading with fallback, conditions, actions,
// escalation, Outbox, execution log and failure handling. In-memory storage and a fake clock.
// Run: node tools/test-automation.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../automation.js');
const Crm = require('../crm.js');

globalThis.Crm = Crm;
const RULES_FILE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'rules.json'), 'utf8'));
const NOW = new Date('2026-11-27T12:00:00').getTime();
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function fresh() {
  A._useMemoryStorage();
  Crm._useMemoryStorage();
  Crm._setClock(() => NOW);
}
const rules = () => A.validateRules(RULES_FILE).rules;
const normal = { name: 'Test Person', email: 'test.person@example.com', message: 'We would like a quote for a new logo.' };
const urgent = { name: 'Urgent Tester', email: 'urgent@example.com', message: 'URGENT: our shop website is down.' };
const go = (payload, over = {}) => A.run(over.rules || rules(), A.EVENT_SUBMITTED, payload, { now: () => NOW, ...over });
const tickets = () => JSON.parse(A._getRaw(A.KEYS.tickets));

test('rules.json is valid and the built-in fallback is identical to it', () => {
  const v = A.validateRules(RULES_FILE);
  assert.deepEqual(v.warnings, []);
  assert.deepEqual(v.rules.map((r) => r.id), ['standard-enquiry', 'urgent-keyword']);
  assert.deepEqual(A.FALLBACK_RULES, RULES_FILE);
});

test('rules.json holds the behaviour: no urgent keyword or recipient is written in automation.js', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'automation.js'), 'utf8');
  const afterFallback = src.slice(src.indexOf('// ---------- storage ----------'));
  assert.ok(!/['"]urgent['"]/i.test(afterFallback), 'the keyword must come from rules.json');
  assert.ok(!/it-oncall@/.test(afterFallback), 'the alert recipient must come from rules.json');
});

test('rule 1: a normal enquiry creates a CRM lead and a Help Desk ticket (P3), no Outbox alert', () => {
  fresh();
  const r = go(normal);
  assert.deepEqual(r.ran.map((e) => e.ruleId), ['standard-enquiry']);
  const lead = Crm.getData().leads.find((l) => l.email === normal.email);
  assert.ok(lead);
  assert.equal(lead.name, 'Test Person');
  assert.equal(lead.source, 'Website contact form');
  assert.equal(lead.status, 'New');
  assert.equal(Crm.getData().leads.length, 4); // 3 demo leads are kept and the enquiry is added
  const t = tickets();
  assert.equal(t.length, 1);
  assert.deepEqual([t[0].id, t[0].priority, t[0].impact, t[0].urgency, t[0].status], ['HD-001', 'P3', 'low', 'medium', 'New']);
  assert.equal(t[0].title, 'Website enquiry from Test Person');
  assert.equal(t[0].requester, 'Test Person');
  assert.match(t[0].description, /new logo\.\n\nContact: test\.person@example\.com/);
  assert.equal(t[0].createdAt, NOW);
  assert.deepEqual(A.getOutbox(), []);
});

test('the ticket has every field helpdesk.js requires to display it', () => {
  fresh();
  go(normal);
  const t = tickets()[0];
  for (const k of ['id', 'title', 'requester', 'impact', 'urgency', 'status', 'createdAt']) assert.ok(t[k] !== undefined, k);
  assert.equal(typeof t.createdAt, 'number');
  assert.deepEqual(t.notes, []);
  assert.equal(t.respondedAt, null);
});

test('rule 2: "urgent" in any capitalisation escalates the ticket to P1 and adds an Outbox alert', () => {
  for (const msg of ['This is urgent', 'URGENT!', 'uRgEnT help needed', 'Please help.\nUrgent', 'urgent, urgent']) {
    fresh();
    const r = go({ ...normal, message: msg });
    assert.deepEqual(r.ran.map((e) => e.ruleId), ['standard-enquiry', 'urgent-keyword'], msg);
    const t = tickets()[0];
    assert.deepEqual([t.priority, t.impact, t.urgency], ['P1', 'high', 'high'], msg);
    assert.equal(A.getOutbox().length, 1, msg);
  }
});

test('rule 2 does not fire for words that merely contain "urgent" or for other messages', () => {
  for (const msg of ['An urgently needed logo', 'The insurgent brand', 'Not important at all', '']) {
    fresh();
    const r = go({ ...normal, message: msg });
    assert.deepEqual(r.ran.map((e) => e.ruleId), ['standard-enquiry'], msg);
    assert.equal(tickets()[0].priority, 'P3');
    assert.equal(A.getOutbox().length, 0);
  }
});

test('urgent run: ticket note, alert contents, and the alert is clearly simulated', () => {
  fresh();
  go(urgent);
  const t = tickets()[0];
  assert.equal(t.notes.length, 1);
  assert.equal(t.notes[0].author, 'Automation');
  assert.match(t.notes[0].text, /escalated to P1/);
  assert.equal(t.notes[0].at, NOW);
  const [o] = A.getOutbox();
  assert.equal(o.id, 'OB-001');
  assert.equal(o.status, 'Simulated - not sent');
  assert.equal(o.channel, 'Email (simulated)');
  assert.equal(o.to, 'it-oncall@northlight.example');
  assert.equal(o.subject, 'URGENT website enquiry from Urgent Tester');
  assert.match(o.body, /Ticket HD-001 was escalated to P1/);
  assert.match(o.body, /our shop website is down/);
  assert.equal(o.ruleId, 'urgent-keyword');
  assert.equal(o.at, NOW);
});

test('execution log: one timestamped entry per rule that ran, with trigger details and actions', () => {
  fresh();
  go(urgent);
  const log = A.getLog();
  assert.equal(log.length, 2);
  assert.deepEqual(log.map((e) => [e.id, e.ruleName, e.at]), [['LOG-001', 'Standard enquiry', NOW], ['LOG-002', 'Urgent keyword', NOW]]);
  const [first, second] = log;
  assert.equal(first.trigger.event, 'enquiry.submitted');
  assert.equal(first.trigger.summary, 'Urgent Tester <urgent@example.com>');
  assert.match(first.trigger.excerpt, /^URGENT: our shop website is down/);
  assert.deepEqual(first.actions.map((a) => [a.type, a.status]), [['crm.createLead', 'done'], ['helpdesk.createTicket', 'done']]);
  assert.match(first.actions[0].detail, /Created CRM lead L-004/);
  assert.match(first.actions[1].detail, /Created Help Desk ticket HD-001 \(P3\)/);
  assert.deepEqual(second.trigger.conditions, [{ text: 'message contains the word "urgent" (any capitalisation)', matched: true }]);
  assert.deepEqual(second.actions.map((a) => [a.type, a.status]), [['helpdesk.escalatePriority', 'done'], ['outbox.addAlert', 'done']]);
  assert.match(second.actions[0].detail, /Escalated ticket HD-001 from P3 to P1/);
  assert.match(second.actions[1].detail, /nothing was sent/);
});

test('a rule whose conditions do not match leaves no log entry', () => {
  fresh();
  go(normal);
  assert.deepEqual(A.getLog().map((e) => e.ruleId), ['standard-enquiry']);
});

test('existing Help Desk tickets are kept and ids keep counting', () => {
  fresh();
  const existing = [{ id: 'HD-005', title: 't', requester: 'r', impact: 'low', urgency: 'low', priority: 'P3', status: 'New', createdAt: 1, notes: [] }];
  A._setRaw(A.KEYS.tickets, JSON.stringify(existing));
  go(urgent);
  const t = tickets();
  assert.equal(t.length, 2);
  assert.deepEqual(t[0], existing[0]);
  assert.equal(t[1].id, 'HD-006');
  assert.equal(t[1].priority, 'P1');
});

test('only the created ticket is escalated, not other tickets', () => {
  fresh();
  const other = { id: 'HD-001', title: 'old', requester: 'r', impact: 'low', urgency: 'low', priority: 'P3', status: 'New', createdAt: 1, notes: [] };
  A._setRaw(A.KEYS.tickets, JSON.stringify([other]));
  go(urgent);
  const t = tickets();
  assert.equal(t[0].priority, 'P3');
  assert.deepEqual(t[0].notes, []);
  assert.equal(t[1].priority, 'P1');
});

test('escalation is skipped (and logged) if rule 1 is disabled; the Outbox alert still runs', () => {
  fresh();
  const rs = rules().map((r) => (r.id === 'standard-enquiry' ? { ...r, enabled: false } : r));
  const r = go(urgent, { rules: rs });
  assert.deepEqual(r.ran.map((e) => e.ruleId), ['urgent-keyword']);
  assert.deepEqual(r.ran[0].actions.map((a) => a.status), ['skipped', 'done']);
  assert.match(r.ran[0].actions[0].detail, /no Help Desk ticket was created/);
  assert.equal(A._getRaw(A.KEYS.tickets), null);
});

test('rules are data: a new keyword, priority and recipient work with no code change', () => {
  fresh();
  const custom = A.validateRules({
    rules: [
      { id: 'a', name: 'Standard', trigger: { event: 'enquiry.submitted' }, conditions: [], actions: [{ type: 'helpdesk.createTicket', params: { impact: 'medium', urgency: 'medium' } }] },
      {
        id: 'b', name: 'Refund', trigger: { event: 'enquiry.submitted' }, conditions: [{ field: 'message', operator: 'containsWord', value: 'refund' }],
        actions: [{ type: 'helpdesk.escalatePriority', params: { priority: 'P2' } }, { type: 'outbox.addAlert', params: { to: 'finance@northlight.example', subject: 'Refund: {{name}}' } }],
      },
    ],
  }).rules;
  go({ ...normal, message: 'I want a REFUND please' }, { rules: custom });
  assert.equal(tickets()[0].priority, 'P2');
  assert.equal(A.getOutbox()[0].to, 'finance@northlight.example');
  assert.equal(A.getOutbox()[0].subject, 'Refund: Test Person');
  assert.equal(A.getLog().length, 2);
});

test('operators: contains, equals and containsWord', () => {
  const c = (operator, value) => ({ field: 'message', operator, value });
  assert.equal(A.testCondition(c('contains', 'urgent'), { message: 'Very URGENTLY needed' }), true);
  assert.equal(A.testCondition(c('containsWord', 'urgent'), { message: 'Very URGENTLY needed' }), false);
  assert.equal(A.testCondition(c('containsWord', 'urgent'), { message: 'it is (urgent).' }), true);
  assert.equal(A.testCondition(c('equals', 'hello'), { message: '  HELLO ' }), true);
  assert.equal(A.testCondition(c('equals', 'hello'), { message: 'hello there' }), false);
  assert.equal(A.testCondition({ field: 'message', operator: 'containsWord', value: 'a.b' }, { message: 'axb' }), false); // value is not a regex
});

test('disabled rules and other events do not run', () => {
  fresh();
  const rs = rules().map((r) => ({ ...r, enabled: false }));
  assert.equal(go(normal, { rules: rs }).ran.length, 0);
  assert.equal(A.run(rules(), 'something.else', normal, { now: () => NOW }).ran.length, 0);
  assert.deepEqual(A.getLog(), []);
});

test('templates: placeholders filled, unknown ones empty, HTML is kept as plain text', () => {
  assert.equal(A.template('Hi {{name}} / {{nope}}!', { name: 'Ann' }), 'Hi Ann / !');
  fresh();
  go({ name: '<img src=x onerror=alert(1)>', email: 'a@b.co', message: 'hello there friend' });
  assert.equal(tickets()[0].title, 'Website enquiry from <img src=x onerror=alert(1)>'); // stored as text; pages render it with textContent
});

test('damaged Help Desk data: the action fails safely, is logged, data is untouched, the CRM lead is still created', () => {
  fresh();
  A._setRaw(A.KEYS.tickets, '{not json');
  const r = go(urgent);
  assert.equal(A._getRaw(A.KEYS.tickets), '{not json');
  const [std, urg] = r.ran;
  assert.deepEqual(std.actions.map((a) => a.status), ['done', 'error']);
  assert.match(std.actions[1].detail, /^Failed:/);
  assert.deepEqual(urg.actions.map((a) => a.status), ['skipped', 'done']); // escalation skipped, alert still queued
  assert.ok(Crm.getData().leads.some((l) => l.email === urgent.email));
  const s = A.summarize(r);
  assert.equal(s.ticketId, null);
  assert.equal(s.leadId, 'L-004');
  assert.equal(s.errors.length, 1);
});

test('Help Desk data that is valid JSON but not a list is refused, not overwritten', () => {
  fresh();
  A._setRaw(A.KEYS.tickets, '{"a":1}');
  const r = go(normal);
  assert.equal(A._getRaw(A.KEYS.tickets), '{"a":1}');
  assert.equal(r.ran[0].actions[1].status, 'error');
});

test('no CRM on the page: that action is logged as an error and the ticket is still created', () => {
  fresh();
  const r = go(normal, { crm: () => null });
  assert.deepEqual(r.ran[0].actions.map((a) => a.status), ['error', 'done']);
  assert.match(r.ran[0].actions[0].detail, /CRM module is not loaded/);
  assert.equal(tickets().length, 1);
});

test('summarize reports lead, ticket, priority, escalation and alert count', () => {
  fresh();
  assert.deepEqual(A.summarize(go(urgent)), { leadId: 'L-004', ticketId: 'HD-001', priority: 'P1', escalated: true, alerts: 1, rulesRun: 2, errors: [] });
  fresh();
  assert.deepEqual(A.summarize(go(normal)), { leadId: 'L-004', ticketId: 'HD-001', priority: 'P3', escalated: false, alerts: 0, rulesRun: 1, errors: [] });
});

test('loadRules: uses rules.json when fetch works', async () => {
  const r = await A.loadRules({ fetchFn: async () => ({ ok: true, json: async () => RULES_FILE }) });
  assert.equal(r.source, 'rules.json');
  assert.equal(r.rules.length, 2);
});

test('loadRules: falls back safely when fetch fails (file://), returns an error status, or sends bad JSON', async () => {
  const cases = [
    async () => { throw new TypeError('Failed to fetch'); },
    async () => ({ ok: false, status: 404, json: async () => ({}) }),
    async () => ({ ok: true, json: async () => { throw new SyntaxError('bad json'); } }),
    async () => ({ ok: true, json: async () => ({ rules: 'nope' }) }),
    async () => ({ ok: true, json: async () => ({ rules: [{ id: 'x' }] }) }),
  ];
  for (const fetchFn of cases) {
    const r = await A.loadRules({ fetchFn });
    assert.equal(r.source, 'fallback');
    assert.deepEqual(r.rules.map((x) => x.id), ['standard-enquiry', 'urgent-keyword']);
    assert.ok(r.note);
  }
  const none = await A.loadRules({ fetchFn: null });
  assert.equal(none.source, 'fallback'); // no fetch at all
});

test('validateRules drops bad rules with a reason and keeps good ones', () => {
  const v = A.validateRules({
    rules: [
      RULES_FILE.rules[0],
      { id: 'standard-enquiry', name: 'dup', trigger: { event: 'e' }, actions: [{ type: 'outbox.addAlert' }] },
      { id: 'b', name: 'bad action', trigger: { event: 'e' }, actions: [{ type: 'shell.run' }] },
      { id: 'c', name: 'bad op', trigger: { event: 'e' }, conditions: [{ field: 'message', operator: 'regex', value: 'x' }], actions: [{ type: 'outbox.addAlert' }] },
      { id: 'd', name: 'bad field', trigger: { event: 'e' }, conditions: [{ field: 'secret', operator: 'contains', value: 'x' }], actions: [{ type: 'outbox.addAlert' }] },
      { name: 'no id', trigger: { event: 'e' }, actions: [{ type: 'outbox.addAlert' }] },
      { id: 'e', name: 'no actions', trigger: { event: 'e' }, actions: [] },
      null,
    ],
  });
  assert.deepEqual(v.rules.map((r) => r.id), ['standard-enquiry']);
  assert.equal(v.warnings.length, 7);
  assert.match(v.warnings.join(' '), /duplicate id/);
  assert.match(v.warnings.join(' '), /unknown action type "shell\.run"/);
});

test('Outbox and log: keep the latest entries only, and can be cleared', () => {
  fresh();
  const many = A.validateRules({ rules: [{ id: 'x', name: 'Always alert', trigger: { event: 'enquiry.submitted' }, actions: [{ type: 'outbox.addAlert', params: { subject: 'hi' } }] }] }).rules;
  for (let i = 0; i < 230; i++) go(normal, { rules: many });
  assert.equal(A.getOutbox().length, 100);
  assert.equal(A.getLog().length, 200);
  assert.equal(A.getLog().at(-1).id, 'LOG-230'); // numbering continues; only the oldest entries are dropped
  A.clearOutbox();
  A.clearLog();
  assert.deepEqual([A.getOutbox(), A.getLog()], [[], []]);
});

test('trigger(): loads rules then runs them (fetch failure still works through the fallback)', async () => {
  fresh();
  const r = await A.trigger(A.EVENT_SUBMITTED, urgent, { fetchFn: async () => { throw new Error('file://'); }, now: () => NOW });
  assert.equal(r.ran.length, 2);
  assert.equal(tickets()[0].priority, 'P1');
});

test('damaged Outbox/log storage does not break a run', () => {
  fresh();
  A._setRaw(A.KEYS.outbox, '%%%');
  A._setRaw(A.KEYS.log, '{"x":1}');
  const r = go(urgent);
  assert.equal(r.ran.length, 2);
  assert.equal(A.getOutbox().length, 1);
  assert.equal(A.getLog().length, 2);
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
