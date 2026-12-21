"""Run only this isolated demo: python3 serve.py [port]."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys

class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

root = Path(__file__).resolve().parent
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8767
server = ThreadingHTTPServer(('127.0.0.1', port), partial(Handler, directory=str(root)))
print(f'MiniBum DOM write lab: http://127.0.0.1:{port}', flush=True)
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
finally:
    server.server_close()
