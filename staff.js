'use strict';
// staff.js - browser-based LEARNING MODEL of staff sign-in, roles, joiners and leavers.
// Real authentication runs on a server. All data here is fake and lives in the browser.
// No libraries: Web Crypto API for SHA-256 and HMAC-SHA1 (TOTP).
(() => {
  const GROUPS = ['Design', 'Sales', 'IT'];
  const CFG = globalThis.NorthlightConfig; // shared settings (config.js); defaults below if it is not loaded
  const KEYS = CFG
    ? { users: CFG.storageKeys.staffUsers, audit: CFG.storageKeys.staffAudit, session: CFG.storageKeys.staffSession }
    : { users: 'staff.users.v1', audit: 'staff.audit.v1', session: 'staff.session.v1' };
  const STEP_MS = 30000;
  const AUDIT_MAX = 20;
  const CSV_MAX_CHARS = 100000;
  const CSV_MAX_ROWS = 100;
  const DOMAIN = 'northlight.example';
  const NAME_RE = /^[\p{L}][\p{L}\p{M} .'’-]*$/u;
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // Fake demo staff. Passwords are hashed at first load; only salt+hash are stored.
  const SEED = [
    { name: 'Aria Lindqvist', group: 'Design', role: 'Art Director', password: 'Aria-Demo-2026', totpSecret: 'KRSXG5CTMVRXEZLU' },
    { name: 'Maya Okafor', group: 'Design', role: 'Junior Designer', password: 'Maya-Demo-2026', totpSecret: 'MFRGGZDFMZTWQ2LK', starter: true },
    { name: 'Ben Carter', group: 'Sales', role: 'Sales Manager', password: 'Ben-Demo-2026', totpSecret: 'NBSWY3DPEB3W64TM' },
    { name: 'Priya Nair', group: 'Sales', role: 'Account Executive', password: 'Priya-Demo-2026', totpSecret: 'ONUGC43FNZ2GK4TF' },
    { name: 'Sam Reyes', group: 'IT', role: 'IT Manager', password: 'Sam-Demo-2026', totpSecret: 'PFXXK4TUMVZXIZLS' },
    { name: 'Tom Hale', group: 'IT', role: 'Support Engineer', password: 'Tom-Demo-2026', totpSecret: 'ORSXG5BAMFWGS43U' },
  ];

  // ---------- storage (falls back to memory if the browser blocks it) ----------
  const memoryStore = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  const pickStore = (name) => {
    if (typeof document === 'undefined') return memoryStore();
    try {
      const s = window[name];
      s.setItem('__t', '1');
      s.removeItem('__t');
      return s;
    } catch {
      return memoryStore();
    }
  };
  let store = pickStore('localStorage');
  let session = pickStore('sessionStorage');
  let users = [];
  let audit = [];

  const save = () => {
    try {
      store.setItem(KEYS.users, JSON.stringify(users));
      store.setItem(KEYS.audit, JSON.stringify(audit));
    } catch { /* storage full or blocked: keep working in memory */ }
  };
  const load = () => {
    try {
      const u = JSON.parse(store.getItem(KEYS.users));
      const a = JSON.parse(store.getItem(KEYS.audit));
      users = Array.isArray(u) ? u : [];
      audit = Array.isArray(a) ? a : [];
    } catch {
      users = [];
      audit = [];
    }
  };
  const log = (msg) => {
    audit.unshift({ t: new Date().toISOString(), msg });
    audit.length = Math.min(audit.length, AUDIT_MAX);
    save();
  };

  // ---------- crypto helpers ----------
  const subtle = () => globalThis.crypto && globalThis.crypto.subtle;
  const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const randomHex = (n) => toHex(globalThis.crypto.getRandomValues(new Uint8Array(n)));
  async function sha256Hex(text) {
    return toHex(await subtle().digest('SHA-256', new TextEncoder().encode(text)));
  }
  const hashPassword = (salt, password) => sha256Hex(`${salt}:${password}`);
  function safeEqual(a, b) {
    if (a.length !== b.length) return false;
    let d = 0;
    for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
  }

  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  function base32Encode(bytes) {
    let bits = 0, val = 0, out = '';
    for (const b of bytes) {
      val = (val << 8) | b;
      bits += 8;
      while (bits >= 5) {
        out += B32[(val >>> (bits - 5)) & 31];
        bits -= 5;
      }
      val &= (1 << bits) - 1;
    }
    if (bits > 0) out += B32[(val << (5 - bits)) & 31];
    return out;
  }
  function base32Decode(text) {
    const s = String(text).replace(/=+$/, '').replace(/\s+/g, '').toUpperCase();
    let bits = 0, val = 0;
    const out = [];
    for (const ch of s) {
      const i = B32.indexOf(ch);
      if (i < 0) throw new Error('Invalid base32');
      val = (val << 5) | i;
      bits += 5;
      if (bits >= 8) {
        out.push((val >>> (bits - 8)) & 255);
        bits -= 8;
        val &= (1 << bits) - 1;
      }
    }
    return new Uint8Array(out);
  }
  const randomSecret = () => base32Encode(globalThis.crypto.getRandomValues(new Uint8Array(10)));

  // RFC 4226 HOTP / RFC 6238 TOTP (HMAC-SHA1, 30 s steps)
  async function hotp(keyBytes, counter, digits = 6) {
    const key = await subtle().importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const msg = new ArrayBuffer(8);
    const dv = new DataView(msg);
    dv.setUint32(0, Math.floor(counter / 2 ** 32));
    dv.setUint32(4, counter >>> 0);
    const h = new Uint8Array(await subtle().sign('HMAC', key, msg));
    const o = h[19] & 15;
    const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
    return String(bin % 10 ** digits).padStart(digits, '0');
  }
  const totp = (secret, now = Date.now(), digits = 6) => hotp(base32Decode(secret), Math.floor(now / STEP_MS), digits);

  // Accepts the current step and one either side. A step already used is rejected (replay).
  async function verifyTotp(secret, code, now = Date.now(), lastStep = 0) {
    const out = { step: null, reused: false };
    if (!/^\d{6}$/.test(String(code))) return out;
    const key = base32Decode(secret);
    const cur = Math.floor(now / STEP_MS);
    for (const s of [cur - 1, cur, cur + 1]) {
      if (safeEqual(await hotp(key, s), String(code))) {
        if (s <= lastStep) out.reused = true;
        else return { step: s, reused: false };
      }
    }
    return out;
  }

  // ---------- user helpers ----------
  const byId = (id) => users.find((u) => u.id === id) || null;
  const normGroup = (g) => GROUPS.find((x) => x.toLowerCase() === String(g || '').trim().toLowerCase()) || null;
  const activeITCount = () => users.filter((u) => u.status === 'active' && u.group === 'IT').length;
  const canAdmin = (u) => Boolean(u && u.status === 'active' && u.group === 'IT');
  const adminActor = (id) => {
    const u = byId(id);
    return canAdmin(u) ? u : null;
  };

  function deriveUsername(name) {
    const words = String(name).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z\s-]/g, '').split(/[\s-]+/).filter(Boolean);
    if (!words.length) return '';
    return words.length === 1 ? words[0] : `${words[0]}.${words[words.length - 1]}`;
  }
  function findByIdent(ident) {
    const k = String(ident || '').trim().toLowerCase();
    if (!k) return null;
    return users.find((u) => u.username.toLowerCase() === k || u.email.toLowerCase() === k) || null;
  }
  function tempPassword(len = 12) {
    const alpha = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    let out = '';
    while (out.length < len) {
      for (const b of globalThis.crypto.getRandomValues(new Uint8Array(len * 2))) {
        if (b < 224 && out.length < len) out += alpha[b % alpha.length]; // rejection sampling: no modulo bias
      }
    }
    return out;
  }

  async function seedUsers() {
    users = [];
    for (const s of SEED) {
      const salt = randomHex(16);
      const username = deriveUsername(s.name);
      users.push({
        id: `u-${username}`, name: s.name, username, email: `${username}@${DOMAIN}`, group: s.group, role: s.role,
        salt, hash: await hashPassword(salt, s.password), totpSecret: s.totpSecret,
        status: 'active', leaverDate: null, lastTotpStep: 0, starter: Boolean(s.starter),
      });
    }
    audit = [];
    log('Demo data created (6 fake users).');
  }
  async function init() {
    load();
    if (!users.length) await seedUsers();
    return users;
  }
  async function resetDemo() {
    session.removeItem(KEYS.session);
    await seedUsers();
    return users;
  }
  const demoLogins = () => SEED.map((s) => ({ name: s.name, username: deriveUsername(s.name), password: s.password, group: s.group, role: s.role }));

  // ---------- sign-in (two steps) ----------
  async function checkPassword(ident, password) {
    const u = findByIdent(ident);
    const h = await hashPassword(u ? u.salt : 'no-such-user', String(password)); // hash even for unknown users
    if (u && u.status !== 'active') {
      log(`Blocked sign-in attempt by leaver ${u.username}.`);
      return { ok: false };
    }
    if (!u || !safeEqual(h, u.hash)) {
      log(`Failed sign-in (password) for "${String(ident).trim().slice(0, 40)}".`);
      return { ok: false };
    }
    return { ok: true, userId: u.id };
  }
  async function checkSecondFactor(userId, code, now = Date.now()) {
    const u = byId(userId);
    if (!u || u.status !== 'active') {
      log(`Blocked sign-in (second step) for ${u ? u.username : 'unknown user'}.`);
      return { ok: false, reason: 'blocked' };
    }
    const r = await verifyTotp(u.totpSecret, code, now, u.lastTotpStep || 0);
    if (r.step === null) {
      log(`Failed sign-in (code) for ${u.username}.`);
      return { ok: false, reason: r.reused ? 'reused' : 'wrong' };
    }
    u.lastTotpStep = r.step;
    session.setItem(KEYS.session, u.id);
    log(`${u.username} signed in.`);
    return { ok: true };
  }
  function currentUser() {
    const u = byId(session.getItem(KEYS.session));
    if (!u || u.status !== 'active') {
      session.removeItem(KEYS.session);
      return null;
    }
    return u;
  }
  function signOut() {
    const u = currentUser();
    session.removeItem(KEYS.session);
    if (u) log(`${u.username} signed out.`);
  }

  // ---------- joiners, leavers, CSV (IT only; the check is repeated on every action) ----------
  const fail = (error) => ({ ok: false, error });

  async function buildUser(e) {
    const name = String(e.name || '').trim();
    if (!name || name.length > 60 || !NAME_RE.test(name)) return { error: 'invalid name' };
    const group = normGroup(e.group);
    if (!group) return { error: 'group must be Design, Sales or IT' };
    const role = String(e.role || '').trim();
    if (!role || role.length > 40 || /[\u0000-\u001f]/.test(role)) return { error: 'invalid role' };
    let email = String(e.email || '').trim().toLowerCase();
    let username;
    if (email) {
      if (email.length > 80 || !EMAIL_RE.test(email)) return { error: 'invalid email' };
      username = email.split('@')[0];
    } else {
      username = deriveUsername(name);
      if (!username) return { error: 'could not derive a username' };
      email = `${username}@${DOMAIN}`;
    }
    if (users.some((u) => u.email.toLowerCase() === email || u.username.toLowerCase() === username)) {
      return { error: 'a user with that username or email already exists' };
    }
    let password = String(e.password || '');
    let generated = false;
    if (!password) {
      password = tempPassword();
      generated = true;
    } else if (password.length < 8 || password.length > 128) {
      return { error: 'password must be 8-128 characters' };
    }
    const salt = randomHex(16);
    const user = {
      id: `u-${randomHex(4)}`, name, username, email, group, role, salt, hash: await hashPassword(salt, password),
      totpSecret: randomSecret(), status: 'active', leaverDate: null, lastTotpStep: 0, starter: Boolean(e.starter),
    };
    return { user, password, generated };
  }

  async function addJoiner(actorId, entry) {
    const actor = adminActor(actorId);
    if (!actor) return fail('Only active IT staff can add users.');
    const b = await buildUser({ ...entry, starter: true });
    if (b.error) return fail(b.error);
    if (!adminActor(actorId)) return fail('Only active IT staff can add users.');
    users.push(b.user);
    log(`${actor.username} added joiner ${b.user.username} (${b.user.group}).`);
    return { ok: true, user: b.user, password: b.password, generated: b.generated };
  }

  function markLeaver(actorId, targetId) {
    const actor = adminActor(actorId);
    if (!actor) return fail('Only active IT staff can mark leavers.');
    const t = byId(targetId);
    if (!t) return fail('User not found.');
    if (t.id === actor.id) return fail('You cannot mark yourself as a leaver.');
    if (t.status !== 'active') return fail(`${t.name} is already a leaver.`);
    if (t.group === 'IT' && activeITCount() <= 1) return fail('The last active IT user cannot be removed.');
    t.status = 'leaver';
    t.leaverDate = new Date().toISOString().slice(0, 10);
    log(`${actor.username} marked ${t.username} as a leaver.`);
    return { ok: true, user: t };
  }
  function reactivate(actorId, targetId) {
    const actor = adminActor(actorId);
    if (!actor) return fail('Only active IT staff can re-activate users.');
    const t = byId(targetId);
    if (!t || t.status !== 'leaver') return fail('User is not a leaver.');
    t.status = 'active';
    t.leaverDate = null;
    log(`${actor.username} re-activated ${t.username}.`);
    return { ok: true, user: t };
  }

  function parseCsv(text) {
    const rows = [];
    let row = [], field = '', q = false;
    const s = String(text).replace(/^﻿/, '');
    const endRow = () => {
      row.push(field);
      field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    };
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) {
        if (c === '"') {
          if (s[i + 1] === '"') { field += '"'; i++; } else q = false;
        } else field += c;
      } else if (c === '"' && field === '') q = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; endRow(); }
      else field += c;
    }
    endRow();
    return rows;
  }

  async function importCsv(actorId, text) {
    const actor = adminActor(actorId);
    if (!actor) return fail('Only active IT staff can import users.');
    const raw = String(text || '');
    if (!raw.trim()) return fail('Paste CSV text or choose a file first.');
    if (raw.length > CSV_MAX_CHARS) return fail('CSV is too large (limit 100,000 characters).');
    const rows = parseCsv(raw);
    const header = (rows[0] || []).map((h) => h.trim().toLowerCase());
    const col = (n) => header.indexOf(n);
    if (['name', 'email', 'group', 'role'].some((n) => col(n) < 0)) {
      return fail('The first row must be a header with the columns: name,email,group,role,password (password is optional).');
    }
    const data = rows.slice(1);
    if (!data.length) return fail('No data rows found under the header.');
    if (data.length > CSV_MAX_ROWS) return fail(`Too many rows (limit ${CSV_MAX_ROWS}).`);
    const added = [], skipped = [];
    for (let i = 0; i < data.length; i++) {
      if (!adminActor(actorId)) { skipped.push({ row: i + 1, reason: 'sign-in no longer has IT access' }); break; }
      const r = data[i];
      const get = (n) => (col(n) >= 0 ? r[col(n)] || '' : '');
      const b = await buildUser({ name: get('name'), email: get('email'), group: get('group'), role: get('role'), password: get('password'), starter: true });
      if (b.error) { skipped.push({ row: i + 1, reason: b.error }); continue; }
      users.push(b.user);
      added.push({ name: b.user.name, username: b.user.username, group: b.user.group, password: b.generated ? b.password : null });
    }
    log(`${actor.username} imported CSV: ${added.length} added, ${skipped.length} skipped.`);
    return { ok: true, added, skipped };
  }

  const api = {
    GROUPS, hotp, totp, verifyTotp, base32Encode, base32Decode, sha256Hex, hashPassword, parseCsv, deriveUsername,
    init, resetDemo, demoLogins, checkPassword, checkSecondFactor, currentUser, signOut, canAdmin,
    addJoiner, markLeaver, reactivate, importCsv,
    getUsers: () => users, getAudit: () => audit, save,
    _reload: () => { users = []; audit = []; load(); },
    _useMemoryStorage: () => { store = memoryStore(); session = memoryStore(); users = []; audit = []; },
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document !== 'undefined') window.Staff = api;
  if (typeof document === 'undefined') return;

  // ============================ UI ============================
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, kids = []) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const c of [].concat(kids)) n.append(c);
    return n;
  };
  const clear = (n) => { while (n.firstChild) n.removeChild(n.firstChild); };
  const say = (msg) => { $('status').textContent = msg; };

  let pendingId = null;
  let attempts = 0;
  let authStep = -1;

  function renderSession() {
    const me = currentUser();
    $('form1').hidden = Boolean(me) || Boolean(pendingId);
    $('form2').hidden = !pendingId || Boolean(me);
    $('signedin').hidden = !me;
    if (me) {
      $('who').textContent = `Signed in as ${me.name} - ${me.role} (${me.group})`;
      $('access').textContent = canAdmin(me)
        ? 'You are in the IT group, so the IT Admin section below is open.'
        : 'You are not in the IT group, so the IT Admin section stays closed.';
    }
  }

  function renderDemo() {
    const body = $('demoRows');
    clear(body);
    for (const d of api.demoLogins()) {
      body.append(el('tr', {}, [d.name, d.username, d.password, d.group].map((t) => el('td', { text: t }))));
    }
    const sel = $('authUser');
    const keep = sel.value;
    clear(sel);
    for (const u of users) sel.append(el('option', { value: u.id, text: `${u.name} (${u.group})${u.status === 'leaver' ? ' - leaver' : ''}` }));
    if (keep && byId(keep)) sel.value = keep;
    authStep = -1;
    updateAuth();
  }

  async function updateAuth() {
    const u = byId($('authUser').value);
    if (!u) return;
    const now = Date.now();
    const step = Math.floor(now / STEP_MS);
    if (step !== authStep || $('code').dataset.uid !== u.id) {
      authStep = step;
      const c = await totp(u.totpSecret, now);
      $('code').textContent = `${c.slice(0, 3)} ${c.slice(3)}`;
      $('code').dataset.uid = u.id;
    }
    const left = Math.ceil((STEP_MS - (now % STEP_MS)) / 1000);
    $('left').textContent = `Expires in ${left} s`;
    $('bar').style.width = `${(left / 30) * 100}%`;
  }

  function renderAdmin() {
    const me = currentUser();
    const ok = canAdmin(me);
    $('adminBody').hidden = !ok;
    $('adminLocked').hidden = ok;
    if (!ok) {
      $('adminLocked').textContent = me
        ? 'Restricted to the IT group. Your account does not have access to this section.'
        : 'Restricted to the IT group. Sign in as an IT user (Sam Reyes or Tom Hale) to open it.';
      return;
    }
    const list = $('dir');
    clear(list);
    const sorted = [...users].sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
    for (const u of sorted) {
      const leaver = u.status === 'leaver';
      const btn = leaver
        ? el('button', { type: 'button', class: 'btn', text: 'Re-activate', onclick: () => act(reactivate(me.id, u.id)) })
        : el('button', { type: 'button', class: 'btn danger', text: 'Mark as leaver', onclick: () => act(markLeaver(me.id, u.id)) });
      if (!leaver && u.id === me.id) { btn.disabled = true; btn.title = 'You cannot mark yourself as a leaver'; }
      list.append(el('tr', {}, [
        el('td', { text: u.name }), el('td', { text: u.username }), el('td', { text: u.group }), el('td', { text: u.role }),
        el('td', {}, [
          el('span', { class: `badge ${leaver ? 'P1' : 's-done'}`, text: leaver ? `Leaver ${u.leaverDate || ''}`.trim() : 'Active' }),
          ...(u.starter && !leaver ? [' ', el('span', { class: 'badge s-new', text: 'New starter' })] : []),
        ]),
        el('td', {}, [btn]),
      ]));
    }
    const al = $('audit');
    clear(al);
    for (const a of audit) al.append(el('li', { text: `${a.t.replace('T', ' ').slice(0, 19)} - ${a.msg}` }));
  }

  function act(r) {
    say(r.ok ? 'Done.' : r.error);
    renderAll();
  }
  function renderAll() {
    renderSession();
    renderAdmin();
    renderDemo();
  }

  function wire() {
    $('form1').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('err1').textContent = '';
      const btn = $('go1');
      btn.disabled = true;
      try {
        const r = await api.checkPassword($('ident').value, $('pw').value);
        $('pw').value = '';
        if (!r.ok) { $('err1').textContent = 'Incorrect username or password.'; renderAdmin(); return; }
        pendingId = r.userId;
        attempts = 0;
        $('err2').textContent = '';
        renderSession();
        $('otp').focus();
        say('Step 1 passed. Enter the 6-digit code from the authenticator panel.');
      } finally { btn.disabled = false; }
    });
    $('form2').addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await api.checkSecondFactor(pendingId, $('otp').value.trim());
      $('otp').value = '';
      if (r.ok) {
        pendingId = null;
        $('ident').value = '';
        say('Signed in.');
        renderAll();
        return;
      }
      attempts++;
      if (r.reason === 'blocked' || attempts >= 3) {
        pendingId = null;
        $('err1').textContent = r.reason === 'blocked' ? 'Incorrect username or password.' : 'Too many incorrect codes. Start again.';
        renderAll();
        return;
      }
      $('err2').textContent = r.reason === 'reused'
        ? 'That code was already used. Wait for the next one.'
        : `Incorrect code. ${3 - attempts} attempt(s) left.`;
    });
    $('cancel2').addEventListener('click', () => { pendingId = null; $('err2').textContent = ''; renderAll(); });
    $('signout').addEventListener('click', () => { api.signOut(); say('Signed out.'); renderAll(); });
    $('authUser').addEventListener('change', () => { authStep = -1; updateAuth(); });
    $('reset').addEventListener('click', async () => {
      pendingId = null;
      await api.resetDemo();
      say('Demo data reset.');
      renderAll();
    });

    $('joinerForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const me = currentUser();
      const r = await api.addJoiner(me && me.id, { name: $('jName').value, group: $('jGroup').value, role: $('jRole').value });
      const out = $('joinerResult');
      clear(out);
      if (!r.ok) { out.textContent = r.error; renderAll(); return; }
      out.textContent = `Added ${r.user.name}. Username: ${r.user.username}. Temporary password: ${r.password} (shown once - pass it on securely).`;
      $('joinerForm').reset();
      renderAll();
    });

    $('csvFile').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      if (f.size > CSV_MAX_CHARS) { $('csvResult').textContent = 'File is too large (limit 100 KB).'; return; }
      $('csvText').value = await f.text();
    });
    $('csvGo').addEventListener('click', async () => {
      const me = currentUser();
      const r = await api.importCsv(me && me.id, $('csvText').value);
      const out = $('csvResult');
      clear(out);
      if (!r.ok) { out.textContent = r.error; renderAll(); return; }
      out.append(el('p', { text: `Imported ${r.added.length} user(s), skipped ${r.skipped.length}.` }));
      const ul = el('ul');
      for (const a of r.added) ul.append(el('li', { text: `Added ${a.name} (${a.username}, ${a.group})${a.password ? ` - temporary password: ${a.password}` : ''}` }));
      for (const s of r.skipped) ul.append(el('li', { class: 'error', text: `Row ${s.row} skipped: ${s.reason}` }));
      out.append(ul);
      if (r.added.length) $('csvText').value = '';
      renderAll();
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    if (!subtle()) {
      $('status').textContent = 'This page needs the Web Crypto API (use a current browser over https or localhost).';
      return;
    }
    await init();
    wire();
    renderAll();
    setInterval(() => { updateAuth(); if (!currentUser() && !$('adminBody').hidden) renderAdmin(); }, 1000);
  });
})();
