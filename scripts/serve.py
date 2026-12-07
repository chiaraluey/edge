"""Static server for local use, with a /deribit/ proxy (Deribit's CORS policy blocks most origins)."""
import http.server, sys, urllib.request

UPSTREAM = "https://www.deribit.com/api/v2/public/"


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if not self.path.startswith("/deribit/"):
            return super().do_GET()
        req = urllib.request.Request(UPSTREAM + self.path[len("/deribit/"):], headers={"User-Agent": "edge"})
        with urllib.request.urlopen(req, timeout=20) as r:
            body = r.read()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
http.server.ThreadingHTTPServer(("", port), Handler).serve_forever()
