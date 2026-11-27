'use strict';
// Playwright configuration for the security tests.
//  - BASE_URL decides the target. It defaults to a tiny built-in static server (tests/server.js),
//    and it is validated so it can only ever point at our own site (see tests/support.js).
//  - PW_CHANNEL (optional) uses an installed browser such as "msedge" instead of the downloaded Chromium.
const { defineConfig, devices } = require('@playwright/test');
const { resolveBaseUrl, usesBuiltInServer } = require('./tests/support');

const baseURL = resolveBaseUrl(process.env.BASE_URL);

module.exports = defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.js',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: usesBuiltInServer(process.env.BASE_URL)
    ? { command: 'node tests/server.js', url: baseURL, reuseExistingServer: !process.env.CI, timeout: 15000 }
    : undefined,
});
