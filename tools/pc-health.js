#!/usr/bin/env node
'use strict';
// pc-health.js - READ-ONLY PC health check. It never changes any setting.
// Usage: node tools/pc-health.js [--save]
const os = require('node:os');
const fs = require('node:fs');
const common = require('./common');

const LOW_DISK_PERCENT = 10;
const STALE_UPDATE_DAYS = 60;

const gb = (bytes) => (bytes / 1024 ** 3).toFixed(1) + ' GB';

// ---- parsers (pure, unit-tested) -------------------------------------------

// `df -kP` output -> [{ name, total, free }]
function parseDf(text) {
  const rows = [];
  for (const line of String(text).split('\n').slice(1)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 6 || !parts[0].startsWith('/')) continue;
    const total = Number(parts[1]) * 1024;
    const free = Number(parts[3]) * 1024;
    const name = parts.slice(5).join(' ');
    if (!(total > 0) || Number.isNaN(free)) continue;
    if (name.startsWith('/System/Volumes/') && name !== '/System/Volumes/Data') continue;
    rows.push({ name, total, free });
  }
  return rows;
}

// Lines of "C:,freeBytes,totalBytes" -> [{ name, total, free }]
function parseWindowsDisks(text) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    const [name, free, total] = line.trim().split(',');
    if (!name || !(Number(total) > 0) || Number.isNaN(Number(free))) continue;
    rows.push({ name, total: Number(total), free: Number(free) });
  }
  return rows;
}

// Lines of "Domain,True" -> [{ name, enabled }]
function parseWindowsFirewall(text) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    const [name, enabled] = line.trim().split(',');
    if (name && /^(true|false)$/i.test(enabled || '')) {
      rows.push({ name, enabled: /^true$/i.test(enabled) });
    }
  }
  return rows;
}

function daysSince(isoDate, now) {
  const d = new Date(isoDate + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return null;
  return Math.floor((now - d) / 86400000);
}

// ---- checks ----------------------------------------------------------------

const check = (category, name, status, detail) => ({ category, name, status, detail });

function osChecks(deps) {
  const o = deps.os;
  const version = typeof o.version === 'function' ? o.version() : o.type();
  return [
    check('OS', 'System', 'INFO', `${version} (${o.type()} ${o.release()}, ${o.arch()})`),
    check('OS', 'Host', 'INFO', `${o.hostname()}, up ${(o.uptime() / 3600).toFixed(1)} h`),
    check('OS', 'Memory', 'INFO', `${gb(o.freemem())} free of ${gb(o.totalmem())}`),
  ];
}

function diskChecks(deps) {
  let rows = [];
  if (deps.platform === 'win32') {
    const r = common.powershell(
      deps.run,
      'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object { "$($_.DeviceID),$($_.FreeSpace),$($_.Size)" }'
    );
    if (r.ok) rows = parseWindowsDisks(r.out);
  } else {
    const r = deps.run('df', ['-kP']);
    if (r.ok || r.out) rows = parseDf(r.out);
  }
  if (!rows.length) return [check('Disk', 'Free space', 'UNKNOWN', 'could not read disk information')];
  return rows.map((d) => {
    const pct = (d.free / d.total) * 100;
    const detail = `${gb(d.free)} free of ${gb(d.total)} (${pct.toFixed(1)}%)`;
    return check('Disk', d.name, pct < LOW_DISK_PERCENT ? 'WARN' : 'OK', detail);
  });
}

function firewallChecks(deps) {
  const unknown = (why) => [check('Firewall', 'Status', 'UNKNOWN', why)];
  if (deps.platform === 'win32') {
    const r = common.powershell(
      deps.run,
      'Get-NetFirewallProfile | ForEach-Object { "$($_.Name),$($_.Enabled)" }'
    );
    const rows = r.ok ? parseWindowsFirewall(r.out) : [];
    if (!rows.length) return unknown('could not read firewall profiles');
    const off = rows.filter((p) => !p.enabled).map((p) => p.name);
    return off.length
      ? [check('Firewall', 'Status', 'WARN', `disabled for: ${off.join(', ')}`)]
      : [check('Firewall', 'Status', 'OK', `enabled for ${rows.map((p) => p.name).join(', ')}`)];
  }
  if (deps.platform === 'darwin') {
    const r = deps.run('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate']);
    if (!r.ok) return unknown('could not query the application firewall');
    return /enabled/i.test(r.out)
      ? [check('Firewall', 'Status', 'OK', 'enabled')]
      : [check('Firewall', 'Status', 'WARN', 'disabled')];
  }
  const ufw = deps.run('ufw', ['status']);
  if (ufw.ok && /Status:\s*active/i.test(ufw.out)) return [check('Firewall', 'Status', 'OK', 'ufw active')];
  if (ufw.ok && /Status:\s*inactive/i.test(ufw.out)) return [check('Firewall', 'Status', 'WARN', 'ufw inactive')];
  const fw = deps.run('firewall-cmd', ['--state']);
  if (fw.ok && /running/i.test(fw.out)) return [check('Firewall', 'Status', 'OK', 'firewalld running')];
  return unknown('no readable firewall status (may need elevated rights)');
}

