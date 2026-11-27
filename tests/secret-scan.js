'use strict';
// Secret scanner used by the security tests. Built-in Node modules only.
// Looks for plain-text passwords, API keys and private tokens in files that are tracked by git
// (or are about to be committed). Findings never print the secret itself, only a redacted hint.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const RULES = [
  { id: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: 'aws-access-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'github-token', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b/ },
  { id: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { id: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'stripe-key', re: /\b[sr]k_live_[0-9A-Za-z]{16,}/ },
  { id: 'azure-storage-key', re: /AccountKey=[A-Za-z0-9+/=]{40,}/ },
  { id: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { id: 'bearer-token', re: /\bBearer\s+[A-Za-z0-9._~+/-]{24,}=*/ },
  { id: 'url-credentials', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]{3,}@[^\s/]+/i },
  {
    id: 'hardcoded-credential',
    re: /(?:pass(?:word|wd)?|pwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|client[_-]?secret|token)\w*["']?\s*[:=]\s*["'`][^"'`\s]{8,}["'`]/i,
  },
];
const SENSITIVE_FILE = /(^|\/)(\.env(\..*)?|\.npmrc|id_rsa|id_ed25519|credentials\.json|.*\.(pem|pfx|p12|key|keystore))$/i;

// Fake values that are intentionally in the repository. Each entry is narrow (one file, one exact
// value) and documented, so any NEW or different secret is still reported.
const ALLOWED_GROUPS = [
  {
    files: ['staff.js', 'tools/test-staff.js'],
    values: ['Aria-Demo-2026', 'Maya-Demo-2026', 'Ben-Demo-2026', 'Priya-Demo-2026', 'Sam-Demo-2026', 'Tom-Demo-2026'],
    reason: 'Fake demo passwords for fictional users. staff.html shows them on purpose (learning model); the tests reuse them.',
  },
  {
    files: ['staff.js', 'tools/test-staff.js'],
    values: ['KRSXG5CTMVRXEZLU', 'MFRGGZDFMZTWQ2LK', 'NBSWY3DPEB3W64TM', 'ONUGC43FNZ2GK4TF', 'PFXXK4TUMVZXIZLS', 'ORSXG5BAMFWGS43U'],
    reason: 'Fake demo authenticator seeds shown in the on-page demo helper. Not real credentials.',
  },
  {
    files: ['staff.html', 'tools/test-staff.js'],
    values: ['Fake-Pass-123'],
    reason: 'Obviously fake password in the CSV import example and its test.',
  },
];
const ALLOWED = ALLOWED_GROUPS.flatMap((g) => g.files.flatMap((file) => g.values.map((value) => ({ file, value, reason: g.reason }))));
// This file defines the allowlist, so it necessarily contains the allowed values.
const DEFINES_ALLOWLIST = 'tests/secret-scan.js';

const redact = (s) => `${s.slice(0, 4)}…(${s.length} chars)`;

// Scans one file's text. Returns findings without the secret itself.
//  1. Every match of every rule is checked (not just the first on a line), so an allowed fake value
//     cannot hide a real one next to it.
//  2. The allowed fake values are only allowed in their own files. Finding one anywhere else is a
//     finding too, because that means a demo credential was copied somewhere new.
function scanText(text, file, allowed = ALLOWED) {
  const findings = [];
  const lines = String(text).split('\n');
  lines.forEach((line, i) => {
    if (line.length > 4000) return; // minified or data blobs are not source we review
    for (const rule of RULES) {
      const re = new RegExp(rule.re.source, rule.re.flags.includes('g') ? rule.re.flags : `${rule.re.flags}g`);
      for (const m of line.matchAll(re)) {
        if (allowed.some((a) => a.file === file && m[0].includes(a.value))) continue;
        findings.push({ file, line: i + 1, rule: rule.id, hint: redact(m[0]) });
      }
    }
    for (const a of allowed) {
      if (file === DEFINES_ALLOWLIST) break;
      if (a.file !== file && line.includes(a.value) && !allowed.some((b) => b.file === file && b.value === a.value)) {
        findings.push({ file, line: i + 1, rule: 'demo-credential-outside-allowlist', hint: redact(a.value) });
      }
    }
  });
  if (SENSITIVE_FILE.test(file)) findings.push({ file, line: 0, rule: 'sensitive-file-name', hint: path.basename(file) });
  return findings;
}

// Files tracked by git, plus new files that are not ignored (so a secret is caught before it is committed).
function listFiles(root) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
    return [...new Set(out.split('\0').filter(Boolean))];
  } catch {
    // Not a git checkout: walk the folder, skipping what git would ignore anyway.
    const skip = new Set(['.git', 'node_modules', 'test-results', 'playwright-report', 'blob-report']);
    const found = [];
    (function walk(dir) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (skip.has(e.name)) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else found.push(path.relative(root, full).split(path.sep).join('/'));
      }
    })(root);
    return found;
  }
}

function scanRepo(root, allowed = ALLOWED) {
  const files = listFiles(root);
  const findings = [];
  let scanned = 0;
  for (const file of files) {
    const full = path.join(root, file);
    let buf;
    try {
      const st = fs.statSync(full);
      if (!st.isFile() || st.size > 2 * 1024 * 1024) continue;
      buf = fs.readFileSync(full);
    } catch {
      continue; // listed but deleted in the working copy
    }
    if (buf.subarray(0, 4096).includes(0)) continue; // binary
    scanned++;
    findings.push(...scanText(buf.toString('utf8'), file, allowed));
  }
  return { files, scanned, findings };
}

module.exports = { RULES, ALLOWED, scanText, scanRepo, listFiles, redact };
