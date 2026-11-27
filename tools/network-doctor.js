#!/usr/bin/env node
'use strict';
// network-doctor.js - READ-ONLY 5-step "no internet" troubleshooting ladder.
// It only reads interface info, sends pings and does one DNS lookup.
// It never changes any setting (no release/renew, no flush, no adapter reset).
// Usage: node tools/network-doctor.js [--save]
const os = require('node:os');
const dns = require('node:dns').promises;
const common = require('./common');

const INTERNET_IP = '1.1.1.1';
const TEST_DOMAIN = 'one.one.one.one';

const isApipa = (ip) => /^169\.254\./.test(ip);

// ---- parsers (pure, unit-tested) -------------------------------------------

function listAddresses(interfaces) {
  const found = [];
  for (const [name, addrs] of Object.entries(interfaces || {})) {
    for (const a of addrs || []) {
      if (a.internal) continue;
      const v4 = a.family === 'IPv4' || a.family === 4;
      if (!v4 && /^fe80/i.test(a.address)) continue; // IPv6 link-local alone is not "connected"
      found.push({ name, address: a.address, v4 });
    }
  }
  return found;
}

function parseGateway(platform, text) {
  const t = String(text);
  let m;
  if (platform === 'win32') m = t.match(/^\s*(\d{1,3}(?:\.\d{1,3}){3})\s*$/m);
  else if (platform === 'darwin') m = t.match(/gateway:\s*(\d{1,3}(?:\.\d{1,3}){3})/);
  else m = t.match(/default via\s+(\d{1,3}(?:\.\d{1,3}){3})/);
  return m && m[1] !== '0.0.0.0' ? m[1] : null;
}

// A ping only counts as success if a real echo reply (with a TTL) came back.
function pingSucceeded(result) {
  return Boolean(result && result.ok && /ttl[=:]/i.test(result.out));
}

function gatewayCommand(platform) {
  if (platform === 'win32') return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1 -ExpandProperty NextHop"]];
  if (platform === 'darwin') return ['route', ['-n', 'get', 'default']];
  return ['ip', ['route', 'show', 'default']];
}

function pingArgs(platform, host) {
  return platform === 'win32' ? ['-n', '2', '-w', '2000', host] : ['-c', '2', host];
}

// ---- the ladder ------------------------------------------------------------

const HINTS = {
  1: 'No active network connection. Check the cable, Wi-Fi switch/airplane mode, and that the adapter is enabled.',
  2: 'No valid IP address. A 169.254.x.x (APIPA) address means DHCP did not answer - check the router/DHCP server.',
  3: 'The router/gateway does not answer. Check the cable or Wi-Fi signal and power-cycle the router.',
  4: 'The router answers but the internet does not. Likely an ISP/modem/WAN problem, or a firewall/VPN blocking traffic.',
  5: 'Internet works by IP but names do not resolve. This is a DNS problem - check the DNS servers in use.',
};

async function diagnose(deps) {
  const steps = [];
  const add = (n, name, pass, detail) => steps.push({ n, name, pass, detail });

  // 1. Network interface connected
  const addrs = listAddresses(deps.os.networkInterfaces());
  const ifaces = [...new Set(addrs.map((a) => a.name))];
  add(1, 'Network interface connected', ifaces.length > 0,
    ifaces.length ? ifaces.join(', ') : 'no active non-loopback interface found');

  // 2. Valid IP address (flag APIPA)
  const v4 = addrs.filter((a) => a.v4);
  const good = v4.filter((a) => !isApipa(a.address));
  const apipa = v4.filter((a) => isApipa(a.address));
  if (good.length) add(2, 'Valid IP address', true, good.map((a) => `${a.address} (${a.name})`).join(', '));
  else if (apipa.length) add(2, 'Valid IP address', false, `${apipa.map((a) => a.address).join(', ')} is an APIPA (169.254.x.x) address - DHCP failed`);
  else add(2, 'Valid IP address', false, 'no IPv4 address assigned');

  // 3. Ping default gateway
  const [gcmd, gargs] = gatewayCommand(deps.platform);
  const gateway = parseGateway(deps.platform, deps.run(gcmd, gargs).out);
  if (!gateway) add(3, 'Ping default gateway', false, 'no default gateway found');
  else {
    const ok = pingSucceeded(deps.run('ping', pingArgs(deps.platform, gateway)));
    add(3, 'Ping default gateway', ok, `${gateway} ${ok ? 'replied' : 'did not reply'}`);
  }

  // 4. Ping 1.1.1.1 (internet by IP, no DNS involved)
  const ok4 = pingSucceeded(deps.run('ping', pingArgs(deps.platform, INTERNET_IP)));
  add(4, `Ping ${INTERNET_IP}`, ok4, `${INTERNET_IP} ${ok4 ? 'replied' : 'did not reply'}`);

  // 5. Resolve and ping a domain name
  let resolved = null;
  try {
    const r = await deps.lookup(TEST_DOMAIN);
    resolved = typeof r === 'string' ? r : r && r.address;
  } catch {
    resolved = null;
  }
  if (!resolved) add(5, `Resolve/ping ${TEST_DOMAIN}`, false, `could not resolve ${TEST_DOMAIN}`);
  else {
    const ok = pingSucceeded(deps.run('ping', pingArgs(deps.platform, TEST_DOMAIN)));
    add(5, `Resolve/ping ${TEST_DOMAIN}`, ok, `resolved to ${resolved}, ping ${ok ? 'replied' : 'did not reply'}`);
  }

  const firstFail = steps.find((s) => !s.pass) || null;
  return { steps, firstFail };
}

function formatReport(result, now = new Date()) {
  const lines = [`Network Doctor - ${common.timeStamp(now)}`, '='.repeat(40)];
  let failed = false;
  for (const s of result.steps) {
    const note = failed && !s.pass ? ' (may be caused by an earlier failure)' : '';
    lines.push(`Step ${s.n}: ${s.name.padEnd(30)} ${s.pass ? 'PASS' : 'FAIL'}  - ${s.detail}${note}`);
    if (!s.pass) failed = true;
  }
  lines.push('');
  if (result.firstFail) {
    const f = result.firstFail;
    lines.push(`FIRST FAILING STEP: Step ${f.n} - ${f.name}`, `Hint: ${HINTS[f.n]}`);
    const later = result.steps.filter((s) => s.n > f.n);
    if (f.n === 3 && later.length && later.every((s) => s.pass)) {
      lines.push('Note: steps 4 and 5 passed, so traffic is reaching the internet through the gateway. '
        + 'The router most likely just blocks ping replies; this is probably not a real fault.');
    }
  } else {
    lines.push('All 5 steps passed. The network path looks healthy.');
  }
  lines.push('(Read-only check: nothing was changed.)');
  return lines.join('\n');
}

async function main(argv) {
  const deps = {
    platform: process.platform,
    os,
    run: common.run,
    lookup: (host) => dns.lookup(host, { family: 4 }),
  };
  const now = new Date();
  const result = await diagnose(deps);
  const report = formatReport(result, now);
  console.log(report);
  if (common.wantsSave(argv)) {
    console.log(`\nReport saved to ${common.saveReport('network-doctor', report, process.cwd(), now)}`);
  }
  return result.firstFail ? result.firstFail.n : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}

module.exports = { listAddresses, parseGateway, pingSucceeded, pingArgs, diagnose, formatReport, main };