function updateChecks(deps) {
  const now = deps.now;
  if (deps.platform === 'win32') {
    const out = [];
    const hot = common.powershell(
      deps.run,
      "$h = Get-HotFix | Where-Object { $_.InstalledOn } | Sort-Object InstalledOn -Descending | Select-Object -First 1; if ($h) { $h.InstalledOn.ToString('yyyy-MM-dd') }"
    );
    const date = hot.ok ? hot.out.trim() : '';
    const age = /^\d{4}-\d{2}-\d{2}$/.test(date) ? daysSince(date, now) : null;
    if (age === null) {
      out.push(check('Updates', 'Last update installed', 'UNKNOWN', 'no install date available'));
    } else {
      out.push(
        check('Updates', 'Last update installed', age > STALE_UPDATE_DAYS ? 'WARN' : 'OK', `${date} (${age} days ago)`)
      );
    }
    const reboot = common.powershell(
      deps.run,
      "(Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired') -or (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending')"
    );
    if (!reboot.ok || !/^(true|false)$/i.test(reboot.out.trim())) {
      out.push(check('Updates', 'Pending restart', 'UNKNOWN', 'could not read restart flag'));
    } else {
      const pending = /true/i.test(reboot.out);
      out.push(check('Updates', 'Pending restart', pending ? 'WARN' : 'OK', pending ? 'restart required' : 'none'));
    }
    return out;
  }
  if (deps.platform === 'darwin') {
    const r = deps.run('softwareupdate', ['--history']);
    const last = r.ok ? r.out.trim().split('\n').filter(Boolean).pop() : '';
    return [check('Updates', 'Last update installed', last ? 'INFO' : 'UNKNOWN', last ? last.trim() : 'history unavailable')];
  }
  const out = [];
  const m = deps.fileMtime('/var/lib/apt/periodic/update-success-stamp');
  if (m) {
    const age = Math.floor((now - m) / 86400000);
    out.push(check('Updates', 'Package lists refreshed', age > STALE_UPDATE_DAYS ? 'WARN' : 'OK', `${age} days ago`));
  } else {
    out.push(check('Updates', 'Package lists refreshed', 'UNKNOWN', 'no apt timestamp found'));
  }
  if (deps.exists('/var/run/reboot-required')) {
    out.push(check('Updates', 'Pending restart', 'WARN', 'restart required'));
  }
  return out;
}

function collect(deps) {
  const safe = (fn) => {
    try {
      return fn(deps);
    } catch (err) {
      return [check('Error', fn.name, 'UNKNOWN', err.message)];
    }
  };
  return [...safe(osChecks), ...safe(diskChecks), ...safe(firewallChecks), ...safe(updateChecks)];
}

function formatReport(checks, now = new Date()) {
  const lines = [`PC Health Report - ${common.timeStamp(now)}`, '='.repeat(40)];
  for (const c of checks) {
    lines.push(`[${c.status.padEnd(7)}] ${c.category}: ${c.name} - ${c.detail}`);
  }
  const warns = checks.filter((c) => c.status === 'WARN').length;
  lines.push('', warns ? `${warns} warning(s) found.` : 'No warnings.', '(Read-only check: nothing was changed.)');
  return lines.join('\n');
}

function realDeps() {
  const mtime = (p) => {
    try {
      return fs.statSync(p).mtime;
    } catch {
      return null;
    }
  };
  return { platform: process.platform, os, run: common.run, fileMtime: mtime, exists: fs.existsSync, now: new Date() };
}

function main(argv) {
  const deps = realDeps();
  const checks = collect(deps);
  const report = formatReport(checks, deps.now);
  console.log(report);
  if (common.wantsSave(argv)) {
    console.log(`\nReport saved to ${common.saveReport('pc-health', report, process.cwd(), deps.now)}`);
  }
  return checks.some((c) => c.status === 'WARN') ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { parseDf, parseWindowsDisks, parseWindowsFirewall, daysSince, collect, formatReport, main };
