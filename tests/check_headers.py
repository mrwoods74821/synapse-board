#!/usr/bin/env python3
"""Regression check: the board server must force revalidation.

Run: python3 tests/check_headers.py
Fails if Cache-Control is absent (the stale-UI bug) or if conditional
requests do not produce 304 (which would make no-cache expensive).
"""
import http.server
import sys
import threading
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import serve  # noqa: E402

httpserver = http.server.ThreadingHTTPServer(("127.0.0.1", 0), serve.Handler)
threading.Thread(target=httpserver.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{httpserver.server_address[1]}/index.html"

def fail(msg):
    print("FAIL:", msg)
    sys.exit(1)

with urllib.request.urlopen(base) as r:
    cc = r.headers.get("Cache-Control")
    lm = r.headers.get("Last-Modified")
    if cc != "no-cache":
        fail(f"Cache-Control is {cc!r}, expected 'no-cache' (stale UI bug returns)")
    if not lm:
        fail("no Last-Modified header; revalidation would not work")

future = (datetime.now(timezone.utc) + timedelta(days=1)).strftime(
    "%a, %d %b %Y %H:%M:%S GMT")
req = urllib.request.Request(base, headers={"If-Modified-Since": future})
try:
    urllib.request.urlopen(req)
    fail("conditional GET returned 200; expected 304")
except urllib.error.HTTPError as e:
    if e.code != 304:
        fail(f"conditional GET returned {e.code}; expected 304")

httpserver.shutdown()
print("OK: Cache-Control: no-cache present and conditional GET answers 304")
