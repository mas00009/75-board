// Renders both pages' client JS against a DOM stub, checks every google.script.run
// call matches a real function in Code.js (name AND argument count), and writes
// previews so the pages can be looked at outside the Apps Script sandbox, which is
// cross origin and screenshots blank.
const fs = require('fs'), vm = require('vm'), os = require('os'), path = require('path');
const DIR = __dirname;
const grab = (f, id, tag) => new RegExp(`<${tag} id="${id}"[^>]*>([\\s\\S]*?)</${tag}>`).exec(fs.readFileSync(DIR + '/' + f, 'utf8'))[1];

const bsrc = fs.readFileSync(DIR + '/board.src.html', 'utf8');
const bjs = grab('board.src.html', 'app-js', 'script'), bcss = grab('board.src.html', 'app-css', 'style');
const wjs = grab('wall.src.html', 'wall-js', 'script'), wcss = grab('wall.src.html', 'wall-css', 'style');
const fonts = /<link rel="preconnect"[\s\S]*?display=swap">/.exec(bsrc)[0];

const server = { HtmlService: {}, PropertiesService: {}, Session: {}, LockService: {}, Utilities: {}, ScriptApp: {} };
vm.createContext(server);
vm.runInContext(fs.readFileSync(DIR + '/Code.js', 'utf8'), server);

const fail = [], ok = (c, m) => { if (!c) fail.push(m); };

function El(id) {
  this.id = id || ''; this.innerHTML = ''; this.textContent = '';
  this.scrollLeft = 0; this.scrollWidth = 0;
  this.classList = { toggle() {}, add() {}, remove() {}, contains() { return false } };
}
El.prototype.setAttribute = function () {}; El.prototype.getAttribute = function () { return null };
El.prototype.querySelector = function () { return null }; El.prototype.addEventListener = function () {};
Object.defineProperty(El.prototype, 'lastElementChild', { get() { return null } });
const mem = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v) }, removeItem: k => { delete m[k] } } };

// Records every server call the page makes, with its arguments, so they can be
// checked against Code.js rather than failing silently in a browser.
const CALLS = [];
function runPage(js, stateId, hostId, payload, seed) {
  const st = new El(stateId); st.textContent = JSON.stringify(payload);
  const host = new El(hostId);
  const chain = {};
  chain.withSuccessHandler = () => chain; chain.withFailureHandler = () => chain;
  new Proxy(chain, {});
  ['getBoard', 'join', 'restore', 'logDays', 'saveProfile', 'saveMeta', 'setupBoard', 'resetRun', 'wipeBoard']
    .forEach(n => { chain[n] = (...a) => { CALLS.push({ fn: n, argc: a.length }); return chain; } });
  const doc = { hidden: false, getElementById: id => (id === stateId ? st : id === hostId ? host : null), querySelector: () => null, addEventListener: () => {} };
  const win = { scrollY: 0, scrollTo() {}, addEventListener() {}, document: doc, innerHeight: 850,
    localStorage: mem(), sessionStorage: mem(), setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0,
    google: { script: { run: chain } } };
  Object.assign(win.localStorage, {}); if (seed) Object.keys(seed).forEach(k => win.localStorage.setItem(k, seed[k]));
  win.window = win; vm.createContext(win); vm.runInContext(js, win);
  return host.innerHTML;
}

const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const start = new Date(Date.now() - 23 * 86400000);
const day = n => iso(new Date(start.getTime() + (n - 1) * 86400000));
const log = {}; for (let d = 1; d <= 24; d++) log[day(d)] = d % 5 ? '131111111' : '131110101';
const board = { team: 'Enterprise Squad', start: iso(start), members: [
  { id: 'PID0000001', name: 'Massoud Mohammad', kg: 82, u: 'kg', log },
  { id: 'PID0000002', name: 'Priya Raghunathan', kg: 61, u: 'kg', log: { [day(24)]: '131111111' } },
  { id: 'PID0000003', name: 'Tom Whelan', kg: 94, u: 'kg', log: {} } ] };

// 1. no board yet -> setup, and it must ask for a join code
const setup = runPage(bjs, 'app-state', 'root', { board: null, wall: 'W', phone: 'P' });
ok(/Set up the board/.test(setup), 'setup heading missing');
ok(/name="code"/.test(setup), 'setup does not ask for a join code');

// 2. board exists, this device has no token -> join screen with code + recovery
const join = runPage(bjs, 'app-state', 'root', { board, wall: 'W', phone: 'P' });
ok(/Join the board/.test(join), 'join screen missing');
ok(/data-f="join"/.test(join) && /name="code"/.test(join), 'join screen does not ask for the code');
ok(/data-f="restore"/.test(join) && /name="token"/.test(join), 'no way to restore an existing person on a new device');
ok(!/freelancer/i.test(join), 'join screen still mentions Freelancer accounts');

// 3. device holds a token -> the real board
const full = runPage(bjs, 'app-state', 'root', { board, wall: 'W', phone: 'P' },
  { 'b75.token': 'AAAAA-BBBBB-CCCCC', 'b75.pid': 'PID0000001' });
