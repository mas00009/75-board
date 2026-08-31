#!/usr/bin/env python3
"""Turns board.src.html / wall.src.html into the static PWA in docs/ for GitHub Pages.

The pages keep their existing call sites: google.script.run is swapped for a shim
with the same withSuccessHandler/withFailureHandler chain that talks to the Apps
Script GET API instead. Apps Script stays the data store; the UI gets its own
origin, which is what makes a manifest, icon, splash and reliable localStorage
possible at all.
"""
import io, os, re, sys

DIR = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(DIR, "docs")
EXEC = "https://script.google.com/macros/s/AKfycbxk3Voa5XZ2sNZRRsSpACSuERq25j_hhUg0xQ_jbZvdcEpGvjth3WrmDHltK6c6d_JV/exec"
FNS = ["getBoard","join","restore","logDays","saveProfile","saveMeta","setupBoard",
       "resetRun","wipeBoard","claimAdmin","setAdmin","removeMember","whoAmI"]

SHIM = """
<script>
window.EXEC = %s;
window.API = (function(){
  var ok = null, er = null;
  var a = { withSuccessHandler: function(f){ ok = f; return a; },
            withFailureHandler: function(f){ er = f; return a; } };
  %s.forEach(function(n){
    a[n] = function(){
      var args = [].slice.call(arguments), s = ok, f = er;
      ok = er = null;
      fetch(window.EXEC + "?api=" + n + "&args=" + encodeURIComponent(JSON.stringify(args)))
        .then(function(r){ return r.json(); })
        .then(function(d){ if (d.ok) { if (s) s(d.result); } else if (f) f(new Error(d.error)); },
              function(e){ if (f) f(e); });
    };
  });
  return a;
})();
/* The page asks for google.script.run - that is its one seam to the server.
   Point it at the shim so every existing call site works untouched. */
window.google = { script: { run: window.API } };
</script>
""" % (repr(EXEC).replace("'", '"'), repr(FNS).replace("'", '"'))

SPLASH = """<div id="splash"><div class="s-in"><div class="s-mark">75</div>
<div class="s-name">The 75 Board</div><div class="s-dots"><i></i><i></i><i></i></div></div></div>"""

SPLASH_CSS = """
#splash{position:fixed;inset:0;z-index:200;background:var(--bg);display:flex;align-items:center;justify-content:center;
  transition:opacity .35s ease,visibility .35s}
#splash.gone{opacity:0;visibility:hidden;pointer-events:none}
.s-in{text-align:center}
.s-mark{font-family:"Archivo",sans-serif;font-variation-settings:"wdth" 120,"wght" 800;font-size:88px;line-height:1;
  color:var(--acc);letter-spacing:-.02em}
.s-name{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.28em;text-transform:uppercase;
  color:var(--dim);margin-top:14px}
.s-dots{display:flex;gap:6px;justify-content:center;margin-top:26px}
.s-dots i{width:6px;height:6px;border-radius:50%;background:var(--acc);opacity:.3;animation:sd 1.2s ease-in-out infinite}
.s-dots i:nth-child(2){animation-delay:.15s}.s-dots i:nth-child(3){animation-delay:.3s}
@keyframes sd{0%,100%{opacity:.25}50%{opacity:1}}
@media (prefers-reduced-motion: reduce){.s-dots i{animation:none;opacity:.6}}
"""

HEAD = """<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>%s</title>
<link rel="manifest" href="manifest.webmanifest">
<meta name="theme-color" content="#E8EBE5" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0B1614" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="apple-mobile-web-app-title" content="%s">
<link rel="apple-touch-icon" href="icon-180.png">
<link rel="icon" href="icon-512.png" sizes="512x512" type="image/png">"""

BOOT = """
<script>
/* Own origin now, so localStorage is finally dependable - but a ?t= link still
   wins, because that is what makes the app portable between devices. */
(function(){
  var qs = new URLSearchParams(location.search);
  var tok = qs.get("t") || localStorage.getItem("b75.token") || "";
  var boot = { me: null, presetCode: (qs.get("join") || "").toUpperCase(),
               joinCode: null, board: null,
               phone: location.origin + location.pathname.replace(/wall\\.html$/, "index.html"),
               wall: "wall.html" };
  function paint(){
    document.getElementById("app-state").textContent = JSON.stringify(boot);
    var s = document.createElement("script");
    s.id = "app-boot"; s.textContent = document.getElementById("app-js-src").textContent;
    document.body.appendChild(s);
    var sp = document.getElementById("splash");
    if (sp) setTimeout(function(){ sp.classList.add("gone"); }, 120);
  }
  function get(fn, args){
    return fetch(window.EXEC + "?api=" + fn + "&args=" + encodeURIComponent(JSON.stringify(args)))
      .then(function(r){ return r.json(); });
  }
  var jobs = [get("getBoard", [])];
  if (tok) jobs.push(get("whoAmI", [tok]));
  Promise.all(jobs).then(function(res){
    if (res[0] && res[0].ok) boot.board = res[0].result;
    if (res[1] && res[1].ok && res[1].result){
      boot.me = { token: tok, pid: res[1].result.pid };
      boot.joinCode = res[1].result.joinCode;
    }
    paint();
  }, paint);
})();
</script>
"""

def build(src, outname, title, shortname, css_id, js_id, host_id):
    s = io.open(os.path.join(DIR, src), encoding="utf-8").read()
    css = re.search(r'<style id="%s">(.*?)</style>' % css_id, s, re.S).group(1)
    js = re.search(r'<script id="%s">(.*?)</script>' % js_id, s, re.S).group(1)
    fonts = re.search(r'<link rel="preconnect".*?display=swap">', s, re.S).group(0)
    body = '<div id="%s"></div>' % host_id
    if host_id == "root":
        body = SPLASH + body
        css += SPLASH_CSS
    doc = ("<!doctype html>\n<html lang=\"en\">\n<head>\n" + HEAD % (title, shortname) + "\n" + fonts
           + "\n<style>" + css + "</style>\n</head>\n<body>\n" + body
           + '\n<script type="application/json" id="app-state">null</script>\n'
           + '<script type="text/plain" id="app-js-src">' + js + "</script>\n"
           + SHIM + BOOT
           + '<script>if("serviceWorker" in navigator)'
             'window.addEventListener("load",function(){navigator.serviceWorker.register("sw.js").catch(function(){})});</script>\n'
           + "</body>\n</html>\n")
    io.open(os.path.join(OUT, outname), "w", encoding="utf-8").write(doc)
    print("%s: %d bytes" % (outname, len(doc)))

os.makedirs(OUT, exist_ok=True)
build("board.src.html", "index.html", "The 75 Board", "75 Board", "app-css", "app-js", "root")
build("wall.src.html", "wall.html", "The 75 Wall", "75 Wall", "wall-css", "wall-js", "wall")
