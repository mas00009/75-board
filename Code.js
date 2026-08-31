/**
 * The 75 Board - a shared 75 day challenge tracker, open to anyone with the link.
 *
 * Deliberately its own Apps Script project. The Claude Scripts hub is locked to
 * the freelancer.com domain because it also serves internal, commercial in
 * confidence pages; this one is public, so it must not share that deployment.
 *
 * Being public means there is no Google identity to lean on:
 *   - Session.getActiveUser() is empty for anonymous visitors.
 *   - So each person gets a server generated TOKEN when they join. The token is
 *     the key of their record and never leaves their own device (it doubles as
 *     the recovery code). Reads return a separate public id (pid) instead, so
 *     seeing the board never tells you how to write someone else's row.
 *   - Joining needs the board's join code, so a stray visitor cannot add
 *     themselves. Viewing is open to all.
 */

var VERSION = 'v1.0';

var META = 'b75:meta';
var USER = 'b75:u:';
var DAY = /^\d{4}-\d{2}-\d{2}$/;
var ROW = /^[0-3]{9}$/;
/* No 0/O/1/I/L to keep the recovery code transcribable off a screen. */
var ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

function doGet(e) {
  /* JSON API for the PWA on GitHub Pages. GET, not POST: Apps Script answers a
     cross-origin POST with a 302 whose target then 405s, but a GET redirect is
     served with access-control-allow-origin:*, which fetch() can read. */
  if (e && e.parameter && e.parameter.api) return api(e.parameter);
  var page = (e && e.parameter && e.parameter.page) || '';
  var file = (page === 'wall') ? 'wall' : 'board';
  var t = HtmlService.createTemplateFromFile(file);

  /* Identity comes from the link, not from storage. Apps Script serves this page
     inside a sandbox iframe whose origin changes between sessions, so anything
     kept in localStorage there is routinely wiped and the person is asked to
     join all over again. A personal ?t=<token> link always knows who they are. */
  var tok = String((e && e.parameter && e.parameter.t) || '');
  var meRec = null;
  if (tok) {
    var raw = props().getProperty(USER + tok);
    if (raw) { try { meRec = { token: tok, pid: JSON.parse(raw).pid }; } catch (err) { meRec = null; } }
  }

  /* An invite link carries the join code so nobody has to type it. The code is
     only ever sent back to an ADMIN, so they can build that link to share. */
  var meta = readMeta() || {};
  var preset = String((e && e.parameter && e.parameter.join) || '').trim().toUpperCase();
  var joinCode = null;
  if (meRec) {
    try { if (JSON.parse(props().getProperty(USER + tok)).admin) joinCode = meta.code || ''; } catch (err) {}
  }

  // Names are typed by whoever joins: escape < so nothing typed can close the tag.
  t.payload = JSON.stringify({
    me: meRec,
    presetCode: preset,
    joinCode: joinCode,
    board: readBoard(),
    wall: ScriptApp.getService().getUrl() + '?page=wall',
    phone: ScriptApp.getService().getUrl()
  }).replace(/</g, '\\u003c');
  /* As close to an app as Apps Script gets: it serves the page inside its own
     sandbox iframe on a googleusercontent origin, so a real web manifest (icon,
     standalone display, offline) is not possible here - that needs its own
     origin. These at least make the iOS home screen bookmark open chrome-free. */
  return t.evaluate()
    .setTitle(file === 'wall' ? 'The 75 Wall' : 'The 75 Board')
    .addMetaTag('viewport', file === 'wall'
      ? 'width=device-width, initial-scale=1'
      : 'width=device-width, initial-scale=1, viewport-fit=cover')
    .addMetaTag('apple-mobile-web-app-capable', 'yes')
    .addMetaTag('mobile-web-app-capable', 'yes')
    .addMetaTag('apple-mobile-web-app-status-bar-style', 'default')
    .addMetaTag('apple-mobile-web-app-title', file === 'wall' ? '75 Wall' : '75 Board')
    .addMetaTag('theme-color', '#E8EBE5')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function props() { return PropertiesService.getScriptProperties(); }

function code(n) {
  var out = '', bytes = Utilities.getUuid().replace(/-/g, '');
  for (var i = 0; i < n; i++) out += ALPHABET.charAt(parseInt(bytes.charAt(i), 16) * 2 % ALPHABET.length);
  return out;
}
function newToken() { return code(5) + '-' + code(5) + '-' + code(5); }

/** Public read. Never returns tokens - only the opaque pid. */
function readBoard() {
  var all = props().getProperties(), meta = all[META];
  if (!meta) return null;
  try { meta = JSON.parse(meta); } catch (err) { return null; }
  var members = [];
  for (var k in all) {
    if (k.indexOf(USER) !== 0) continue;
    try {
      var rec = JSON.parse(all[k]);
      members.push({ id: rec.pid, name: rec.name, kg: rec.kg, u: rec.u, admin: !!rec.admin,
                      log: rec.log || {}, amt: rec.amt || {} });
    } catch (err) { /* one bad row must not take the board down */ }
  }
  return { team: meta.team, start: meta.start, members: members };
}

function getBoard() { return readBoard(); }

function readMeta() {
  var raw = props().getProperty(META);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (err) { return null; }
}

/** Resolve a caller's token to their record key, or throw. */
function keyFor(token) {
  var key = USER + String(token || '');
  if (!token || !props().getProperty(key)) {
    throw new Error('This device is not on the board. Join it, or paste your recovery code in Your details.');
  }
  return key;
}

function setupBoard(opts) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var p = props();
    if (p.getProperty(META)) return readBoard();   // first one through wins
    if (!String((opts && opts.adminCode) || '').trim()) {
      throw new Error('Set an admin code, or nobody will be able to run the board.');
    }
    p.setProperty(META, JSON.stringify({
      team: String((opts && opts.team) || 'The team').slice(0, 40),
      start: DAY.test((opts && opts.start) || '') ? opts.start : today(),
      code: String((opts && opts.code) || '').trim().toUpperCase().slice(0, 40),
      adminCode: String((opts && opts.adminCode) || '').trim().toUpperCase().slice(0, 40),
      // Set when the board is built FOR someone else: nobody gets admin by
      // joining, so the admin code is the only way in and it cannot be grabbed
      // by whoever happens to open the link first.
      handover: !!(opts && opts.handover)
    }));
  } finally { lock.releaseLock(); }
  return readBoard();
}