ok((full.match(/class="hrow/g) || []).length === 9, 'expected 9 habit rows');
ok((full.match(/class="cell/g) || []).length === 75, 'the 75 day track is not 75 cells');
ok(/target="_top"/.test(full), 'no link out to the wall');

// 4. the wall, read only
const wall = runPage(wjs, 'wall-state', 'wall', { board, wall: 'W', phone: 'P' }, { 'b75.pid': 'PID0000001' });
ok((wall.match(/class="mrow"|class="runrow"/g) || []).length === board.members.length, 'wall standings incomplete');
ok((wall.match(/class="box/g) || []).length === board.members.length * 9, 'wall matrix is not people x 9');
ok(!/data-a="toggle"/.test(wall), 'the wall must be read only');
ok(/#wall\{[^}]*height:\s*100%/.test(wcss), 'wall lost height:100% - it will not fill the screen');
ok(!/repeat\(75,\s*1fr\)/.test(wcss), 'use minmax(0,1fr) for the 75 cell tracks or they overflow');

// 5. THE CHECK THAT MATTERS: every server call the page makes, read straight out
//    of the source, must exist in Code.js and take the arguments being passed.
//    A rename or a dropped token fails silently in the browser otherwise.
const API = ['getBoard', 'join', 'restore', 'logDays', 'saveProfile', 'saveMeta', 'setupBoard', 'resetRun', 'wipeBoard', 'claimAdmin', 'setAdmin', 'removeMember'];
function callsIn(src) {
  const found = [];
  const re = new RegExp('\\.(' + API.join('|') + ')\\s*\\(', 'g');
  let m;
  while ((m = re.exec(src))) {
    let i = re.lastIndex, depth = 1, args = '';
    while (i < src.length && depth > 0) {
      const c = src[i];
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (!depth) break; }
      args += c; i++;
    }
    let top = 0, d = 0;
    for (const c of args) { if ('([{'.includes(c)) d++; else if (')]}'.includes(c)) d--; else if (c === ',' && !d) top++; }
    found.push({ fn: m[1], argc: args.trim() ? top + 1 : 0 });
  }
  return found;
}
const calls = callsIn(bjs).concat(callsIn(wjs));
ok(calls.length >= 8, 'expected the page to call the server, found ' + calls.length + ' calls');
const seen = {};
calls.forEach(c => { seen[c.fn] = Math.max(seen[c.fn] === undefined ? -1 : seen[c.fn], c.argc); });
Object.keys(seen).forEach(fn => {
  const f = server[fn];
  if (typeof f !== 'function') { fail.push('Code.js has no ' + fn + '(), but the page calls it'); return; }
  if (f.length < seen[fn]) fail.push(fn + '() takes ' + f.length + ' args but the page passes ' + seen[fn]);
});
API.forEach(n => ok(typeof server[n] === 'function', 'Code.js is missing ' + n + '()'));
// admin-only actions must check the role, not just that the token is valid
['saveMeta', 'resetRun', 'wipeBoard', 'setAdmin', 'removeMember'].forEach(n =>
  ok(/requireAdmin\(/.test(server[n].toString()), n + '() does not check for admin'));
ok(/admin/.test(server.readBoard.toString()), 'readBoard() should say who is an admin');
// writes must be token-first: identity comes from the token, never from the caller
['logDays', 'saveProfile', 'saveMeta', 'resetRun', 'wipeBoard', 'setAdmin', 'removeMember', 'claimAdmin'].forEach(n => {
  ok(/^function[^(]*\(\s*token/.test(server[n].toString()), n + '() must take the token as its first argument');
  ok(seen[n] === undefined || seen[n] >= 1, 'the page calls ' + n + '() without passing a token');
});
ok(!/rec\.token|USER \+ token/.test(server.readBoard.toString()), 'readBoard() must not expose tokens');
ok(/pid/.test(server.readBoard.toString()), 'readBoard() should return the public id, not the record key');

const built = fs.existsSync(DIR + '/board.html') ? fs.readFileSync(DIR + '/board.html', 'utf8') : '';
ok(/<\?!= payload \?>/.test(built), 'board.html has no payload slot - run build.py');
ok(/"access":\s*"ANYONE_ANONYMOUS"/.test(fs.readFileSync(DIR + '/appsscript.json', 'utf8')), 'this deployment is not public');

const mk = (title, css, html) => '<!doctype html><html lang="en"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1"><title>' + title + '</title>'
  + fonts + '<style>' + css + '</style></head><body>' + html + '</body></html>';
fs.writeFileSync(path.join(os.tmpdir(), 'p75-board.html'), mk('Board', bcss, full));
fs.writeFileSync(path.join(os.tmpdir(), 'p75-wall.html'), mk('Wall', wcss, wall));

if (fail.length) { console.error('FAILED:\n  ' + fail.join('\n  ')); process.exit(1); }
console.log('public 75 board harness OK - ' + Object.keys(seen).length + ' server calls checked against Code.js');
