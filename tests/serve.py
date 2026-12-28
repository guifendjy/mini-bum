"""Serve source and browser regressions without stale module caches."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os

os.chdir(Path(__file__).resolve().parent.parent)

class Handler(SimpleHTTPRequestHandler):
    def log_request(self, *args):
        if "MINIBUM_TEST_PORT" not in os.environ:
            super().log_request(*args)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

server = ThreadingHTTPServer(('127.0.0.1', int(os.environ.get("MINIBUM_TEST_PORT", "8766"))), Handler)
print(f'Serving at http://127.0.0.1:{server.server_port}', flush=True)
server.serve_forever()
