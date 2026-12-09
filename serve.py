#!/usr/bin/env python3
"""Serve the Project Synapse Planner with revalidation headers.

python -m http.server sends no Cache-Control, so browsers cache heuristically
and can show a stale board for a long time after deploys. This server adds
"Cache-Control: no-cache": the browser revalidates every request and gets a
cheap 304 (SimpleHTTPRequestHandler honors If-Modified-Since) when nothing
changed.

Usage: python3 serve.py [port]   (default 8080)
"""
import http.server
import sys


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    http.server.ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