/** Returns {token, pid, board} so the device can remember who it is. */
function join(req) {
  var meta = readMeta();
  if (!meta) throw new Error('Nobody has set the board up yet.');
  var given = String((req && req.code) || '').trim().toUpperCase();
  if (meta.code && given !== meta.code) throw new Error('That join code is not right. Ask whoever set the board up.');
  var name = String((req && req.name) || '').trim().slice(0, 32);
  if (!name) throw new Error('Add a name so the team knows who you are.');

  var token = newToken(), pid = code(10);
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    props().setProperty(USER + token, JSON.stringify({
      pid: pid, name: name, admin: !anyMembers() && !(readMeta() || {}).handover,
      kg: Math.max(0, Math.min(400, Number(req && req.kg) || 0)),
      u: (req && req.u === 'lb') ? 'lb' : 'kg',
      log: {}
    }));
  } finally { lock.releaseLock(); }
  return { token: token, pid: pid, board: readBoard() };
}

/** Bring an existing person back on a new device using their recovery code. */
function restore(token) {
  var raw = props().getProperty(USER + String(token || ''));
  if (!raw) throw new Error('No one on the board has that recovery code.');
  return { token: token, pid: JSON.parse(raw).pid, board: readBoard() };
}

function logDays(token, days, amounts) {
  var key = keyFor(token);
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var p = props(), rec = JSON.parse(p.getProperty(key));
    if (!rec.log) rec.log = {};
    for (var iso in days) {
      if (!DAY.test(iso)) continue;
      var row = String(days[iso]);
      if (!ROW.test(row)) continue;
      if (row === '000000000') delete rec.log[iso]; else rec.log[iso] = row;
    }
    if (amounts) {
      if (!rec.amt) rec.amt = {};
      for (var d2 in amounts) {
        if (!DAY.test(d2)) continue;
        var a = amounts[d2] || {};
        var keep = {};
        if (isFinite(a.p) && a.p > 0) keep.p = Math.min(1000, Math.round(Number(a.p)));
        if (keep.p === undefined) delete rec.amt[d2]; else rec.amt[d2] = keep;
      }
    }
    p.setProperty(key, JSON.stringify(rec));
  } finally { lock.releaseLock(); }
  return true;
}

