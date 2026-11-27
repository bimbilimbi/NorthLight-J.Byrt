// site.js - shared footer utilities: version line and the "Export all data" backup button.
// Loaded on every page after config.js. No libraries.
(function (root) {
  'use strict';

  var CFG = root.NorthlightConfig || { appName: 'Northlight Studio IT', environment: 'production' };

  function pad2(n) { return String(n).padStart(2, '0'); }
  // Local date as YYYY-MM-DD.
  function dateStamp(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function backupFileName(d) { return 'northlight-backup-' + dateStamp(d) + '.json'; }

  // Collects every localStorage key into one object. Values that are valid JSON are stored as JSON
  // (so the backup is readable); anything else is stored as the raw text. sessionStorage (the
  // staff login session) is deliberately not included.
  function buildBackup(storage, meta, now) {
    var data = {};
    var keys = [];
    for (var i = 0; i < storage.length; i++) keys.push(storage.key(i));
    keys.sort();
    keys.forEach(function (k) {
      var raw = storage.getItem(k);
      try { data[k] = JSON.parse(raw); } catch (e) { data[k] = raw; }
    });
    return {
      app: meta.app,
      version: meta.version || 'unknown',
      environment: meta.environment,
      exportedAt: now.toISOString(),
      keyCount: keys.length,
      data: data
    };
  }

  var api = { dateStamp: dateStamp, backupFileName: backupFileName, buildBackup: buildBackup };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;
  root.NorthlightSite = api;

  var version = '';
  var released = '';

  function say(msg) {
    var s = document.getElementById('export-status');
    if (s) s.textContent = msg;
  }

  function renderInfo() {
    var info = document.getElementById('site-info');
    if (!info) return;
    info.textContent = CFG.appName + (version ? ' v' + version : '') + (released ? ' (released ' + released + ')' : '') + ' · ' + CFG.environment;
  }

  function exportAll() {
    var backup;
    try {
      backup = buildBackup(root.localStorage, { app: CFG.appName, version: version, environment: CFG.environment }, new Date());
    } catch (e) {
      say('Could not read this browser\'s storage, so nothing was exported.');
      return;
    }
    var name = backupFileName(new Date());
    var blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    say(backup.keyCount
      ? 'Exported ' + backup.keyCount + ' stored item' + (backup.keyCount === 1 ? '' : 's') + ' to ' + name + '.'
      : 'Nothing is stored in this browser yet, so the file is empty. Saved as ' + name + '.');
  }

  document.addEventListener('DOMContentLoaded', function () {
    renderInfo();
    var btn = document.getElementById('export-all');
    if (btn) btn.addEventListener('click', exportAll);
    // Version and release date come from health.json. When a page is opened from a file, fetch is
    // not allowed, so the footer simply shows the app name and environment.
    if (typeof fetch === 'function') {
      fetch('health.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (h) {
        if (h && typeof h.version === 'string') {
          version = h.version;
          released = typeof h.buildDate === 'string' ? h.buildDate : '';
          renderInfo();
        }
      }).catch(function () { /* keep the basic line */ });
    }
  });
})(typeof window !== 'undefined' ? window : globalThis);
