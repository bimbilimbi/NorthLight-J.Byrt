// config.js - shared settings for every Northlight Studio IT page.
// Loaded with <script src="config.js"> before the other scripts. Each module falls back to the same
// built-in defaults if this file is missing, and a test (tools/test-config.js) keeps them identical.
(function (root) {
  'use strict';

  function deepFreeze(o) {
    Object.keys(o).forEach(function (k) {
      if (o[k] && typeof o[k] === 'object') deepFreeze(o[k]);
    });
    return Object.freeze(o);
  }

  var config = deepFreeze({
    appName: 'Northlight Studio IT',
    // Label shown in the page footer. Matches the "env" tag family used in northlight.cloud.json.
    environment: 'production',
    // Every localStorage key the site uses. staffSession is the only sessionStorage key.
    storageKeys: {
      helpdesk: 'helpdesk.tickets.v1',
      crm: 'crm.data.v1',
      staffUsers: 'staff.users.v1',
      staffAudit: 'staff.audit.v1',
      staffSession: 'staff.session.v1',
      automationOutbox: 'automation.outbox.v1',
      automationLog: 'automation.log.v1'
    },
    // Default Help Desk response targets (elapsed time, not business hours).
    responseTargets: {
      P1: { minutes: 15, label: '15 minutes' },
      P2: { minutes: 60, label: '1 hour' },
      P3: { minutes: 240, label: '4 hours' }
    }
  });

  if (typeof module === 'object' && module.exports) module.exports = config;
  root.NorthlightConfig = config;
})(typeof window !== 'undefined' ? window : globalThis);
