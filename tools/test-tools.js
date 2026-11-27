'use strict';
// Tests for pc-health.js and network-doctor.js using fake command output.
// Nothing here touches the real network or system. Run: node tools/test-tools.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const common = require('./common');
const pc = require('./pc-health');
const nd = require('./network-doctor');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// Builds a fake run(): matches the joined "cmd args" against [substring, result] rules.
function fakeRun(rules) {
  const calls = [];
  const fn = (cmd, args = []) => {
    const line = [cmd, ...args].join(' ');
    calls.push(line);
    for (const [needle, result] of rules) {
      if (line.includes(needle)) return result;
    }
    return { ok: false, out: '' };
  };
  fn.calls = calls;
  return fn;
}
const ok = (out) => ({ ok: true, out });
const bad = (out = '') => ({ ok: false, out });
const NOW = new Date('2026-11-27T12:00:00');
const GB = 1024 ** 3;

const FORBIDDEN = /Set-|Remove-|New-|Enable-|Disable-|Restart-|Start-|Stop-|Clear-|netsh|\/release|\/renew|flushdns|ifconfig .* up|ip (link|addr) (set|add|del)/i;
const assertReadOnly = (run) => {
  for (const c of run.calls) assert.doesNotMatch(c, FORBIDDEN, `mutating command issued: ${c}`);
};

// ---------------------------------------------------------------- pc-health

const fakeOs = (over = {}) => ({
  type: () => 'Windows_NT', release: () => '10.0.26300', arch: () => 'x64', version: () => 'Windows 11 Pro',
  hostname: () => 'TESTPC', uptime: () => 7200, totalmem: () => 16 * GB, freemem: () => 8 * GB, ...over,
});

function winRun(over = {}) {
  return fakeRun([
    ['Win32_LogicalDisk', ok(over.disk ?? `C:,${100 * GB},${500 * GB}\r\nD:,${300 * GB},${400 * GB}\r\n`)],
    ['Get-NetFirewallProfile', ok(over.fw ?? 'Domain,True\r\nPrivate,True\r\nPublic,True\r\n')],
    ['Get-HotFix', over.hot ?? ok('2026-11-10\r\n')],
    ['RebootRequired', ok(over.reboot ?? 'False\r\n')],
  ]);
}
const winDeps = (run) => ({ platform: 'win32', os: fakeOs(), run, fileMtime: () => null, exists: () => false, now: NOW });
const find = (checks, category, name) => checks.find((c) => c.category === category && (!name || c.name === name));

test('pc-health: parseDf reads df -kP and skips pseudo filesystems', () => {
  const df = ['Filesystem 1024-blocks Used Available Capacity Mounted on',
    '/dev/sda1 1000000 400000 600000 40% /', 'tmpfs 500 0 500 0% /dev/shm',
    '/dev/disk3s1 2000000 1000000 1000000 50% /System/Volumes/VM'].join('\n');
  const rows = pc.parseDf(df);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { name: '/', total: 1000000 * 1024, free: 600000 * 1024 });
});

test('pc-health: parseWindowsDisks and parseWindowsFirewall ignore junk lines', () => {
  assert.equal(pc.parseWindowsDisks('C:,100,200\r\nnoise\r\nD:,,\r\n').length, 1);
  assert.deepEqual(pc.parseWindowsFirewall('Domain,True\nPublic,False\nwarning text'),
    [{ name: 'Domain', enabled: true }, { name: 'Public', enabled: false }]);
});

test('pc-health: healthy Windows machine has no warnings', () => {
  const run = winRun();
  const checks = pc.collect(winDeps(run));
  assert.equal(checks.filter((c) => c.status === 'WARN').length, 0);
  assert.equal(find(checks, 'Disk', 'C:').status, 'OK');
  assert.equal(find(checks, 'Firewall').status, 'OK');
  assert.match(find(checks, 'Updates', 'Last update installed').detail, /17 days ago/);
  assertReadOnly(run);
});

test('pc-health: low disk space (<10%) warns', () => {
  const checks = pc.collect(winDeps(winRun({ disk: `C:,${20 * GB},${500 * GB}\n` })));
  assert.equal(find(checks, 'Disk', 'C:').status, 'WARN');
});

test('pc-health: disabled firewall profile warns and names it', () => {
  const checks = pc.collect(winDeps(winRun({ fw: 'Domain,True\nPrivate,True\nPublic,False\n' })));
  const fw = find(checks, 'Firewall');
  assert.equal(fw.status, 'WARN');
  assert.match(fw.detail, /Public/);
});

