#!/usr/bin/env python3
"""Builds board.html and wall.html from their sources for the public deployment.

The sources stand alone in a browser (serve them with rig.py); the only thing
this does is hand the payload slot to Apps Script so Code.js can inject the
board server side, and check the links that must escape the sandbox iframe.
"""
import io, os, sys
DIR = os.path.dirname(os.path.abspath(__file__))
for name in ("board", "wall"):
    src = io.open(os.path.join(DIR, name + ".src.html"), encoding="utf-8").read()
    if "__PAYLOAD__" not in src:
        sys.exit(name + ".src.html has no __PAYLOAD__ slot")
    out = src.replace("__PAYLOAD__", "<?!= payload ?>")
    if 'target="_top"' not in out:
        sys.exit(name + ".src.html: a link lost its target=_top")
    io.open(os.path.join(DIR, name + ".html"), "w", encoding="utf-8").write(out)
    print("%s.html written: %d bytes" % (name, len(out)))
