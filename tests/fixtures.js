'use strict';
// Playwright fixtures. The page fixture blocks and reports any request to another origin, so a test
// can never reach out to (or be steered towards) a site that is not ours.
const base = require('@playwright/test');

const test = base.test.extend({
  page: async ({ page, baseURL }, use) => {
    const origin = new URL(baseURL).origin;
    const external = [];
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (/^https?:/i.test(url) && new URL(url).origin !== origin) {
        external.push(url);
        return route.abort();
      }
      return route.continue();
    });
    await use(page);
    base.expect(external, 'the site and the tests must never request another origin').toEqual([]);
  },
});

module.exports = { test, expect: base.expect };