test('pc-health: stale updates and pending restart warn', () => {
  const checks = pc.collect(winDeps(winRun({ hot: ok('2026-01-05\n'), reboot: 'True\n' })));
  assert.equal(find(checks, 'Updates', 'Last update installed').status, 'WARN');
  assert.equal(find(checks, 'Updates', 'Pending restart').status, 'WARN');
});

test('pc-health: failing commands become UNKNOWN, never a crash', () => {
  const checks = pc.collect(winDeps(fakeRun([])));
  assert.equal(find(checks, 'Disk').status, 'UNKNOWN');
  assert.equal(find(checks, 'Firewall').status, 'UNKNOWN');
  assert.equal(find(checks, 'Updates', 'Last update installed').status, 'UNKNOWN');
  assert.equal(find(checks, 'OS', 'System').status, 'INFO');
});

test('pc-health: Linux path (ufw, df, apt stamp, reboot flag)', () => {
  const run = fakeRun([
    ['df -kP', ok('Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000 100 900 10% /\n')],
    ['ufw status', ok('Status: inactive\n')],
  ]);
  const deps = { platform: 'linux', os: fakeOs(), run, fileMtime: () => new Date('2026-11-20T00:00:00'),
    exists: (p) => p === '/var/run/reboot-required', now: NOW };
  const checks = pc.collect(deps);
  assert.equal(find(checks, 'Firewall').status, 'WARN');
  assert.equal(find(checks, 'Updates', 'Pending restart').status, 'WARN');
  assert.equal(find(checks, 'Updates', 'Package lists refreshed').status, 'OK');
  assertReadOnly(run);
});

test('pc-health: macOS firewall parsing', () => {
  const mk = (out) => ({ platform: 'darwin', os: fakeOs(), now: NOW, fileMtime: () => null, exists: () => false,
    run: fakeRun([['socketfilterfw', ok(out)], ['df -kP', bad()]]) });
  assert.equal(find(pc.collect(mk('Firewall is enabled. (State = 1)')), 'Firewall').status, 'OK');
  assert.equal(find(pc.collect(mk('Firewall is disabled. (State = 0)')), 'Firewall').status, 'WARN');
});

test('pc-health: report text lists statuses and the read-only note', () => {
  const text = pc.formatReport(pc.collect(winDeps(winRun({ disk: `C:,${20 * GB},${500 * GB}\n` }))), NOW);
  assert.match(text, /^PC Health Report - 2026-11-27 12:00/);
  assert.match(text, /\[WARN {3}\] Disk: C:/);
  assert.match(text, /1 warning\(s\) found/);
  assert.match(text, /nothing was changed/);
});

// ------------------------------------------------------------ network-doctor

const iface = (address, over = {}) => ({ address, family: 'IPv4', internal: false, ...over });
const goodNics = () => ({ Ethernet: [iface('192.168.1.20')], lo: [iface('127.0.0.1', { internal: true })] });
const REPLY = ok('Reply from x: bytes=32 time=1ms TTL=64\r\nReceived = 2\r\n');
const GATEWAY = ok('192.168.1.1\r\n');

function ndDeps({ nics = goodNics(), gateway = GATEWAY, gwPing = REPLY, ipPing = REPLY, domainPing = REPLY, dns = '1.1.1.1' } = {}) {
  const run = fakeRun([
    ['Get-NetRoute', gateway],
    ['ping -n 2 -w 2000 192.168.1.1', gwPing],
    ['ping -n 2 -w 2000 1.1.1.1', ipPing],
    ['ping -n 2 -w 2000 one.one.one.one', domainPing],
  ]);
  const lookup = async () => { if (!dns) throw new Error('ENOTFOUND'); return { address: dns, family: 4 }; };
  return { platform: 'win32', os: { networkInterfaces: () => nics }, run, lookup };
}

test('network-doctor: parsers', () => {
  assert.equal(nd.parseGateway('win32', '192.168.1.1\r\n'), '192.168.1.1');
  assert.equal(nd.parseGateway('win32', '0.0.0.0'), null);
  assert.equal(nd.parseGateway('darwin', '   gateway: 10.0.0.1\n  interface: en0'), '10.0.0.1');
  assert.equal(nd.parseGateway('linux', 'default via 172.16.0.1 dev eth0 proto dhcp'), '172.16.0.1');
  assert.equal(nd.parseGateway('linux', ''), null);
  assert.equal(nd.pingSucceeded(ok('Reply from 1.1.1.1: bytes=32 time=9ms TTL=58')), true);
  assert.equal(nd.pingSucceeded(ok('Reply from 192.168.1.5: Destination host unreachable.')), false); // exit 0 but no echo
  assert.equal(nd.pingSucceeded(bad('Request timed out.')), false);
  assert.deepEqual(nd.pingArgs('linux', 'x'), ['-c', '2', 'x']);
});