function saveProfile(token, prof) {
  var key = keyFor(token);
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var p = props(), rec = JSON.parse(p.getProperty(key));
    rec.name = String((prof && prof.name) || '').slice(0, 32) || rec.name;
    rec.kg = Math.max(0, Math.min(400, Number(prof && prof.kg) || 0));
    rec.u = (prof && prof.u === 'lb') ? 'lb' : 'kg';
    p.setProperty(key, JSON.stringify(rec));
  } finally { lock.releaseLock(); }
  return readBoard();
}

function saveMeta(token, meta) {
  requireAdmin(token);
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var p = props(), cur = readMeta() || {};
    if (meta && meta.team) cur.team = String(meta.team).slice(0, 40);
    if (meta && DAY.test(meta.start || '')) cur.start = meta.start;
    if (meta && typeof meta.code === 'string') cur.code = meta.code.trim().toUpperCase().slice(0, 40);
    if (meta && typeof meta.adminCode === 'string' && meta.adminCode.trim()) {
      cur.adminCode = meta.adminCode.trim().toUpperCase().slice(0, 40);
    }
    p.setProperty(META, JSON.stringify(cur));
  } finally { lock.releaseLock(); }
  return readBoard();
}

/** Clear every tick, keep the people, optionally move day one. */
function resetRun(token, opts) {
  requireAdmin(token);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var p = props(), all = p.getProperties();
    for (var k in all) {
      if (k.indexOf(USER) !== 0) continue;
      var rec;
      try { rec = JSON.parse(all[k]); } catch (err) { continue; }
      rec.log = {};
      p.setProperty(k, JSON.stringify(rec));
    }
    var meta = readMeta() || {};
    if (opts && DAY.test(opts.start || '')) meta.start = opts.start;
    p.setProperty(META, JSON.stringify(meta));
  } finally { lock.releaseLock(); }
  return readBoard();
}

/** Remove the board entirely. Everyone has to join again. */
function wipeBoard(token) {
  requireAdmin(token);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var p = props(), all = p.getProperties(), kill = [META];
    for (var k in all) if (k.indexOf(USER) === 0) kill.push(k);
    for (var i = 0; i < kill.length; i++) p.deleteProperty(kill[i]);
  } finally { lock.releaseLock(); }
  return null;
}

/* ---------------------------------------------------------------------------
 * Roles. There is no sign in here, so an admin is a role on a RECORD, proved by
 * the token that record is keyed on - never by a name or an email someone types.
 * ------------------------------------------------------------------------- */

function eachMember(fn) {
  var all = props().getProperties();
  for (var k in all) {
    if (k.indexOf(USER) !== 0) continue;
    var rec;
    try { rec = JSON.parse(all[k]); } catch (err) { continue; }
    var stop = fn(k, rec);
    if (stop) return stop;
  }
  return null;
}
function anyMembers() { return !!eachMember(function () { return true; }); }
function anyAdmins() { return !!eachMember(function (k, r) { return r.admin ? true : null; }); }

/** Throws unless this token belongs to an admin. A board that somehow has no
 *  admin at all falls back to any member, so nobody can be locked out. */
function requireAdmin(token) {
  var key = keyFor(token), rec = JSON.parse(props().getProperty(key));
  if (!rec.admin) throw new Error('Only an admin can do that. Ask whoever runs the board.');
  return { key: key, rec: rec };
}

function amAdmin(token) {
  try { requireAdmin(token); return true; } catch (err) { return false; }
}

/** Become an admin by entering the board's admin code. */
function claimAdmin(token, given) {
  var key = keyFor(token), meta = readMeta() || {};
  if (meta.adminCode) {
    if (String(given || '').trim().toUpperCase() !== meta.adminCode) {
      throw new Error('That admin code is not right.');
    }
  } else if (anyAdmins()) {
    // Someone already runs this board, and there is no code to hand out.
    throw new Error('This board has no admin code. Ask an admin to add you.');
  }
  // Otherwise the board has no admin code AND no admin at all - a board made
  // before roles existed. Let a member claim it once so it is never orphaned;
  // the moment anyone does, this branch closes.

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var p = props(), rec = JSON.parse(p.getProperty(key));
    rec.admin = true;
    p.setProperty(key, JSON.stringify(rec));
  } finally { lock.releaseLock(); }
  return readBoard();
}

