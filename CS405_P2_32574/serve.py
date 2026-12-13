# CS405 Project 2 · Space Racer — a tiny static web server for this folder.
#   python serve.py          (Windows: py serve.py)   then open http://localhost:8000
# Same as "python -m http.server 8000", but it always sends .js files as JavaScript: on some Windows machines
# the registry maps .js to text/plain, and the browser then refuses to load ES modules.
import http.server, os, socketserver, sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
os.chdir(os.path.dirname(os.path.abspath(__file__)))

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
                      '.png': 'image/png', '.jpg': 'image/jpeg', '.html': 'text/html'}

socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(('localhost', PORT), Handler) as httpd:
    print(f'Space Racer: open http://localhost:{PORT}   (Ctrl+C to stop)')
    httpd.serve_forever()