test('network-doctor: everything passes', async () => {
  const deps = ndDeps();
  const r = await nd.diagnose(deps);
  assert.equal(r.steps.length, 5);
  assert.ok(r.steps.every((s) => s.pass));
  assert.equal(r.firstFail, null);
  assert.match(nd.formatReport(r, NOW), /All 5 steps passed/);
  assertReadOnly(deps.run);
});

test('network-doctor: step 1 fails with no connected interface', async () => {
  const r = await nd.diagnose(ndDeps({ nics: { lo: [iface('127.0.0.1', { internal: true })] } }));
  assert.equal(r.firstFail.n, 1);
});

test('network-doctor: step 2 flags a 169.254.x.x APIPA address', async () => {
  const r = await nd.diagnose(ndDeps({ nics: { Wi_Fi: [iface('169.254.33.7')] } }));
  assert.equal(r.steps[0].pass, true);
  assert.equal(r.firstFail.n, 2);
  assert.match(r.firstFail.detail, /APIPA/);
});

test('network-doctor: step 3 fails when the gateway does not answer', async () => {
  const r = await nd.diagnose(ndDeps({ gwPing: bad('Request timed out.') }));
  assert.equal(r.firstFail.n, 3);
  const text = nd.formatReport(r, NOW);
  assert.match(text, /FIRST FAILING STEP: Step 3 - Ping default gateway/);
});

test('network-doctor: step 3 fail with steps 4-5 passing notes the router may block ping', async () => {
  const text = nd.formatReport(await nd.diagnose(ndDeps({ gwPing: bad() })), NOW);
  assert.match(text, /most likely just blocks ping/);
  const real = nd.formatReport(await nd.diagnose(ndDeps({ gwPing: bad(), ipPing: bad() })), NOW);
  assert.doesNotMatch(real, /most likely just blocks ping/);
});

test('network-doctor: step 3 fails when there is no default gateway', async () => {
  const r = await nd.diagnose(ndDeps({ gateway: bad() }));
  assert.equal(r.firstFail.n, 3);
  assert.match(r.firstFail.detail, /no default gateway/);
});

test('network-doctor: step 4 fails when 1.1.1.1 is unreachable', async () => {
  const r = await nd.diagnose(ndDeps({ ipPing: bad('Request timed out.'), domainPing: bad() }));
  assert.equal(r.firstFail.n, 4);
  assert.match(nd.formatReport(r, NOW), /Step 5:.*FAIL.*earlier failure/);
});

test('network-doctor: step 5 fails on DNS failure but IP ping works', async () => {
  const r = await nd.diagnose(ndDeps({ dns: null }));
  assert.equal(r.firstFail.n, 5);
  assert.equal(r.steps[3].pass, true);
  assert.match(nd.formatReport(r, NOW), /DNS problem/);
});

test('network-doctor: only the first failing step is named when several fail', async () => {
  const r = await nd.diagnose(ndDeps({ gwPing: bad(), ipPing: bad(), dns: null }));
  assert.equal(r.firstFail.n, 3);
  assert.equal(r.steps.filter((s) => !s.pass).length, 3);
});

// -------------------------------------------------------------- --save flag

test('--save: wantsSave detects the flag', () => {
  assert.equal(common.wantsSave(['--save']), true);
  assert.equal(common.wantsSave([]), false);
});

test('--save: writes a dated report file with the report text', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-test-'));
  try {
    const file = common.saveReport('pc-health', 'hello report', dir, new Date('2026-03-05T09:00:00'));
    assert.equal(path.basename(file), 'pc-health-report-2026-03-05.txt');
    assert.equal(fs.readFileSync(file, 'utf8'), 'hello report\n');
    assert.equal(path.basename(common.saveReport('network-doctor', 'x', dir, NOW)), 'network-doctor-report-2026-11-27.txt');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------- runner

(async () => {
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log(`  ok   ${t.name}`);
    } catch (err) {
      failed++;
      console.log(`  FAIL ${t.name}\n       ${err.message.split('\n').join('\n       ')}`);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} tests passed`);
  process.exitCode = failed ? 1 : 0;
})();
