(function () {
  'use strict';

  // Shared settings come from config.js; the built-in defaults are used if it is not loaded.
  var CFG = window.NorthlightConfig;
  var STORAGE_KEY = CFG ? CFG.storageKeys.helpdesk : 'helpdesk.tickets.v1';
  var STATUSES = ['New', 'In progress', 'Resolved'];
  // Response targets in minutes (elapsed time, not business hours).
  var TARGETS = CFG ? CFG.responseTargets : {
    P1: { minutes: 15, label: '15 minutes' },
    P2: { minutes: 60, label: '1 hour' },
    P3: { minutes: 240, label: '4 hours' }
  };
  // PRIORITY[impact][urgency]
  var PRIORITY = {
    high:   { high: 'P1', medium: 'P1', low: 'P2' },
    medium: { high: 'P1', medium: 'P2', low: 'P3' },
    low:    { high: 'P2', medium: 'P3', low: 'P3' }
  };
  var LEVELS = ['high', 'medium', 'low'];

  var tickets = [];
  var storageOk = true;

  var els = {
    form: document.getElementById('ticket-form'),
    list: document.getElementById('ticket-list'),
    empty: document.getElementById('empty'),
    filter: document.getElementById('filter'),
    summary: document.getElementById('summary'),
    notice: document.getElementById('storage-notice'),
    preview: document.getElementById('priority-preview'),
    reset: document.getElementById('reset-demo'),
    targets: document.getElementById('targets-body')
  };

  /* ---------- Storage ---------- */
  function showNotice(msg) {
    els.notice.textContent = msg;
    els.notice.hidden = !msg;
  }

  function isValidTicket(t) {
    return t && typeof t === 'object' && typeof t.id === 'string' &&
      typeof t.title === 'string' && typeof t.requester === 'string' &&
      PRIORITY[t.impact] && PRIORITY[t.impact][t.urgency] &&
      STATUSES.indexOf(t.status) !== -1 &&
      typeof t.createdAt === 'number';
  }

  function load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw === null) return null;
      var data = JSON.parse(raw);
      if (!Array.isArray(data)) throw new Error('not an array');
      return data.filter(isValidTicket).map(function (t) {
        // Tickets saved before notes existed get an empty history.
        t.notes = Array.isArray(t.notes) ? t.notes.filter(function (n) {
          return n && typeof n.text === 'string' && typeof n.at === 'number';
        }) : [];
        return t;
      });
    } catch (e) {
      storageOk = false;
      showNotice('Saved tickets could not be read, so demo data is shown. Changes may not be saved.');
      return null;
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tickets));
    } catch (e) {
      storageOk = false;
      showNotice('Storage is unavailable. Tickets will be lost when you close this page.');
    }
  }

  /* ---------- Fake seed data ---------- */
  function seed() {
    var now = Date.now();
    var min = 60000;
    // [requester, title, description, impact, urgency, status, age (min), notes[[minutes after creation, text]]]
    var rows = [
      ['Studio Director', 'Cannot open email before client meeting',
        'I can’t open my email and my client meeting starts in 30 minutes.',
        'high', 'high', 'New', 5, []],
      ['Designer', 'Second-floor printer prints blank pages',
        'The second-floor printer prints blank pages.',
        'medium', 'low', 'New', 95,
        [[20, 'Checked remotely: printer reports toner OK. Will inspect the drum and print head on site.']]],
      ['HR', 'New starter Maya needs laptop and accounts',
        'New starter Maya begins Monday. She needs a laptop and accounts.',
        'medium', 'medium', 'In progress', 240,
        [[30, 'Laptop allocated from stock and being imaged.'],
         [90, 'Accounts requested: email, file share and design software licence.']]],
      ['Finance', 'Suspicious invoice email with attachment opened',
        'Three of us got an invoice email with an attachment. One person opened it.',
        'high', 'high', 'In progress', 40,
        [[5, 'Advised all three not to open or forward the email. Asked the person who opened it to disconnect from the network.'],
         [15, 'Email quarantined for all mailboxes. Starting a malware scan on the affected laptop.']]],
      ['Account Manager', 'Wi-Fi is slow in the meeting room',
        'Wi-Fi is slow in the meeting room.',
        'medium', 'low', 'New', 700, []]
    ];
    return rows.map(function (r, i) {
      return {
        id: 'HD-' + pad(i + 1),
        requester: r[0], title: r[1], description: r[2],
        impact: r[3], urgency: r[4], priority: PRIORITY[r[3]][r[4]],
        status: r[5], createdAt: now - r[6] * min,
        respondedAt: r[5] === 'New' ? null : now - (r[6] - 5) * min,
        resolvedAt: null,
        notes: r[7].map(function (n) {
          return { author: 'IT staff', text: n[1], at: now - (r[6] - n[0]) * min };
        })
      };
    });
  }

  function pad(n) { return String(n).padStart(3, '0'); }

  function nextId() {
    var max = 0;
    tickets.forEach(function (t) {
      var n = parseInt(t.id.replace('HD-', ''), 10);
      if (n > max) max = n;
    });
    return 'HD-' + pad(max + 1);
  }

  /* ---------- Helpers ---------- */
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  function fmtDuration(ms) {
    var m = Math.round(Math.abs(ms) / 60000);
    if (m < 60) return m + ' min';
    var h = Math.floor(m / 60), r = m % 60;
    if (h < 24) return h + ' h' + (r ? ' ' + r + ' min' : '');
    var d = Math.floor(h / 24);
    return d + ' d ' + (h % 24) + ' h';
  }

  function fmtDate(ts) {
    return new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  }

  function dueAt(t) { return t.createdAt + TARGETS[t.priority].minutes * 60000; }

  // Response target is met when work begins (In progress) or is resolved.
  // Without a recorded response time, a non-New ticket counts as responded.
  function slaInfo(t) {
    var due = dueAt(t);
    if (t.status === 'New') {
      var left = due - Date.now();
      return left >= 0
        ? { text: 'Respond within ' + fmtDuration(left), overdue: false }
        : { text: 'Overdue by ' + fmtDuration(left), overdue: true };
    }
    var at = t.respondedAt || t.resolvedAt;
    if (typeof at === 'number') {
      return at <= due
        ? { text: 'Response target met', overdue: false }
        : { text: 'Response target missed by ' + fmtDuration(at - due), overdue: true };
    }
    return { text: 'Response target met', overdue: false };
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function statusClass(s) {
    return s === 'New' ? 's-new' : s === 'In progress' ? 's-prog' : 's-done';
  }

  /* ---------- Rendering ---------- */
  function renderTargets() {
    els.targets.textContent = '';
    ['P1', 'P2', 'P3'].forEach(function (p) {
      var tr = el('tr');
      var th = el('th'); th.scope = 'row'; th.textContent = p;
      tr.appendChild(th);
      tr.appendChild(el('td', '', TARGETS[p].label));
      els.targets.appendChild(tr);
    });
  }

  function renderTicket(t) {
    var li = el('li', 'ticket p-' + t.priority);

    var top = el('div', 'ticket-top');
    top.appendChild(el('span', 'ticket-id', t.id));
    top.appendChild(el('span', 'badge ' + t.priority, t.priority));
    top.appendChild(el('span', 'ticket-title', t.title));
    top.appendChild(el('span', 'badge ' + statusClass(t.status), t.status));
    li.appendChild(top);

    if (t.description) li.appendChild(el('p', 'ticket-desc', t.description));

    var meta = el('div', 'meta');
    meta.appendChild(el('span', '', 'Requester: ' + t.requester));
    meta.appendChild(el('span', '', 'Impact: ' + cap(t.impact)));
    meta.appendChild(el('span', '', 'Urgency: ' + cap(t.urgency)));
    meta.appendChild(el('span', '', 'Created: ' + fmtDate(t.createdAt)));
    meta.appendChild(el('span', '', 'Target: ' + TARGETS[t.priority].label + ' (by ' + fmtDate(dueAt(t)) + ')'));
    var sla = slaInfo(t);
    meta.appendChild(el('span', 'sla' + (sla.overdue ? ' overdue' : ''), sla.text));
    li.appendChild(meta);

    var actions = el('div', 'ticket-actions');
    var sid = 'status-' + t.id;
    var lbl = el('label', '', 'Status');
    lbl.htmlFor = sid;
    var sel = el('select');
    sel.id = sid;
    STATUSES.forEach(function (s) {
      var o = el('option', '', s);
      o.value = s;
      if (s === t.status) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', function () { setStatus(t.id, sel.value); });
    var del = el('button', 'btn danger', 'Delete');
    del.type = 'button';
    del.setAttribute('aria-label', 'Delete ticket ' + t.id);
    del.addEventListener('click', function () {
      if (window.confirm('Delete ticket ' + t.id + '?')) removeTicket(t.id);
    });
    actions.appendChild(lbl);
    actions.appendChild(sel);
    actions.appendChild(del);
    li.appendChild(actions);
    li.appendChild(renderNotes(t));
    return li;
  }

  // Unsent note text survives re-renders (status change, countdown refresh).
  var drafts = {};

  function renderNotes(t) {
    var notes = t.notes || [];
    var wrap = el('section', 'notes');
    wrap.setAttribute('aria-label', 'Updates for ' + t.id);
    wrap.appendChild(el('h3', 'notes-title', 'Updates (' + notes.length + ')'));

    if (notes.length) {
      var ol = el('ol', 'notes-list');
      notes.forEach(function (n) {
        var item = el('li', 'note');
        var head = el('div', 'note-meta', (n.author || 'IT staff') + ' · ' + fmtDate(n.at));
        item.appendChild(head);
        item.appendChild(el('div', 'note-text', n.text));
        ol.appendChild(item);
      });
      wrap.appendChild(ol);
    }

    var form = el('form', 'note-form');
    var nid = 'note-' + t.id;
    var lbl = el('label', 'sr-only', 'Add an update to ' + t.id);
    lbl.htmlFor = nid;
    var input = el('input');
    input.type = 'text';
    input.id = nid;
    input.maxLength = 500;
    input.placeholder = 'Add an update…';
    input.autocomplete = 'off';
    input.value = drafts[t.id] || '';
    input.addEventListener('input', function () { drafts[t.id] = input.value; });
    var btn = el('button', 'btn', 'Add update');
    btn.type = 'submit';
    form.appendChild(lbl);
    form.appendChild(input);
    form.appendChild(btn);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      addNote(t.id, input.value);
    });
    wrap.appendChild(form);
    return wrap;
  }

  var PRIO_ORDER = { P1: 0, P2: 1, P3: 2 };

  function render() {
    var filter = els.filter.value;
    var shown = tickets.filter(function (t) { return filter === 'all' || t.status === filter; });
    shown.sort(function (a, b) {
      var ra = a.status === 'Resolved' ? 1 : 0, rb = b.status === 'Resolved' ? 1 : 0;
      if (ra !== rb) return ra - rb;
      if (PRIO_ORDER[a.priority] !== PRIO_ORDER[b.priority]) return PRIO_ORDER[a.priority] - PRIO_ORDER[b.priority];
      return a.createdAt - b.createdAt;
    });

    // Preserve focus across re-renders (e.g. after a status change).
    var active = document.activeElement;
    var activeId = active && active.id && els.list.contains(active) ? active.id : null;

    els.list.textContent = '';
    shown.forEach(function (t) { els.list.appendChild(renderTicket(t)); });
    els.empty.hidden = shown.length > 0;

    if (activeId) {
      var again = document.getElementById(activeId);
      if (again) again.focus();
    }

    var counts = { 'New': 0, 'In progress': 0, 'Resolved': 0 };
    tickets.forEach(function (t) { counts[t.status]++; });
    els.summary.textContent = counts['New'] + ' new · ' + counts['In progress'] + ' in progress · ' +
      counts['Resolved'] + ' resolved';
  }

  /* ---------- Actions ---------- */
  function setStatus(id, status) {
    tickets.forEach(function (t) {
      if (t.id !== id) return;
      t.status = status;
      if (status !== 'New' && typeof t.respondedAt !== 'number') t.respondedAt = Date.now();
      if (status === 'New') { t.respondedAt = null; }
      t.resolvedAt = status === 'Resolved' ? Date.now() : null;
    });
    save();
    render();
  }

  function removeTicket(id) {
    tickets = tickets.filter(function (t) { return t.id !== id; });
    delete drafts[id];
    save();
    render();
  }

  function addNote(id, text) {
    text = text.trim();
    if (!text) return;
    tickets.forEach(function (t) {
      if (t.id !== id) return;
      if (!Array.isArray(t.notes)) t.notes = [];
      t.notes.push({ author: 'IT staff', text: text, at: Date.now() });
    });
    delete drafts[id];
    save();
    render();
    var again = document.getElementById('note-' + id);
    if (again) again.focus();
  }

  function exportJson() {
    // Export what is in localStorage; fall back to in-memory tickets if storage is unavailable.
    var json = null;
    try { json = localStorage.getItem(STORAGE_KEY); } catch (e) { /* use memory */ }
    if (json === null) json = JSON.stringify(tickets);
    var pretty;
    try { pretty = JSON.stringify(JSON.parse(json), null, 2); } catch (e) { pretty = json; }

    var blob = new Blob([pretty], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'helpdesk-tickets-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /* ---------- Form ---------- */
  var FIELDS = {
    requester: 'Enter the requester name.',
    title: 'Enter a short issue title.',
    description: 'Describe the issue.',
    impact: 'Select an impact.',
    urgency: 'Select an urgency.'
  };

  function setError(name, msg) {
    var input = document.getElementById(name);
    var err = document.getElementById(name + '-error');
    err.textContent = msg;
    if (msg) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', name + '-error');
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  }

  function updatePreview() {
    var i = els.form.impact.value, u = els.form.urgency.value;
    if (PRIORITY[i] && PRIORITY[i][u]) {
      var p = PRIORITY[i][u];
      els.preview.textContent = 'Priority: ' + p + ' – response target ' + TARGETS[p].label;
    } else {
      els.preview.textContent = 'Priority: choose impact and urgency';
    }
  }

  function onSubmit(e) {
    e.preventDefault();
    var values = {}, firstBad = null;
    Object.keys(FIELDS).forEach(function (name) {
      var v = els.form[name].value.trim();
      values[name] = v;
      var bad = !v || (name === 'impact' && LEVELS.indexOf(v) === -1) ||
        (name === 'urgency' && LEVELS.indexOf(v) === -1);
      setError(name, bad ? FIELDS[name] : '');
      if (bad && !firstBad) firstBad = name;
    });
    if (firstBad) { els.form[firstBad].focus(); return; }

    tickets.push({
      id: nextId(),
      requester: values.requester,
      title: values.title,
      description: values.description,
      impact: values.impact,
      urgency: values.urgency,
      priority: PRIORITY[values.impact][values.urgency],
      status: 'New',
      createdAt: Date.now(),
      respondedAt: null,
      resolvedAt: null,
      notes: []
    });
    save();
    els.form.reset();
    updatePreview();
    els.filter.value = 'all';
    render();
    els.form.requester.focus();
  }

  /* ---------- Init ---------- */
  function resetDemo() {
    if (!window.confirm('Replace all tickets with the demo data?')) return;
    tickets = seed();
    drafts = {};
    save();
    render();
  }

  function init() {
    var loaded = load();
    if (loaded === null) {
      tickets = seed();
      save();
    } else {
      tickets = loaded;
    }
    renderTargets();
    render();
    updatePreview();

    els.form.addEventListener('submit', onSubmit);
    els.form.impact.addEventListener('change', updatePreview);
    els.form.urgency.addEventListener('change', updatePreview);
    Object.keys(FIELDS).forEach(function (name) {
      els.form[name].addEventListener('input', function () { setError(name, ''); });
    });
    els.filter.addEventListener('change', render);
    els.reset.addEventListener('click', resetDemo);
    document.getElementById('export-json').addEventListener('click', exportJson);

    // Refresh countdowns once a minute, unless the user is mid-interaction with a list control.
    setInterval(function () {
      var a = document.activeElement;
      if (a && els.list.contains(a)) return;
      render();
    }, 60000);
  }

  init();
})();
