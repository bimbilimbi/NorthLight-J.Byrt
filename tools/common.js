'use strict';
// Shared helpers for the read-only tools. Built-in Node modules only.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Runs a command and never throws. Returns { ok, out }.
function run(cmd, args = [], timeout = 15000) {
  try {
    const out = execFileSync(cmd, args, {
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, out };
  } catch (err) {
    return { ok: false, out: String((err && err.stdout) || '') };
  }
}

// Runs a (read-only) PowerShell snippet through a given run function.
function powershell(runFn, script) {
  return runFn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
}

// Local date as YYYY-MM-DD.
function dateStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function timeStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${dateStamp(d)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Writes the report to <prefix>-report-YYYY-MM-DD.txt and returns the path.
// This is the only thing the tools ever write, and only when --save is given.
function saveReport(prefix, text, dir = process.cwd(), now = new Date()) {
  const file = path.join(dir, `${prefix}-report-${dateStamp(now)}.txt`);
  fs.writeFileSync(file, text.endsWith('\n') ? text : text + '\n', 'utf8');
  return file;
}

function wantsSave(argv) {
  return argv.includes('--save');
}

module.exports = { run, powershell, dateStamp, timeStamp, saveReport, wantsSave };
