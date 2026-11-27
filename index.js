(function () {
  'use strict';

  // Must match STORAGE_KEY in helpdesk.js so enquiries appear in the Help Desk list.
  var STORAGE_KEY = 'helpdesk.tickets.v1';
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  var form = document.getElementById('contact-form');
  var okBox = document.getElementById('form-success');
  var errBox = document.getElementById('form-error');
  var NAMES = ['name', 'email', 'message'];

  function setError(name, msg) {
    var input = document.getElementById('c-' + name);
    document.getElementById('c-' + name + '-error').textContent = msg;
    if (msg) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', 'c-' + name + '-error');
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  }

  function check(name, v) {
    if (name === 'name') {
      if (!v) return 'Enter your name.';
      return '';
    }
    if (name === 'email') {
      if (!v) return 'Enter your email address.';
      if (!EMAIL_RE.test(v)) return 'Enter a valid email address, like name@example.com.';
      return '';
    }
    if (!v) return 'Enter a message.';
    if (v.length < 10) return 'Please write at least 10 characters so we can help.';
    return '';
  }

  function pad(n) { return String(n).padStart(3, '0'); }

  // Adds a ticket in the exact shape helpdesk.js expects. Throws if storage can't be used safely.
  function createTicket(v) {
    var list = [];
    var raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== null) {
      list = JSON.parse(raw);
      if (!Array.isArray(list)) throw new Error('Existing ticket data is not a list');
    }
    var max = 0;
    list.forEach(function (t) {
      var m = t && typeof t.id === 'string' && /^HD-(\d+)$/.exec(t.id);
      if (m && parseInt(m[1], 10) > max) max = parseInt(m[1], 10);
    });
    var ticket = {
      id: 'HD-' + pad(max + 1),
      requester: v.name,
      title: ('Website enquiry from ' + v.name).slice(0, 120),
      description: v.message + '\n\nContact: ' + v.email + ' (website contact form)',
      impact: 'low',
      urgency: 'medium',
      priority: 'P3',
      status: 'New',
      createdAt: Date.now(),
      respondedAt: null,
      resolvedAt: null,
      notes: []
    };
    list.push(ticket);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    return ticket;
  }

  NAMES.forEach(function (n) {
    var input = document.getElementById('c-' + n);
    input.addEventListener('input', function () { setError(n, ''); });
    input.addEventListener('blur', function () {
      if (input.value.trim()) setError(n, check(n, input.value.trim()));
    });
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    okBox.textContent = '';
    errBox.textContent = '';
    var values = {}, firstBad = null;
    NAMES.forEach(function (n) {
      var v = document.getElementById('c-' + n).value.trim();
      values[n] = v;
      var msg = check(n, v);
      setError(n, msg);
      if (msg && !firstBad) firstBad = n;
    });
    if (firstBad) { document.getElementById('c-' + firstBad).focus(); return; }

    try {
      var t = createTicket(values);
      form.reset();
      okBox.textContent = '';
      okBox.appendChild(document.createTextNode('Thank you, ' + values.name + '. Your enquiry is logged as ticket ' + t.id + ' and is now in the '));
      var a = document.createElement('a');
      a.href = 'helpdesk.html';
      a.textContent = 'Help Desk';
      okBox.appendChild(a);
      okBox.appendChild(document.createTextNode('. We will reply within one working day.'));
    } catch (err) {
      errBox.textContent = 'Sorry, your enquiry could not be saved in this browser (storage is unavailable or its ticket data is damaged). Nothing was changed. You can email hello@northlight.example instead.';
    }
  });
})();
