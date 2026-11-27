'use strict';
// automation.js - a small rules-driven automation engine for website enquiries.
// Rules come from rules.json (data, not code). The engine only knows generic building blocks:
// conditions, action types and {{templates}}. Everything is a SIMULATION: no real emails or
// messages are sent, and all data is fake. No libraries.
(() => {
  const CFG = globalThis.NorthlightConfig; // shared settings (config.js); defaults below if it is not loaded
  const KEYS = CFG
    ? { outbox: CFG.storageKeys.automationOutbox, log: CFG.storageKeys.automationLog, tickets: CFG.storageKeys.helpdesk }
    : { outbox: 'automation.outbox.v1', log: 'automation.log.v1', tickets: 'helpdesk.tickets.v1' };
  const EVENT_SUBMITTED = 'enquiry.submitted';
  const FIELDS = ['name', 'email', 'message'];
  const OPERATORS = ['containsWord', 'contains', 'equals'];
  const LEVELS = ['high', 'medium', 'low'];
  const PRIORITY_LEVELS = { P1: ['high', 'high'], P2: ['medium', 'medium'], P3: ['low', 'medium'] };
  const PRIORITY = {
    high: { high: 'P1', medium: 'P1', low: 'P2' },
    medium: { high: 'P1', medium: 'P2', low: 'P3' },
    low: { high: 'P2', medium: 'P3', low: 'P3' },
  };
  const OUTBOX_MAX = 100;
  const LOG_MAX = 200;

  // Used only when rules.json cannot be loaded (for example when a page is opened from file://).
  // A test checks that this copy stays identical to rules.json.
  const FALLBACK_RULES = {
    version: 1,
    description: 'Automation rules for website enquiries. Rules run in order; later rules can use what earlier rules created. Everything here is a simulation: no real emails or messages are sent.',
    rules: [
      {
        id: 'standard-enquiry',
        name: 'Standard enquiry',
        description: 'Every website enquiry becomes a CRM lead and a Help Desk ticket.',
        enabled: true,
        trigger: { event: 'enquiry.submitted' },
        conditions: [],
        actions: [
          { type: 'crm.createLead', params: { name: '{{name}}', email: '{{email}}', company: 'Unknown company', source: 'Website contact form' } },
          {
            type: 'helpdesk.createTicket',
            params: {
              requester: '{{name}}', title: 'Website enquiry from {{name}}',
              description: '{{message}}\n\nContact: {{email}} (website contact form)', impact: 'low', urgency: 'medium',
            },
          },
        ],
      },
      {
        id: 'urgent-keyword',
        name: 'Urgent keyword',
        description: 'If the message contains the word "urgent" (any capitalisation), escalate the ticket to P1 and add a simulated alert to the Outbox.',
        enabled: true,
        trigger: { event: 'enquiry.submitted' },
        conditions: [{ field: 'message', operator: 'containsWord', value: 'urgent' }],
        actions: [
          { type: 'helpdesk.escalatePriority', params: { priority: 'P1', note: 'Priority escalated to P1 by automation: the message contains the word "urgent".' } },
          {
            type: 'outbox.addAlert',
            params: {
              channel: 'Email (simulated)', to: 'it-oncall@northlight.example', subject: 'URGENT website enquiry from {{name}}',
              body: '{{name}} ({{email}}) sent an urgent enquiry. Ticket {{ticketId}} was escalated to P1.\n\nMessage: {{message}}',
            },
          },
        ],
      },
    ],
  };

  // ---------- storage ----------
  const memoryStore = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  const pickStore = () => {
    if (typeof document === 'undefined') return memoryStore();
    try {
      window.localStorage.setItem('__t', '1');
      window.localStorage.removeItem('__t');
      return window.localStorage;
    } catch {
      return memoryStore();
    }
  };
  let store = pickStore();

  function readList(key) {
    try {
      const v = JSON.parse(store.getItem(key));
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  function writeList(key, list) {
    try { store.setItem(key, JSON.stringify(list)); } catch { /* storage full or blocked */ }
  }
  const pad = (n) => String(n).padStart(3, '0');
  function nextId(prefix, list) {
    let max = 0;
    for (const x of list) {
      const m = x && typeof x.id === 'string' && new RegExp(`^${prefix}-(\\d+)$`).exec(x.id);
      if (m && Number(m[1]) > max) max = Number(m[1]);
    }
    return `${prefix}-${pad(max + 1)}`;
  }
  const getOutbox = () => readList(KEYS.outbox);
  const getLog = () => readList(KEYS.log);
  const clearOutbox = () => writeList(KEYS.outbox, []);
  const clearLog = () => writeList(KEYS.log, []);

  // ---------- rules: validation and loading ----------
  function validateRules(doc) {
    const warnings = [];
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.rules)) return { rules: [], warnings: ['rules.json must contain a "rules" list.'] };
    const rules = [];
    const seen = new Set();
    doc.rules.forEach((r, i) => {
      const label = `Rule ${i + 1}${r && r.name ? ` (${r.name})` : ''}`;
      const problems = [];
      if (!r || typeof r !== 'object') { warnings.push(`${label} ignored: not an object.`); return; }
      if (typeof r.id !== 'string' || !r.id) problems.push('missing id');
      else if (seen.has(r.id)) problems.push(`duplicate id "${r.id}"`);
      if (typeof r.name !== 'string' || !r.name) problems.push('missing name');
      if (!r.trigger || typeof r.trigger.event !== 'string') problems.push('missing trigger.event');
      const conds = r.conditions === undefined ? [] : r.conditions;
      if (!Array.isArray(conds)) problems.push('conditions must be a list');
      else {
        for (const c of conds) {
          if (!c || !FIELDS.includes(c.field)) problems.push(`unknown condition field "${c && c.field}"`);
          else if (!OPERATORS.includes(c.operator)) problems.push(`unknown operator "${c.operator}"`);
          else if (typeof c.value !== 'string' || !c.value) problems.push('condition needs a text value');
        }
      }
      if (!Array.isArray(r.actions) || !r.actions.length) problems.push('needs at least one action');
      else {
        for (const a of r.actions) {
          if (!a || !Object.prototype.hasOwnProperty.call(ACTIONS, a.type)) problems.push(`unknown action type "${a && a.type}"`);
        }
      }
      if (problems.length) { warnings.push(`${label} ignored: ${problems.join('; ')}.`); return; }
      seen.add(r.id);
      rules.push({ ...r, conditions: conds, enabled: r.enabled !== false });
    });
    return { rules, warnings };
  }

  // Loads rules.json; falls back to the built-in copy when fetch is unavailable or fails (e.g. file://).
  async function loadRules(opts = {}) {
    const fetchFn = opts.fetchFn || (typeof fetch === 'function' ? fetch : null);
    const url = opts.url || 'rules.json';
    const fallback = (why) => ({ ...validateRules(FALLBACK_RULES), source: 'fallback', note: why });
    if (!fetchFn) return fallback('fetch is not available');
    try {
      const res = await fetchFn(url, { cache: 'no-store' });
      if (!res.ok) return fallback(`rules.json returned HTTP ${res.status}`);
      const doc = await res.json();
      const v = validateRules(doc);
      if (!v.rules.length) return { ...fallback('rules.json had no usable rules'), warnings: v.warnings };
      return { ...v, source: 'rules.json', note: '' };
    } catch (e) {
      return fallback('rules.json could not be loaded (for example when a page is opened from a file)');
    }
  }

  // ---------- conditions and templates ----------
  const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function testCondition(c, payload) {
    const text = String(payload[c.field] == null ? '' : payload[c.field]).toLowerCase();
    const v = c.value.toLowerCase();
    if (c.operator === 'contains') return text.includes(v);
    if (c.operator === 'equals') return text.trim() === v;
    return new RegExp(`(^|[^\\p{L}\\p{N}_])${esc(v)}($|[^\\p{L}\\p{N}_])`, 'u').test(text); // containsWord
  }
  function describeCondition(c) {
    const how = { containsWord: 'contains the word', contains: 'contains the text', equals: 'equals' }[c.operator];
    return `${c.field} ${how} "${c.value}" (any capitalisation)`;
  }
  function template(text, vars) {
    return String(text == null ? '' : text).replace(/\{\{(\w+)\}\}/g, (m, k) => (vars[k] == null ? '' : String(vars[k])));
  }
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

  // ---------- action types ----------
  function readTickets() {
    const raw = store.getItem(KEYS.tickets);
    if (raw === null) return [];
    const list = JSON.parse(raw); // throws on damaged data; the caller records the error and nothing is overwritten
    if (!Array.isArray(list)) throw new Error('existing Help Desk ticket data is not a list');
    return list;
  }
  const defaultCrm = () => {
    const C = globalThis.Crm;
    if (!C) return null;
    C.init(); // loads (or seeds) the CRM data so the new lead joins it
    return C;
  };

  const ACTIONS = {
    'crm.createLead': (p, ctx, env) => {
      const crm = env.crm();
      if (!crm) throw new Error('the CRM module is not loaded on this page');
      const r = crm.addLead({
        name: template(p.name || '{{name}}', env.vars(ctx)), email: template(p.email || '{{email}}', env.vars(ctx)),
        company: template(p.company || 'Unknown company', env.vars(ctx)), source: template(p.source || 'Website contact form', env.vars(ctx)),
      });
      if (!r.ok) throw new Error(r.errors ? Object.values(r.errors).join(' ') : r.error);
      ctx.lead = r.lead;
      return { detail: `Created CRM lead ${r.lead.id} (${r.lead.name})` };
    },
    'helpdesk.createTicket': (p, ctx, env) => {
      const vars = env.vars(ctx);
      const impact = LEVELS.includes(p.impact) ? p.impact : 'low';
      const urgency = LEVELS.includes(p.urgency) ? p.urgency : 'medium';
      const list = readTickets();
      const ticket = {
        id: nextId('HD', list), requester: clip(template(p.requester || '{{name}}', vars), 80),
        title: clip(template(p.title || 'Website enquiry from {{name}}', vars), 120),
        description: clip(template(p.description || '{{message}}', vars), 1000),
        impact, urgency, priority: PRIORITY[impact][urgency], status: 'New',
        createdAt: env.now(), respondedAt: null, resolvedAt: null, notes: [],
      };
      list.push(ticket);
      store.setItem(KEYS.tickets, JSON.stringify(list));
      ctx.ticket = { id: ticket.id, priority: ticket.priority };
      return { detail: `Created Help Desk ticket ${ticket.id} (${ticket.priority})` };
    },
    'helpdesk.escalatePriority': (p, ctx, env) => {
      if (!ctx.ticket) return { skipped: 'no Help Desk ticket was created in this run' };
      const target = PRIORITY_LEVELS[p.priority] ? p.priority : 'P1';
      const rank = { P1: 1, P2: 2, P3: 3 };
      if (rank[ctx.ticket.priority] <= rank[target]) return { skipped: `${ctx.ticket.id} is already ${ctx.ticket.priority}` };
      const list = readTickets();
      const t = list.find((x) => x && x.id === ctx.ticket.id);
      if (!t) throw new Error(`ticket ${ctx.ticket.id} was not found`);
      const from = t.priority;
      [t.impact, t.urgency] = PRIORITY_LEVELS[target];
      t.priority = target;
      if (!Array.isArray(t.notes)) t.notes = [];
      t.notes.push({ author: 'Automation', text: template(p.note || `Priority escalated to ${target} by automation.`, env.vars(ctx)), at: env.now() });
      store.setItem(KEYS.tickets, JSON.stringify(list));
      ctx.ticket.priority = target;
      ctx.escalated = true;
      return { detail: `Escalated ticket ${t.id} from ${from} to ${target}` };
    },
    'outbox.addAlert': (p, ctx, env, rule) => {
      const vars = env.vars(ctx);
      const list = getOutbox();
      const item = {
        id: nextId('OB', list), at: env.now(), ruleId: rule.id, ruleName: rule.name,
        channel: clip(template(p.channel || 'Email (simulated)', vars), 40), to: clip(template(p.to || '', vars), 80),
        subject: clip(template(p.subject || 'Alert', vars), 140), body: clip(template(p.body || '', vars), 1200),
        status: 'Simulated - not sent',
      };
      list.push(item);
      writeList(KEYS.outbox, list.slice(-OUTBOX_MAX));
      ctx.alerts = (ctx.alerts || 0) + 1;
      return { detail: `Added simulated alert ${item.id} to the Outbox (nothing was sent)` };
    },
  };

  // ---------- engine ----------
  // Runs every enabled rule for the event whose conditions match; logs each rule that runs.
  function run(rules, event, payload, opts = {}) {
    const now = opts.now || (() => Date.now());
    const env = {
      now, crm: opts.crm || defaultCrm,
      vars: (ctx) => ({ ...payload, ticketId: ctx.ticket ? ctx.ticket.id : '', leadId: ctx.lead ? ctx.lead.id : '' }),
    };
    const ctx = {};
    const ran = [];
    for (const rule of rules) {
      if (!rule.enabled || rule.trigger.event !== event) continue;
      const conditions = rule.conditions.map((c) => ({ text: describeCondition(c), matched: testCondition(c, payload) }));
      if (!conditions.every((c) => c.matched)) continue;
      const actions = [];
      for (const a of rule.actions) {
        try {
          const r = ACTIONS[a.type](a.params || {}, ctx, env, rule);
          actions.push(r.skipped ? { type: a.type, status: 'skipped', detail: `Skipped: ${r.skipped}` } : { type: a.type, status: 'done', detail: r.detail });
        } catch (e) {
          actions.push({ type: a.type, status: 'error', detail: `Failed: ${e && e.message ? e.message : 'unknown error'}` });
        }
      }
      const log = getLog();
      const entry = {
        id: nextId('LOG', log), at: now(), ruleId: rule.id, ruleName: rule.name,
        trigger: { event, summary: `${clip(String(payload.name || ''), 60)} <${clip(String(payload.email || ''), 80)}>`, excerpt: clip(String(payload.message || ''), 80), conditions },
        actions,
      };
      writeList(KEYS.log, [...log, entry].slice(-LOG_MAX));
      ran.push(entry);
    }
    return { ctx, ran };
  }

  async function trigger(event, payload, opts = {}) {
    const loaded = opts.rules ? { rules: opts.rules } : await loadRules(opts);
    return run(loaded.rules, event, payload, opts);
  }

  // A short, human-friendly summary of what a run did.
  function summarize(result) {
    const errors = [];
    for (const e of result.ran) for (const a of e.actions) if (a.status === 'error') errors.push(a.detail);
    return {
      leadId: result.ctx.lead ? result.ctx.lead.id : null, ticketId: result.ctx.ticket ? result.ctx.ticket.id : null,
      priority: result.ctx.ticket ? result.ctx.ticket.priority : null, escalated: Boolean(result.ctx.escalated),
      alerts: result.ctx.alerts || 0, rulesRun: result.ran.length, errors,
    };
  }

  const api = {
    EVENT_SUBMITTED, KEYS, FALLBACK_RULES, ACTION_TYPES: Object.keys(ACTIONS),
    validateRules, loadRules, run, trigger, summarize, testCondition, describeCondition, template,
    getOutbox, getLog, clearOutbox, clearLog,
    _useMemoryStorage: () => { store = memoryStore(); },
    _setRaw: (key, text) => store.setItem(key, text),
    _getRaw: (key) => store.getItem(key),
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;
  window.Automation = api;

  // ============================ Dashboard UI (automation.html) ============================
  const $ = (id) => document.getElementById(id);
  if (!$('rules-list')) return; // other pages only need the engine
  const el = (tag, props = {}, kids = []) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const c of [].concat(kids)) n.append(c);
    return n;
  };
  const clear = (n) => { while (n.firstChild) n.removeChild(n.firstChild); };
  const fmt = (ts) => new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' });
  const say = (m) => { $('status').textContent = m; };
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  let loaded = { rules: [], warnings: [], source: '', note: '' };

  function describeAction(a) {
    const p = a.params || {};
    switch (a.type) {
      case 'crm.createLead': return `Create a CRM lead (source: ${p.source || 'Website contact form'})`;
      case 'helpdesk.createTicket': return `Create a Help Desk ticket (impact ${p.impact || 'low'}, urgency ${p.urgency || 'medium'})`;
      case 'helpdesk.escalatePriority': return `Escalate the ticket to ${p.priority || 'P1'}`;
      case 'outbox.addAlert': return `Add a simulated alert to the Outbox (to ${p.to || 'nobody'})`;
      default: return a.type;
    }
  }

  function renderRules() {
    const list = $('rules-list');
    clear(list);
    $('rules-source').textContent = loaded.source === 'rules.json'
      ? 'Loaded from rules.json.'
      : `Using the built-in copy of the rules. ${loaded.note}.`;
    const warn = $('rules-warning');
    warn.textContent = loaded.warnings.length ? `Some rules were ignored: ${loaded.warnings.join(' ')}` : '';
    for (const r of loaded.rules) {
      const li = el('li', { class: `ticket ${r.enabled ? 'stage-Won' : 'stage-Lead'}` });
      li.append(el('div', { class: 'ticket-top' }, [
        el('span', { class: 'ticket-id', text: r.id }), el('span', { class: 'ticket-title', text: r.name }),
        el('span', { class: `badge ${r.enabled ? 's-done' : 'st-Lead'}`, text: r.enabled ? 'Active' : 'Disabled' }),
      ]));
      if (r.description) li.append(el('p', { class: 'ticket-desc', text: r.description }));
      li.append(el('p', { class: 'meta', text: `When: ${r.trigger.event === EVENT_SUBMITTED ? 'a website enquiry is submitted' : r.trigger.event}` }));
      li.append(el('p', { class: 'meta', text: r.conditions.length ? `If: ${r.conditions.map(describeCondition).join(' and ')}` : 'If: always (no conditions)' }));
      const ul = el('ol', { class: 'action-list' });
      r.actions.forEach((a) => ul.append(el('li', { text: describeAction(a) })));
      li.append(el('h3', { class: 'notes-title', text: 'Then:' }), ul);
      list.append(li);
    }
    $('rules-empty').hidden = loaded.rules.length > 0;
  }

  function renderOutbox() {
    const items = getOutbox().slice().reverse();
    const list = $('outbox-list');
    clear(list);
    $('outbox-empty').hidden = items.length > 0;
    $('clear-outbox').disabled = items.length === 0;
    for (const o of items) {
      const li = el('li', { class: 'ticket p-P1' });
      li.append(el('div', { class: 'ticket-top' }, [
        el('span', { class: 'ticket-id', text: o.id }), el('span', { class: 'ticket-title', text: o.subject }),
        el('span', { class: 'badge simulated', text: 'SIMULATED - NOT SENT' }),
      ]));
      li.append(el('p', { class: 'meta', text: `${o.channel} to ${o.to || '-'} · ${fmt(o.at)} · from rule "${o.ruleName}"` }));
      li.append(el('p', { class: 'ticket-desc', text: o.body }));
      list.append(li);
    }
  }

  function renderLog() {
    const entries = getLog().slice().reverse();
    const list = $('log-list');
    clear(list);
    $('log-empty').hidden = entries.length > 0;
    $('clear-log').disabled = entries.length === 0;
    for (const e of entries) {
      const failed = e.actions.some((a) => a.status === 'error');
      const li = el('li', { class: `ticket ${failed ? 'p-P1' : 'p-P3'}` });
      li.append(el('div', { class: 'ticket-top' }, [
        el('span', { class: 'ticket-id', text: e.id }), el('span', { class: 'ticket-title', text: `Rule ran: ${e.ruleName}` }),
        el('span', { class: 'meta', text: fmt(e.at) }),
      ]));
      const t = e.trigger;
      li.append(el('p', { class: 'meta', text: `Trigger: ${t.event} from ${t.summary}. Message: "${t.excerpt}"` }));
      li.append(el('p', { class: 'meta', text: t.conditions.length ? `Conditions: ${t.conditions.map((c) => `${c.text} - ${c.matched ? 'matched' : 'not matched'}`).join('; ')}` : 'Conditions: none' }));
      const ul = el('ul', { class: 'action-list' });
      for (const a of e.actions) ul.append(el('li', { class: a.status === 'error' ? 'error' : '', text: `[${a.status}] ${a.detail}` }));
      li.append(ul);
      list.append(li);
    }
  }
  const renderAll = () => { renderRules(); renderOutbox(); renderLog(); };

  function wire() {
    const names = ['name', 'email', 'message'];
    const input = (n) => $(`t-${n}`);
    const setErr = (n, msg) => { $(`t-${n}-error`).textContent = msg; if (msg) input(n).setAttribute('aria-invalid', 'true'); else input(n).removeAttribute('aria-invalid'); };
    names.forEach((n) => input(n).addEventListener('input', () => setErr(n, '')));
    const fill = (name, email, message) => { input('name').value = name; input('email').value = email; input('message').value = message; names.forEach((n) => setErr(n, '')); };
    $('fill-normal').addEventListener('click', () => fill('Test Person', 'test.person@example.com', 'We would like a quote for a new logo and website.'));
    $('fill-urgent').addEventListener('click', () => fill('Urgent Tester', 'urgent.tester@example.com', 'URGENT: our shop website is down and we need help today.'));
    $('test-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = {};
      names.forEach((n) => { v[n] = input(n).value.trim(); });
      const errs = {};
      if (!v.name) errs.name = 'Enter a name.';
      if (!v.email) errs.email = 'Enter an email address.'; else if (!EMAIL_RE.test(v.email)) errs.email = 'Enter a valid email address.';
      if (!v.message) errs.message = 'Enter a message.';
      names.forEach((n) => setErr(n, errs[n] || ''));
      const bad = names.find((n) => errs[n]);
      if (bad) { input(bad).focus(); return; }
      const result = await trigger(EVENT_SUBMITTED, v, { rules: loaded.rules });
      const s = summarize(result);
      say(`Test run finished: ${s.rulesRun} rule(s) ran. ${s.ticketId ? `Ticket ${s.ticketId} (${s.priority}). ` : ''}${s.leadId ? `Lead ${s.leadId}. ` : ''}${s.alerts ? `${s.alerts} simulated alert(s) in the Outbox. ` : ''}${s.errors.length ? `Problems: ${s.errors.join(' ')}` : ''}`.trim());
      renderAll();
    });
    $('clear-outbox').addEventListener('click', () => { if (window.confirm('Clear all Outbox alerts?')) { clearOutbox(); say('Outbox cleared.'); renderOutbox(); } });
    $('clear-log').addEventListener('click', () => { if (window.confirm('Clear the execution log?')) { clearLog(); say('Execution log cleared.'); renderLog(); } });
    window.addEventListener('storage', () => { renderOutbox(); renderLog(); });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    wire();
    loaded = await loadRules();
    renderAll();
  });
})();
