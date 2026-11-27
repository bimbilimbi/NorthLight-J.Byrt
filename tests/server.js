#!/usr/bin/env node
'use strict';
// Tiny static file server for the Playwright tests. Built-in Node modules only.
// It serves ONLY this repository's public site files, on 127.0.0.1, and never serves dot-files
// (.git, .github, .env ...), node_modules or test output.
// Usage: node tests/server.js   (PORT=4173 by default)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const HOST = '127.0.0.1';
const DEFAULT_PORT = 4173;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};
const BLOCKED_DIRS = new Set(['node_modules', 'test-results', 'playwright-report', 'blob-report']);

// Maps a URL path to a file inside ROOT, or null if it must not be served.
function resolveFile(urlPath) {
  let p;
  try {
    p = decodeURIComponent(String(urlPath).split('?')[0].split('#')[0]);
  } catch {
    return null;
  }
  if (p.includes('\0') || p.includes('\\')) return null;
  if (p.endsWith('/')) p += 'index.html';
  const full = path.resolve(ROOT, `.${path.posix.normalize(`/${p}`)}`);
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) return null; // path traversal
  const segments = path.relative(ROOT, full).split(path.sep);
  if (segments.some((s) => s.startsWith('.') || BLOCKED_DIRS.has(s))) return null;
  return full;
}

function createServer() {
  return http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      return res.end();
    }
    const file = resolveFile(req.url);
    if (!file) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Not found');
      }
      res.writeHead(200, {
        'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  createServer().listen(port, HOST, () => console.log(`Serving ${ROOT} at http://${HOST}:${port}/`));
}

module.exports = { createServer, resolveFile, HOST, DEFAULT_PORT };
