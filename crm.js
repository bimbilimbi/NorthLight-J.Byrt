'use strict';
// crm.js - small browser-based CRM: leads, accounts, contacts, opportunities, support cases.
// Data lives in localStorage (key crm.data.v1). All data is fake. No libraries; the chart is inline SVG.
(() => {
  const CFG = globalThis.NorthlightConfig; // shared settings (config.js); defaults below if it is not loaded
  const KEY = CFG ? CFG.storageKeys.crm : 'crm.data.v1';
  const STAGES = ['Lead', 'Qualified', 'Quote', 'Won', 'Lost'];
  const CONVERT_STAGES = ['Qualified', 'Quote'];
  const OPEN_STAGES = ['Lead', 'Qualified', 'Quote'];
  const PRIORITIES = ['P1', 'P2', 'P3'];
  const CASE_STATUSES = ['Open', 'In progress', 'Resolved'];
  const DEFAULT_DUE_HOURS = { P1: 1, P2: 4, P3: 24 };
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const HOUR = 3600000;
  const MAX_VALUE = 10000000;

  // ---------- storage ----------
  const memoryStore = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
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
  let clock = () => Date.now();
  const emptyData = () => ({ leads: [], accounts: [], contacts: [], opps: [], cases: [], seq: { L: 0, A: 0, C: 0, O: 0, S: 0 } });
  let data = emptyData();

  const save = () => {
    try { store.setItem(KEY, JSON.stringify(data)); } catch { /* keep working in memory */ }
  };
  const nextId = (p) => {
    data.seq[p] = (data.seq[p] || 0) + 1;
    return `${p}-${String(data.seq[p]).padStart(3, '0')}`;
  };
  const fixSeq = () => {
    const lists = { L: data.leads, A: data.accounts, C: data.contacts, O: data.opps, S: data.cases };
    for (const [p, list] of Object.entries(lists)) {
      for (const x of list) {
        const n = parseInt(String(x.id).slice(2), 10);
        if (n > (data.seq[p] || 0)) data.seq[p] = n;
      }
    }
  };

  function load() {
    try {
      const d = JSON.parse(store.getItem(KEY));
      if (!d || typeof d !== 'object') return false;
      const arr = (k, ok) => (Array.isArray(d[k]) ? d[k].filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && ok(x)) : []);
      data = {
        leads: arr('leads', (x) => typeof x.name === 'string' && (x.status === 'New' || x.status === 'Converted')),
        accounts: arr('accounts', (x) => typeof x.name === 'string'),
        contacts: arr('contacts', (x) => typeof x.name === 'string'),
        opps: arr('opps', (x) => typeof x.title === 'string' && STAGES.includes(x.stage)),
        cases: arr('cases', (x) => typeof x.subject === 'string' && PRIORITIES.includes(x.priority) && CASE_STATUSES.includes(x.status) && Number.isFinite(x.due)),
        seq: { L: 0, A: 0, C: 0, O: 0, S: 0, ...(d.seq && typeof d.seq === 'object' ? d.seq : {}) },
      };
      fixSeq();
      return true;
    } catch {
      return false;
    }
  }

  function seed() {
    const now = clock();
    data = emptyData();
    const leads = [
      ['Hannah Brooks', 'Brightside Bakery', 'hannah@brightside-bakery.example', 'Website enquiry'],
      ['Marcus Webb', 'Harbor & Pine Outfitters', 'marcus@harborpine.example', 'Referral'],
      ['Yuki Tanaka', 'Fernhill Wellness Studio', 'yuki@fernhill-wellness.example', 'Trade show'],
    ];
    leads.forEach((l, i) => {
      data.leads.push({ id: nextId('L'), name: l[0], company: l[1], email: l[2], source: l[3], status: 'New', createdAt: now - (i + 1) * 20 * HOUR, convertedTo: null });
    });
    // One open case that is already past its due time, so the overdue highlight is visible.
    data.cases.push({
      id: nextId('S'), subject: 'Logo files will not open in the print shop software', customer: 'Brightside Bakery',
      priority: 'P2', status: 'Open', due: now - 2 * HOUR, createdAt: now - 6 * HOUR, resolvedAt: null,
    });
    save();
  }

  function init() {
    if (!load()) seed();
    return data;
  }

  // ---------- validation helpers ----------
  const str = (x) => String(x == null ? '' : x).trim();
  const bad = (errors) => ({ ok: false, errors });
  const failMsg = (error) => ({ ok: false, error });
  const hasErrors = (e) => Object.keys(e).length > 0;
  function needText(e, key, val, max, msg) {
    if (!val) e[key] = msg;
    else if (val.length > max) e[key] = `Use ${max} characters or fewer.`;
  }
  function parseValue(raw) {
    const s = str(raw);
    if (s === '') return 0;
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 && n <= MAX_VALUE ? Math.round(n) : NaN;
  }
  const find = (list, id) => list.find((x) => x.id === id) || null;

  // ---------- leads, accounts, contacts ----------
  function addLead(v) {
    const e = {};
    const name = str(v.name), company = str(v.company), email = str(v.email), source = str(v.source);
    needText(e, 'name', name, 80, "Enter the lead's name.");
    needText(e, 'company', company, 80, 'Enter the company name.');
    if (email && (email.length > 120 || !EMAIL_RE.test(email))) e.email = 'Enter a valid email address, like name@example.com.';
    if (source.length > 40) e.source = 'Use 40 characters or fewer.';
    if (hasErrors(e)) return bad(e);
    const lead = { id: nextId('L'), name, company, email, source: source || 'Other', status: 'New', createdAt: clock(), convertedTo: null };
    data.leads.push(lead);
    save();
    return { ok: true, lead };
  }
  function deleteLead(id) {
    const l = find(data.leads, id);
    if (!l) return failMsg('Lead not found.');
    if (l.status !== 'New') return failMsg('A converted lead is kept as a record and cannot be deleted.');
    data.leads = data.leads.filter((x) => x.id !== id);
    save();
    return { ok: true };
  }

  // Creates a linked Account, Contact and Opportunity and marks the lead as Converted.
  function convertLead(id, opts = {}) {
    const lead = find(data.leads, id);
    if (!lead) return failMsg('Lead not found.');
    if (lead.status !== 'New') return failMsg('This lead has already been converted.');
    const e = {};
    const stage = opts.stage || 'Qualified';
    if (!CONVERT_STAGES.includes(stage)) e.stage = 'Choose Qualified or Quote.';
    const value = parseValue(opts.value);
    if (Number.isNaN(value)) e.value = 'Enter a value between 0 and 10,000,000.';
    const title = str(opts.title) || `${lead.company} - new project`;
    if (title.length > 100) e.title = 'Use 100 characters or fewer.';
    if (hasErrors(e)) return bad(e);

    const now = clock();
    let account = data.accounts.find((a) => a.name.toLowerCase() === lead.company.toLowerCase());
    const reusedAccount = Boolean(account);
    if (!account) {
      account = { id: nextId('A'), name: lead.company, industry: '', createdAt: now };
      data.accounts.push(account);
    }
    const contact = { id: nextId('C'), name: lead.name, email: lead.email, accountId: account.id, leadId: lead.id, createdAt: now };
    data.contacts.push(contact);
    const opp = {
      id: nextId('O'), title, accountId: account.id, contactId: contact.id, value, stage, reason: '',
      createdAt: now, closedAt: null, leadId: lead.id,
    };
    data.opps.push(opp);
    lead.status = 'Converted';
    lead.convertedTo = { accountId: account.id, contactId: contact.id, oppId: opp.id };
    save();
    return { ok: true, account, contact, opp, reusedAccount };
  }

  function addAccount(v) {
    const e = {};
    const name = str(v.name), industry = str(v.industry);
    needText(e, 'name', name, 80, 'Enter the account name.');
    if (industry.length > 60) e.industry = 'Use 60 characters or fewer.';
    if (!e.name && data.accounts.some((a) => a.name.toLowerCase() === name.toLowerCase())) e.name = 'An account with this name already exists.';
    if (hasErrors(e)) return bad(e);
    const account = { id: nextId('A'), name, industry, createdAt: clock() };
    data.accounts.push(account);
    save();
    return { ok: true, account };
  }
  function deleteAccount(id) {
    if (!find(data.accounts, id)) return failMsg('Account not found.');
    if (data.opps.some((o) => o.accountId === id)) return failMsg('Delete or move the account\'s opportunities first.');
    data.accounts = data.accounts.filter((a) => a.id !== id);
    data.contacts = data.contacts.filter((c) => c.accountId !== id);
    save();
    return { ok: true };
  }
  function addContact(v) {
    const e = {};
    const name = str(v.name), email = str(v.email);
    needText(e, 'name', name, 80, "Enter the contact's name.");
    if (email && (email.length > 120 || !EMAIL_RE.test(email))) e.email = 'Enter a valid email address, like name@example.com.';
    if (!find(data.accounts, v.accountId)) e.account = 'Choose an account.';
    if (hasErrors(e)) return bad(e);
    const contact = { id: nextId('C'), name, email, accountId: v.accountId, leadId: null, createdAt: clock() };
    data.contacts.push(contact);
    save();
    return { ok: true, contact };
  }
  function deleteContact(id) {
    if (!find(data.contacts, id)) return failMsg('Contact not found.');
    data.contacts = data.contacts.filter((c) => c.id !== id);
    data.opps.forEach((o) => { if (o.contactId === id) o.contactId = null; });
    save();
    return { ok: true };
  }

  // ---------- opportunities ----------
  function addOpp(v) {
    const e = {};
    const title = str(v.title);
    needText(e, 'title', title, 100, 'Enter an opportunity title.');
    if (!find(data.accounts, v.accountId)) e.account = 'Choose an account.';
    const value = parseValue(v.value);
    if (Number.isNaN(value)) e.value = 'Enter a value between 0 and 10,000,000.';
    const stage = v.stage || 'Lead';
    if (!STAGES.includes(stage)) e.stage = 'Choose a stage.';
    if (hasErrors(e)) return bad(e);
    const closed = stage === 'Won' || stage === 'Lost';
    const opp = {
      id: nextId('O'), title, accountId: v.accountId, contactId: null, value, stage, reason: '',
      createdAt: clock(), closedAt: closed ? clock() : null, leadId: null,
    };
    data.opps.push(opp);
    save();
    return { ok: true, opp };
  }
  // Any stage change clears the outcome reason, because it described the previous outcome.
  function setStage(id, stage) {
    const o = find(data.opps, id);
    if (!o) return failMsg('Opportunity not found.');
    if (!STAGES.includes(stage)) return failMsg('Unknown stage.');
    if (o.stage !== stage) {
      o.stage = stage;
      o.reason = '';
      o.closedAt = stage === 'Won' || stage === 'Lost' ? clock() : null;
      save();
    }
    return { ok: true, opp: o };
  }
  function setReason(id, text) {
    const o = find(data.opps, id);
    if (!o) return failMsg('Opportunity not found.');
    if (o.stage !== 'Won' && o.stage !== 'Lost') return failMsg('A reason can only be recorded for Won or Lost deals.');
    const r = str(text);
    if (r.length > 140) return bad({ reason: 'Use 140 characters or fewer.' });
    o.reason = r;
    save();
    return { ok: true, opp: o };
  }
  function deleteOpp(id) {
    if (!find(data.opps, id)) return failMsg('Opportunity not found.');
    data.opps = data.opps.filter((o) => o.id !== id);
    save();
    return { ok: true };
  }
  function stageCounts() {
    const c = Object.fromEntries(STAGES.map((s) => [s, 0]));
    data.opps.forEach((o) => { c[o.stage]++; });
    return c;
  }
  function stats(now = clock()) {
    const sum = (list) => list.reduce((t, o) => t + (o.value || 0), 0);
    return {
      opps: data.opps.length,
      openValue: sum(data.opps.filter((o) => OPEN_STAGES.includes(o.stage))),
      wonValue: sum(data.opps.filter((o) => o.stage === 'Won')),
      openCases: data.cases.filter((c) => c.status !== 'Resolved').length,
      overdueCases: data.cases.filter((c) => caseInfo(c, now).overdue).length,
    };
  }

  // ---------- support cases ----------
  function addCase(v) {
    const e = {};
    const subject = str(v.subject), customer = str(v.customer);
    needText(e, 'subject', subject, 120, 'Describe the problem briefly.');
    needText(e, 'customer', customer, 80, 'Enter the customer name.');
    if (!PRIORITIES.includes(v.priority)) e.priority = 'Choose a priority.';
    if (!Number.isFinite(v.due)) e.due = 'Choose a due date and time.';
    if (hasErrors(e)) return bad(e);
    const c = { id: nextId('S'), subject, customer, priority: v.priority, status: 'Open', due: v.due, createdAt: clock(), resolvedAt: null };
    data.cases.push(c);
    save();
    return { ok: true, case: c };
  }
  function setCaseStatus(id, status) {
    const c = find(data.cases, id);
    if (!c) return failMsg('Case not found.');
    if (!CASE_STATUSES.includes(status)) return failMsg('Unknown status.');
    c.status = status;
    c.resolvedAt = status === 'Resolved' ? clock() : null;
    save();
    return { ok: true, case: c };
  }
  function deleteCase(id) {
    if (!find(data.cases, id)) return failMsg('Case not found.');
    data.cases = data.cases.filter((c) => c.id !== id);
    save();
    return { ok: true };
  }
  function fmtDuration(ms) {
    const m = Math.round(Math.abs(ms) / 60000);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60), r = m % 60;
    if (h < 24) return `${h} h${r ? ` ${r} min` : ''}`;
    return `${Math.floor(h / 24)} d ${h % 24} h`;
  }
  // A case is overdue when it is not Resolved and its due time has passed.
  function caseInfo(c, now = clock()) {
    if (c.status === 'Resolved') return { overdue: false, text: 'Resolved' };
    const diff = c.due - now;
    return diff < 0 ? { overdue: true, text: `Overdue by ${fmtDuration(diff)}` } : { overdue: false, text: `Due in ${fmtDuration(diff)}` };
  }

  const api = {
    STAGES, PRIORITIES, CASE_STATUSES, CONVERT_STAGES, DEFAULT_DUE_HOURS,
    init, addLead, deleteLead, convertLead, addAccount, deleteAccount, addContact, deleteContact,
    addOpp, setStage, setReason, deleteOpp, stageCounts, stats, addCase, setCaseStatus, deleteCase, caseInfo,
    getData: () => data, reset: () => { seed(); return data; },
    _useMemoryStorage: () => { store = memoryStore(); data = emptyData(); },
    _setClock: (fn) => { clock = fn; },
    _reload: () => load(),
    _setRaw: (text) => store.setItem(KEY, text),
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;
  window.Crm = api;

  // ============================ UI ============================
  const $ = (id) => document.getElementById(id);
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
  const say = (msg) => { $('status').textContent = msg; };
  const money = (n) => Number(n || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const fmtDate = (ts) => new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const accountName = (id) => (find(data.accounts, id) || { name: '(deleted account)' }).name;
  const contactName = (id) => (find(data.contacts, id) || { name: '-' }).name;

  let pendingFocus = null;
  const openConvert = new Set();

  // ----- chart (plain inline SVG) -----
  const SVGNS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs = {}, text) => {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text !== undefined) n.textContent = text;
    return n;
  };
  function renderChart() {
    const counts = stageCounts();
    const max = Math.max(1, ...Object.values(counts));
    const step = Math.max(1, Math.ceil(max / 4));
    const yMax = step * Math.ceil(max / step);
    const W = 360, H = 240, L = 34, R = 8, T = 16, B = 34;
    const pw = W - L - R, ph = H - T - B, band = pw / STAGES.length, bw = Math.min(46, band - 14);
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const desc = total
      ? `Number of opportunities per stage: ${STAGES.map((s) => `${s} ${counts[s]}`).join(', ')}.`
      : 'There are no opportunities yet. Convert a lead to create one.';
    const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-labelledby': 'chart-title chart-desc', class: 'chart' });
    root.append(svg('title', { id: 'chart-title' }, 'Opportunities by stage'), svg('desc', { id: 'chart-desc' }, desc));
    for (let v = 0; v <= yMax; v += step) {
      const y = T + ph - (v / yMax) * ph;
      root.append(svg('line', { x1: L, x2: W - R, y1: y, y2: y, class: 'grid-line' }), svg('text', { x: L - 6, y: y + 4, class: 'axis-text', 'text-anchor': 'end' }, String(v)));
    }
    STAGES.forEach((s, i) => {
      const h = (counts[s] / yMax) * ph;
      const x = L + i * band + (band - bw) / 2;
      root.append(
        svg('rect', { x, y: T + ph - h, width: bw, height: Math.max(h, 0), rx: 4, class: `bar-rect bar-${s}` }),
        svg('text', { x: x + bw / 2, y: T + ph - h - 5, class: 'value-text', 'text-anchor': 'middle' }, String(counts[s])),
        svg('text', { x: x + bw / 2, y: H - 12, class: 'axis-text', 'text-anchor': 'middle' }, s),
      );
    });
    const wrap = $('chart');
    clear(wrap);
    wrap.append(root);
    $('chart-note').textContent = total ? '' : 'No opportunities yet. Convert a lead below to see the chart fill in.';
  }

  function renderStats() {
    const s = stats();
    const items = [
      ['Opportunities', String(s.opps)], ['Open pipeline', money(s.openValue)], ['Won', money(s.wonValue)],
      ['Open cases', String(s.openCases)], ['Overdue cases', String(s.overdueCases)],
    ];
    const box = $('stats');
    clear(box);
    for (const [label, val] of items) {
      box.append(el('div', { class: `stat${label === 'Overdue cases' && s.overdueCases ? ' alert' : ''}` }, [el('span', { class: 'stat-label', text: label }), el('strong', { text: val })]));
    }
  }

  // ----- generic form wiring with inline validation -----
  function wireForm(prefix, names, handler) {
    const form = $(`${prefix}-form`);
    const input = (n) => $(`${prefix}-${n}`);
    const setErr = (n, msg) => {
      const p = $(`${prefix}-${n}-error`);
      if (!p) return;
      p.textContent = msg || '';
      if (msg) { input(n).setAttribute('aria-invalid', 'true'); input(n).setAttribute('aria-describedby', p.id); } else { input(n).removeAttribute('aria-invalid'); input(n).removeAttribute('aria-describedby'); }
    };
    names.forEach((n) => input(n).addEventListener('input', () => setErr(n, '')));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const values = {};
      names.forEach((n) => { values[n] = input(n).value; });
      const r = handler(values);
      names.forEach((n) => setErr(n, r.errors && r.errors[n] ? r.errors[n] : ''));
      if (!r.ok) {
        const first = names.find((n) => r.errors && r.errors[n]);
        if (first) input(first).focus();
        else say(r.error || 'Could not save.');
        return;
      }
      form.reset();
      if (r.afterReset) r.afterReset();
      say(r.message || 'Saved.');
      renderAll();
    });
  }

  function badge(text, cls) { return el('span', { class: `badge ${cls}`, text }); }
  const actionBtn = (text, fn, cls = '', label) => {
    const b = el('button', { type: 'button', class: `btn ${cls}`.trim(), text, onclick: fn });
    if (label) b.setAttribute('aria-label', label);
    return b;
  };
  const confirmDo = (msg, fn) => { if (window.confirm(msg)) fn(); };
  const done = (r, okMsg) => { say(r.ok ? okMsg : (r.error || 'Could not complete.')); renderAll(); };

  // ----- leads -----
  function renderLeads() {
    const list = $('lead-list');
    clear(list);
    const leads = [...data.leads].sort((a, b) => (a.status === 'New' ? 0 : 1) - (b.status === 'New' ? 0 : 1) || b.createdAt - a.createdAt);
    $('lead-empty').hidden = leads.length > 0;
    for (const l of leads) {
      const li = el('li', { class: 'ticket stage-Lead' });
      li.append(el('div', { class: 'ticket-top' }, [
        el('span', { class: 'ticket-id', text: l.id }), el('span', { class: 'ticket-title', text: `${l.name} - ${l.company}` }),
        badge(l.status === 'New' ? 'New lead' : 'Converted', l.status === 'New' ? 's-new' : 's-done'),
      ]));
      li.append(el('div', { class: 'meta' }, [
        el('span', { text: l.email ? `Email: ${l.email}` : 'No email' }), el('span', { text: `Source: ${l.source}` }), el('span', { text: `Added: ${fmtDate(l.createdAt)}` }),
      ]));
      if (l.status === 'Converted' && l.convertedTo) {
        const t = l.convertedTo;
        li.append(el('p', { class: 'summary', text: `Converted to account ${t.accountId}, contact ${t.contactId} and opportunity ${t.oppId}.` }));
      } else {
        const actions = el('div', { class: 'ticket-actions' });
        actions.append(actionBtn(openConvert.has(l.id) ? 'Cancel' : 'Convert', () => { openConvert.has(l.id) ? openConvert.delete(l.id) : openConvert.add(l.id); pendingFocus = `convert-title-${l.id}`; renderLeads(); restoreFocus(); }, 'primary', `Convert lead ${l.name}`));
        actions.append(actionBtn('Delete', () => confirmDo(`Delete lead ${l.name}?`, () => done(deleteLead(l.id), 'Lead deleted.')), 'danger', `Delete lead ${l.name}`));
        li.append(actions);
        if (openConvert.has(l.id)) li.append(convertForm(l));
      }
      list.append(li);
    }
  }
  function convertForm(l) {
    const f = el('form', { class: 'inline-form', novalidate: '' });
    const field = (id, label, control) => el('div', { class: 'field' }, [el('label', { for: id, text: label }), control, el('p', { class: 'error', id: `${id}-error`, role: 'alert' })]);
    const title = el('input', { id: `convert-title-${l.id}`, type: 'text', maxlength: '100', value: `${l.company} - new project` });
    const value = el('input', { id: `convert-value-${l.id}`, type: 'number', min: '0', step: '100', placeholder: '0' });
    const stage = el('select', { id: `convert-stage-${l.id}` }, api.CONVERT_STAGES.map((s) => el('option', { value: s, text: s })));
    f.append(el('p', { class: 'summary', text: 'Creates a linked account, contact and opportunity, and marks the lead as converted.' }));
    f.append(el('div', { class: 'row' }, [field(title.id, 'Opportunity title', title), field(value.id, 'Expected value (USD)', value), field(stage.id, 'Starting stage', stage)]));
    f.append(el('button', { type: 'submit', class: 'btn primary', text: 'Create account, contact and opportunity' }));
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = convertLead(l.id, { title: title.value, value: value.value, stage: stage.value });
      if (!r.ok) {
        if (r.errors) {
          [['title', title], ['value', value], ['stage', stage]].forEach(([k, inp]) => { $(`${inp.id}-error`).textContent = r.errors[k] || ''; });
          const firstKey = ['title', 'value', 'stage'].find((k) => r.errors[k]);
          ({ title, value, stage })[firstKey].focus();
        } else { say(r.error); renderAll(); }
        return;
      }
      openConvert.delete(l.id);
      pendingFocus = `stage-${r.opp.id}`;
      say(`Converted ${l.name}: created ${r.reusedAccount ? 'a contact and opportunity under the existing account' : 'an account, contact and opportunity'} (${r.opp.id}).`);
      renderAll();
    });
    return f;
  }

  // ----- opportunities -----
  function renderOpps() {
    const list = $('opp-list');
    clear(list);
    const opps = [...data.opps].sort((a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) || b.createdAt - a.createdAt);
    $('opp-empty').hidden = opps.length > 0;
    for (const o of opps) {
      const li = el('li', { class: `ticket stage-${o.stage}` });
      li.append(el('div', { class: 'ticket-top' }, [
        el('span', { class: 'ticket-id', text: o.id }), el('span', { class: 'ticket-title', text: o.title }), badge(o.stage, `st-${o.stage}`),
      ]));
      li.append(el('div', { class: 'meta' }, [
        el('span', { text: `Account: ${accountName(o.accountId)}` }), el('span', { text: `Contact: ${contactName(o.contactId)}` }),
        el('span', { text: `Value: ${money(o.value)}` }), el('span', { text: `Created: ${fmtDate(o.createdAt)}` }),
        ...(o.closedAt ? [el('span', { text: `Closed: ${fmtDate(o.closedAt)}` })] : []),
      ]));
      const sel = el('select', { id: `stage-${o.id}` }, STAGES.map((s) => el('option', { value: s, text: s })));
      sel.value = o.stage;
      sel.addEventListener('change', () => {
        const r = setStage(o.id, sel.value);
        if (r.ok && (sel.value === 'Won' || sel.value === 'Lost')) pendingFocus = `reason-${o.id}`; else pendingFocus = `stage-${o.id}`;
        say(r.ok ? `${o.title} moved to ${sel.value}.` : r.error);
        renderAll();
      });
      const actions = el('div', { class: 'ticket-actions' }, [el('label', { for: sel.id, text: 'Stage' }), sel,
        actionBtn('Delete', () => confirmDo(`Delete opportunity ${o.id}?`, () => done(deleteOpp(o.id), 'Opportunity deleted.')), 'danger', `Delete opportunity ${o.id}`)]);
      li.append(actions);
      if (o.stage === 'Won' || o.stage === 'Lost') {
        const word = o.stage === 'Won' ? 'Win' : 'Loss';
        const input = el('input', { id: `reason-${o.id}`, type: 'text', maxlength: '140', placeholder: `Short ${word.toLowerCase()} reason (optional)`, autocomplete: 'off', value: o.reason || '' });
        const err = el('p', { class: 'error', id: `reason-${o.id}-error`, role: 'alert' });
        const form = el('form', { class: 'note-form outcome' }, [el('label', { for: input.id, class: 'sr-only', text: `${word} reason for ${o.id}` }), input, el('button', { type: 'submit', class: 'btn', text: `Save ${word.toLowerCase()} reason` })]);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const r = setReason(o.id, input.value);
          if (!r.ok) { err.textContent = (r.errors && r.errors.reason) || r.error; return; }
          pendingFocus = input.id;
          say(`${word} reason saved.`);
          renderAll();
        });
        li.append(form, err);
      }
      list.append(li);
    }
  }

  // ----- accounts and contacts -----
  function fillAccountSelects() {
    for (const id of ['opp-account', 'contact-account']) {
      const sel = $(id);
      const keep = sel.value;
      clear(sel);
      sel.append(el('option', { value: '', text: 'Select...' }));
      for (const a of data.accounts) sel.append(el('option', { value: a.id, text: a.name }));
      if (keep && find(data.accounts, keep)) sel.value = keep;
    }
  }
  function renderAccounts() {
    const list = $('acct-list');
    clear(list);
    $('acct-empty').hidden = data.accounts.length > 0;
    for (const a of data.accounts) {
      const contacts = data.contacts.filter((c) => c.accountId === a.id);
      const opps = data.opps.filter((o) => o.accountId === a.id);
      const li = el('li', { class: 'ticket stage-Qualified' });
      li.append(el('div', { class: 'ticket-top' }, [
        el('span', { class: 'ticket-id', text: a.id }), el('span', { class: 'ticket-title', text: a.name }),
        badge(`${opps.length} opportunit${opps.length === 1 ? 'y' : 'ies'}`, 's-new'),
      ]));
      if (a.industry) li.append(el('div', { class: 'meta', text: `Industry: ${a.industry}` }));
      const ul = el('ul', { class: 'plain-list' });
      if (!contacts.length) ul.append(el('li', { class: 'empty', text: 'No contacts yet.' }));
      for (const c of contacts) {
        ul.append(el('li', {}, [
          el('span', { text: `${c.name}${c.email ? ` (${c.email})` : ''} ` }),
          actionBtn('Remove', () => confirmDo(`Remove contact ${c.name}?`, () => done(api.deleteContact(c.id), 'Contact removed.')), 'danger small', `Remove contact ${c.name}`),
        ]));
      }
      li.append(el('h3', { class: 'notes-title', text: `Contacts (${contacts.length})` }), ul);
      const del = actionBtn('Delete account', () => confirmDo(`Delete account ${a.name} and its contacts?`, () => done(api.deleteAccount(a.id), 'Account deleted.')), 'danger', `Delete account ${a.name}`);
      if (opps.length) { del.disabled = true; del.title = 'Delete or move its opportunities first'; }
      li.append(el('div', { class: 'ticket-actions' }, [del]));
      list.append(li);
    }
  }

  // ----- cases -----
  function renderCases() {
    const list = $('case-list');
    clear(list);
    const order = { Open: 0, 'In progress': 1, Resolved: 2 };
    const cases = [...data.cases].sort((a, b) => order[a.status] - order[b.status] || a.due - b.due);
    $('case-empty').hidden = cases.length > 0;
    const now = Date.now();
    for (const c of cases) {
      const info = api.caseInfo(c, now);
      const li = el('li', { class: `ticket p-${c.priority}${info.overdue ? ' overdue' : ''}` });
      li.append(el('div', { class: 'ticket-top' }, [
        el('span', { class: 'ticket-id', text: c.id }), badge(c.priority, c.priority), el('span', { class: 'ticket-title', text: c.subject }),
        ...(info.overdue ? [el('span', { class: 'badge overdue-badge', text: 'OVERDUE' })] : []),
        badge(c.status, c.status === 'Open' ? 's-new' : c.status === 'In progress' ? 's-prog' : 's-done'),
      ]));
      li.append(el('div', { class: 'meta' }, [
        el('span', { text: `Customer: ${c.customer}` }), el('span', { text: `Due: ${fmtDate(c.due)}` }),
        el('span', { class: `sla${info.overdue ? ' overdue' : ''}`, text: info.text }),
      ]));
      const sel = el('select', { id: `case-status-${c.id}` }, api.CASE_STATUSES.map((s) => el('option', { value: s, text: s })));
      sel.value = c.status;
      sel.addEventListener('change', () => { pendingFocus = sel.id; done(api.setCaseStatus(c.id, sel.value), `Case ${c.id} is now ${sel.value}.`); });
      li.append(el('div', { class: 'ticket-actions' }, [el('label', { for: sel.id, text: 'Status' }), sel,
        actionBtn('Delete', () => confirmDo(`Delete case ${c.id}?`, () => done(api.deleteCase(c.id), 'Case deleted.')), 'danger', `Delete case ${c.id}`)]));
      list.append(li);
    }
  }

  function restoreFocus() {
    if (!pendingFocus) return;
    const n = $(pendingFocus);
    pendingFocus = null;
    if (n) n.focus();
  }
  function renderAll() {
    const active = document.activeElement;
    if (!pendingFocus && active && active.id) pendingFocus = active.id;
    renderStats();
    renderChart();
    renderLeads();
    fillAccountSelects();
    renderOpps();
    renderAccounts();
    renderCases();
    restoreFocus();
  }

  const toLocalInput = (ts) => {
    const d = new Date(ts), p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  function wire() {
    wireForm('lead', ['name', 'company', 'email', 'source'], (v) => { const r = api.addLead(v); return r.ok ? { ok: true, message: `Lead ${r.lead.id} added.` } : r; });
    wireForm('acct', ['name', 'industry'], (v) => { const r = api.addAccount(v); return r.ok ? { ok: true, message: `Account ${r.account.id} added.` } : r; });
    wireForm('contact', ['name', 'email', 'account'], (v) => { const r = api.addContact({ ...v, accountId: v.account }); return r.ok ? { ok: true, message: `Contact ${r.contact.id} added.` } : r; });
    wireForm('opp', ['title', 'account', 'value', 'stage'], (v) => { const r = api.addOpp({ ...v, accountId: v.account }); return r.ok ? { ok: true, message: `Opportunity ${r.opp.id} added.` } : r; });
    let dueTouched = false;
    const resetDue = () => { $('case-due').value = toLocalInput(Date.now() + DEFAULT_DUE_HOURS[$('case-priority').value || 'P2'] * HOUR); };
    $('case-due').addEventListener('input', () => { dueTouched = true; });
    $('case-priority').addEventListener('change', () => { if (!dueTouched) resetDue(); });
    wireForm('case', ['subject', 'customer', 'priority', 'due'], (v) => {
      const r = api.addCase({ ...v, due: v.due ? new Date(v.due).getTime() : NaN });
      return r.ok ? { ok: true, message: `Case ${r.case.id} logged.`, afterReset: () => { dueTouched = false; $('case-priority').value = 'P2'; resetDue(); } } : r;
    });
    $('case-priority').value = 'P2';
    resetDue();
    $('reset').addEventListener('click', () => {
      if (!window.confirm('Replace all CRM data with the demo data?')) return;
      openConvert.clear();
      api.reset();
      say('Demo data restored.');
      renderAll();
    });
    // Refresh overdue state every 30 seconds unless the user is working inside a list.
    setInterval(() => {
      const a = document.activeElement;
      if (a && (a.closest('#case-list') || a.closest('#opp-list') || a.closest('#lead-list') || a.closest('#acct-list'))) return;
      renderAll();
    }, 30000);
  }

  document.addEventListener('DOMContentLoaded', () => {
    // On other pages (for example the home page) crm.js is loaded only for window.Crm.
    if (!document.getElementById('lead-form')) return;
    init();
    wire();
    renderAll();
  });
})();
