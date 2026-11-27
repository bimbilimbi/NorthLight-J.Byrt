(function () {
  'use strict';

  // The contact form hands the enquiry to the automation engine (automation.js). The rules in
  // rules.json decide what happens: a CRM lead, a Help Desk ticket, and for messages containing
  // "urgent" a P1 escalation plus a simulated Outbox alert.
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  var form = document.getElementById('contact-form');
  var okBox = document.getElementById('form-success');
  var errBox = document.getElementById('form-error');
  var submitBtn = form.querySelector('button[type="submit"]');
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
    if (name === 'name') return v ? '' : 'Enter your name.';
    if (name === 'email') {
      if (!v) return 'Enter your email address.';
      if (!EMAIL_RE.test(v)) return 'Enter a valid email address, like name@example.com.';
      return '';
    }
    if (!v) return 'Enter a message.';
    if (v.length < 10) return 'Please write at least 10 characters so we can help.';
    return '';
  }

  function link(href, text) {
    var a = document.createElement('a');
    a.href = href;
    a.textContent = text;
    return a;
  }

  function showSuccess(name, s) {
    okBox.textContent = '';
    var t = function (text) { okBox.appendChild(document.createTextNode(text)); };
    t('Thank you, ' + name + '. Your enquiry ');
    if (s.ticketId && s.leadId) {
      t('is logged as ticket ' + s.ticketId + ' in the ');
      okBox.appendChild(link('helpdesk.html', 'Help Desk'));
      t(' and as lead ' + s.leadId + ' in our ');
      okBox.appendChild(link('crm.html', 'CRM'));
      t('.');
    } else if (s.ticketId) {
      t('is logged as ticket ' + s.ticketId + ' in the ');
      okBox.appendChild(link('helpdesk.html', 'Help Desk'));
      t('.');
    } else {
      t('was received as lead ' + s.leadId + ' in our ');
      okBox.appendChild(link('crm.html', 'CRM'));
      t('.');
    }
    if (s.escalated) t(' Because it looks urgent, it was marked priority P1 and an alert was queued for the on-call team (simulated).');
    t(' We will reply within one working day.');
  }

  // Errors are shown on submit and cleared as soon as the person edits the field. They are not shown
  // when a field loses focus: a message appearing on blur pushes the Send button down before the
  // click completes, so the first click on it could miss and the form would not submit.
  NAMES.forEach(function (n) {
    document.getElementById('c-' + n).addEventListener('input', function () { setError(n, ''); });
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

    if (!window.Automation) {
      errBox.textContent = 'Sorry, the enquiry service is not available. Please email hello@northlight.example instead.';
      return;
    }
    submitBtn.disabled = true;
    window.Automation.trigger(window.Automation.EVENT_SUBMITTED, values).then(function (result) {
      var s = window.Automation.summarize(result);
      if (!s.ticketId && !s.leadId) {
        errBox.textContent = 'Sorry, your enquiry could not be saved in this browser (storage is unavailable or its data is damaged). Nothing was changed. You can email hello@northlight.example instead.';
        return;
      }
      form.reset();
      showSuccess(values.name, s);
      if (s.errors.length) {
        errBox.textContent = 'Part of the processing did not complete, so a team member will check your enquiry by hand.';
      }
    }).catch(function () {
      errBox.textContent = 'Sorry, something went wrong and your enquiry was not saved. You can email hello@northlight.example instead.';
    }).then(function () { submitBtn.disabled = false; });
  });
})();
