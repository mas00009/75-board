// Serves the real pages against the REAL Code.js, with Apps Script's services
// stubbed in memory. Lets the join code, tokens and recovery be exercised in a
// browser before anything is deployed.
const http = require('http'), fs = require('fs'), vm = require('vm');
const DIR = __dirname, PORT = 8796;
const store = {};
const ctx = {
  console,
  PropertiesService: { getScriptProperties: () => ({
    getProperties: () => Object.assign({}, store),
    getProperty: k => (k in store ? store[k] : null),
    setProperty: (k, v) => { store[k] = String(v) },
    deleteProperty: k => { delete store[k] } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  Utilities: { getUuid: () => [...Array(32)].map(() => Math.floor(Math.random() * 16).toString(16)).join(''),
    formatDate: d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') },
  Session: { getScriptTimeZone: () => 'Australia/Sydney' },
  ScriptApp: { getService: () => ({ getUrl: () => 'http://127.0.0.1:' + PORT }) },
  HtmlService: {}
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(DIR + '/Code.js', 'utf8'), ctx);

const SHIM = `<script>
window.google={script:{run:(function(){var ok,er;function call(fn,args){
 fetch('/call',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fn:fn,args:args})})
  .then(function(r){return r.json()}).then(function(d){
    if(d.error){ console.log('SERVER REFUSED',fn,'->',d.error); er&&er(new Error(d.error)); }
    else { console.log('SERVER OK',fn); ok&&ok(d.result); } });}
 var a={withSuccessHandler:function(f){ok=f;return a},withFailureHandler:function(f){er=f;return a}};
 ['getBoard','join','restore','logDays','saveProfile','saveMeta','setupBoard','resetRun','wipeBoard']
   .forEach(function(n){a[n]=function(){call(n,[].slice.call(arguments))}});
 return a})()}};
</script>`;

http.createServer((req, res) => {
  if (req.url === '/call' && req.method === 'POST') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      let out;
      try { const { fn, args } = JSON.parse(body); out = { result: ctx[fn].apply(null, args) }; }
      catch (e) { out = { error: e.message }; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
    });
    return;
  }
  const page = req.url.startsWith('/wall') ? 'wall' : 'board';
  const frag = fs.readFileSync(DIR + '/' + page + '.src.html', 'utf8').replace('__PAYLOAD__', JSON.stringify({
    board: ctx.readBoard(), wall: 'http://127.0.0.1:' + PORT + '/wall', phone: 'http://127.0.0.1:' + PORT + '/' }));
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end('<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">' + SHIM + '</head><body>' + frag + '</body></html>');
}).listen(PORT, '127.0.0.1', () => console.log('rig on ' + PORT));
