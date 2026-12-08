"""Tiny static server for the Dirt Village app bundle.

Serves the project folder on 127.0.0.1 so the double-clickable app owns a
stable origin (a PWA installed from it keeps working) and needs nothing else
running. The browser would refuse the web manifest if it came back as
application/octet-stream, so the MIME map is spelled out.
"""

import http.server
import os
import socketserver
import sys


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".css": "text/css",
        ".json": "application/json",
        ".webmanifest": "application/manifest+json",
        ".png": "image/png",
        ".svg": "image/svg+xml",
        ".html": "text/html",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, *args):
        pass


ROOT = os.path.abspath(sys.argv[1])
PORT = int(sys.argv[2])

socketserver.TCPServer.allow_reuse_address = True
with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as httpd:
    httpd.serve_forever()
