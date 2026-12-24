#!/usr/bin/env python3
"""
Tiny zero-dependency local server for Slate & Brass.
Serves static files and rewrites SPA routes (such as /table/1, /history, /qr)
to index.html so clean URLs survive page refreshes.

Usage:
    python3 server.py
    # Then open http://localhost:8000
"""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
import sys

ROOT = Path(__file__).resolve().parent


class SPAHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def serve_index_with_base(self):
        index_file = ROOT / "index.html"
        html = index_file.read_text(encoding="utf-8")
        # Inject <base href="/"> on the server so nested SPA URLs like /table/1
        # resolve /styles.css and /js/*.js immediately with zero 404 preload requests.
        if "<base " not in html:
            html = html.replace("<head>", '<head>\n  <base href="/">', 1)
        data = html.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        self.log_message('"%s" %s -', self.requestline, "200")

    def do_GET(self):
        parsed = urlparse(self.path)
        rel = parsed.path.lstrip("/")
        candidate = (ROOT / rel).resolve()

        # Prevent directory traversal outside ROOT
        if not str(candidate).startswith(str(ROOT)):
            self.send_error(403, "Forbidden")
            return

        # Serve index.html with <base href="/"> for root and SPA routes
        if not rel or rel == "index.html":
            self.serve_index_with_base()
            return

        # Serve real static files directly
        if candidate.is_file():
            return super().do_GET()

        # Rewrite SPA routes like /table/1, /history, /qr to index.html
        if "." not in Path(rel).name:
            self.serve_index_with_base()
            return

        return super().do_GET()

    def log_message(self, format, *args):
        sys.stdout.write(f"[Slate & Brass] {format % args}\n")


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    server = ThreadingHTTPServer(("0.0.0.0", port), SPAHandler)
    print(f"Serving Slate & Brass at http://localhost:{port}")
    print(f"Example customer QR URL: http://localhost:{port}/table/1")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")


if __name__ == "__main__":
    main()