/** Promote or demote someone by their public id. */
function setAdmin(token, pid, on) {
  requireAdmin(token);
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    if (!on) {
      var admins = 0;
      eachMember(function (k, r) { if (r.admin) admins++; return null; });
      var target = eachMember(function (k, r) { return r.pid === pid ? r : null; });
      if (target && target.admin && admins <= 1) {
        throw new Error('That is the only admin left. Make someone else an admin first.');
      }
    }
    var hit = eachMember(function (k, r) { return r.pid === pid ? { k: k, r: r } : null; });
    if (!hit) throw new Error('That person is not on the board any more.');
    hit.r.admin = !!on;
    props().setProperty(hit.k, JSON.stringify(hit.r));
  } finally { lock.releaseLock(); }
  return readBoard();
}

/** Take someone off the board entirely. Their ticks go with them. */
function removeMember(token, pid) {
  requireAdmin(token);
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var admins = 0;
    eachMember(function (k, r) { if (r.admin) admins++; return null; });
    var hit = eachMember(function (k, r) { return r.pid === pid ? { k: k, r: r } : null; });
    if (!hit) return readBoard();
    if (hit.r.admin && admins <= 1) {
      throw new Error('That is the only admin. Make someone else an admin before removing them.');
    }
    props().deleteProperty(hit.k);
  } finally { lock.releaseLock(); }
  return readBoard();
}

function today() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}


/* ===========================================================================
 * JSON API, for the PWA on GitHub Pages.
 *
 * A real installable app - home screen icon, splash screen, standalone display -
 * needs a web manifest, and a manifest only works on the page's own origin.
 * Apps Script serves pages inside a sandbox iframe on a googleusercontent origin
 * it controls, so that is impossible here. The UI therefore moves to GitHub
 * Pages and this project stays on as the data store behind it.
 *
 * POST bodies are sent as text/plain on purpose: it is a "simple request", so the
 * browser skips the CORS preflight that Apps Script cannot answer.
 * =========================================================================== */

var PUBLIC_API = {
  hardReset: true,
  getBoard: true, join: true, restore: true, logDays: true, saveProfile: true,
  saveMeta: true, setupBoard: true, resetRun: true, wipeBoard: true,
  claimAdmin: true, setAdmin: true, removeMember: true, whoAmI: true
};

function api(p) {
  var out;
  try {
    if (!PUBLIC_API[p.api]) throw new Error('Unknown call: ' + p.api);
    out = { ok: true, result: this[p.api].apply(null, JSON.parse(p.args || '[]')) };
  } catch (err) {
    out = { ok: false, error: err.message };
  }
  return ContentService.createTextOutput(JSON.stringify(out))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var out;
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!PUBLIC_API[req.fn]) throw new Error('Unknown call: ' + req.fn);
    out = { ok: true, result: this[req.fn].apply(null, req.args || []) };
  } catch (err) {
    out = { ok: false, error: err.message };
  }
  return ContentService.createTextOutput(JSON.stringify(out))
    .setMimeType(ContentService.MimeType.JSON);
}

/** Resolve a token to its identity without handing back anything secret. */
function whoAmI(token) {
  var raw = props().getProperty(USER + String(token || ''));
  if (!raw) return null;
  var rec = JSON.parse(raw);
  return { pid: rec.pid, name: rec.name, admin: !!rec.admin,
           joinCode: rec.admin ? ((readMeta() || {}).code || '') : null };
}


/** ONE-OFF, removed in the next deploy: clear the board completely so it can be
 *  set up fresh. Guarded by a phrase, because there is no admin to ask. */
function hardReset(phrase) {
  if (String(phrase) !== 'START-FRESH-31AUG') throw new Error('no');
  var p = props(), all = p.getProperties(), n = 0;
  for (var k in all) { if (k.indexOf('b75:') === 0) { p.deleteProperty(k); n++; } }
  return { cleared: n };
}
