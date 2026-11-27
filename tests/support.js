'use strict';
// Shared helpers for the Playwright tests. The most important rule lives here: the tests may only
// ever target OUR OWN site, either the local static server or our GitHub Pages site.
const DEFAULT_URL = 'http://127.0.0.1:4173/';
const ALLOWED_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', 'bimbilimbi.github.io']);

// Turns BASE_URL (or the default) into a validated base URL that always ends with "/".
function resolveBaseUrl(raw) {
  const value = String(raw == null ? '' : raw).trim() || DEFAULT_URL;
  let u;
  try {
    u = new URL(value);
  } catch {
    throw new Error(`BASE_URL "${value}" is not a valid URL.`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`BASE_URL must be http or https, not ${u.protocol}`);
  if (u.username || u.password) throw new Error('BASE_URL must not contain credentials.');
  if (!ALLOWED_HOSTS.has(u.hostname)) {
    throw new Error(`BASE_URL host "${u.hostname}" is not allowed. These tests only target our own site (${[...ALLOWED_HOSTS].join(', ')}).`);
  }
  u.hash = '';
  u.search = '';
  if (!u.pathname.endsWith('/')) u.pathname += '/';
  return u.toString();
}

// True when no BASE_URL was given, so the config should start the built-in local server.
const usesBuiltInServer = (raw) => !String(raw == null ? '' : raw).trim();

module.exports = { resolveBaseUrl, usesBuiltInServer, DEFAULT_URL, ALLOWED_HOSTS };
