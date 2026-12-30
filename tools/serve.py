# Dev server for Trek Nepal: plain static files, but never cached, so a reload always picks up edits.
import http.server, sys

class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

# python3 tools/serve.py 5173          -> this computer only
# python3 tools/serve.py 5173 --phone  -> also phones on the same Wi-Fi (prints the address to open)
import socket
args = [a for a in sys.argv[1:] if not a.startswith('--')]
port = int(args[0]) if args else 5173
phone = '--phone' in sys.argv
if phone:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(('10.255.255.255', 1)); ip = s.getsockname()[0]; s.close()
    except OSError:
        ip = 'this-computer-ip'
    print(f'On your phone (same Wi-Fi), open:  http://{ip}:{port}/trek-nepal.html', flush=True)
http.server.ThreadingHTTPServer(('0.0.0.0' if phone else '127.0.0.1', port), NoCache).serve_forever()
