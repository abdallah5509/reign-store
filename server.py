import http.server
import socketserver
import json
import os
import urllib.parse
import mimetypes
import cgi
import time

PORT = 8080
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, 'data')
UPLOAD_DIR = os.path.join(BASE_DIR, 'assets', 'img', 'products')

os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(UPLOAD_DIR, exist_ok=True)

class ReignHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def _send_json(self, data, status=200):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        self.end_headers()
        self.wfile.write(json.dumps(data, ensure_ascii=False).encode('utf-8'))

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == '/api/products':
            p_file = os.path.join(DATA_DIR, 'products.json')
            if os.path.exists(p_file):
                with open(p_file, 'r', encoding='utf-8') as f:
                    return self._send_json(json.load(f))
            return self._send_json([])

        if path == '/api/settings':
            s_file = os.path.join(DATA_DIR, 'settings.json')
            if os.path.exists(s_file):
                with open(s_file, 'r', encoding='utf-8') as f:
                    return self._send_json(json.load(f))
            return self._send_json({})

        if path == '/api/orders':
            o_file = os.path.join(DATA_DIR, 'orders.json')
            if os.path.exists(o_file):
                with open(o_file, 'r', encoding='utf-8') as f:
                    return self._send_json(json.load(f))
            return self._send_json([])

        # Otherwise serve static files
        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        length = int(self.headers.get('Content-Length', 0))

        if path == '/api/orders':
            raw = self.rfile.read(length).decode('utf-8')
            order = json.loads(raw)
            order['id'] = f"REIGN-{int(time.time())}"
            order['created_at'] = time.strftime('%Y-%m-%d %H:%M:%S')
            order['status'] = 'جديد (قيد المراجعة)'

            o_file = os.path.join(DATA_DIR, 'orders.json')
            orders = []
            if os.path.exists(o_file):
                with open(o_file, 'r', encoding='utf-8') as f:
                    orders = json.load(f)
            orders.insert(0, order)
            with open(o_file, 'w', encoding='utf-8') as f:
                json.dump(orders, f, indent=2, ensure_ascii=False)

            return self._send_json({"ok": True, "orderId": order['id']})

        if path == '/api/settings':
            raw = self.rfile.read(length).decode('utf-8')
            settings = json.loads(raw)
            s_file = os.path.join(DATA_DIR, 'settings.json')
            with open(s_file, 'w', encoding='utf-8') as f:
                json.dump(settings, f, indent=2, ensure_ascii=False)
            return self._send_json({"ok": True, "settings": settings})

        if path == '/api/products':
            raw = self.rfile.read(length).decode('utf-8')
            new_prod = json.loads(raw)
            p_file = os.path.join(DATA_DIR, 'products.json')
            prods = []
            if os.path.exists(p_file):
                with open(p_file, 'r', encoding='utf-8') as f:
                    prods = json.load(f)
            if not new_prod.get('id'):
                new_prod['id'] = f"prod-{int(time.time())}"
            prods.append(new_prod)
            with open(p_file, 'w', encoding='utf-8') as f:
                json.dump(prods, f, indent=2, ensure_ascii=False)
            return self._send_json({"ok": True, "product": new_prod})

        if path == '/api/upload':
            # Handle multipart/form-data image upload
            content_type = self.headers.get('Content-Type')
            if not content_type or not content_type.startswith('multipart/form-data'):
                return self._send_json({"error": "Invalid Content-Type"}, 400)
            
            form = cgi.FieldStorage(
                fp=self.rfile,
                headers=self.headers,
                environ={'REQUEST_METHOD': 'POST', 'CONTENT_TYPE': content_type}
            )
            file_item = form['image'] if 'image' in form else None
            if file_item and file_item.file:
                fname = f"upload_{int(time.time())}_{os.path.basename(file_item.filename)}"
                fpath = os.path.join(UPLOAD_DIR, fname)
                with open(fpath, 'wb') as fp:
                    fp.write(file_item.file.read())
                rel_url = f"assets/img/products/{fname}"
                return self._send_json({"ok": True, "url": rel_url})
            return self._send_json({"error": "No file uploaded"}, 400)

        self._send_json({"error": "Not Found"}, 404)

    def do_PUT(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        length = int(self.headers.get('Content-Length', 0))

        if path.startswith('/api/products/'):
            pid = path.split('/')[-1]
            raw = self.rfile.read(length).decode('utf-8')
            updated = json.loads(raw)
            p_file = os.path.join(DATA_DIR, 'products.json')
            if os.path.exists(p_file):
                with open(p_file, 'r', encoding='utf-8') as f:
                    prods = json.load(f)
                for i, p in enumerate(prods):
                    if p.get('id') == pid:
                        prods[i] = updated
                        break
                with open(p_file, 'w', encoding='utf-8') as f:
                    json.dump(prods, f, indent=2, ensure_ascii=False)
                return self._send_json({"ok": True, "product": updated})
            return self._send_json({"error": "Product not found"}, 404)

        self._send_json({"error": "Not Found"}, 404)

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path.startswith('/api/products/'):
            pid = path.split('/')[-1]
            p_file = os.path.join(DATA_DIR, 'products.json')
            if os.path.exists(p_file):
                with open(p_file, 'r', encoding='utf-8') as f:
                    prods = json.load(f)
                prods = [p for p in prods if p.get('id') != pid]
                with open(p_file, 'w', encoding='utf-8') as f:
                    json.dump(prods, f, indent=2, ensure_ascii=False)
                return self._send_json({"ok": True})
            return self._send_json({"error": "Product not found"}, 404)

        self._send_json({"error": "Not Found"}, 404)

def run():
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("", PORT), ReignHandler) as httpd:
        print(f"==================================================")
        print(f"👑 REIGN STORE SERVER RUNNING ON PORT {PORT}")
        print(f"👉 Storefront:  http://localhost:{PORT}")
        print(f"👉 Admin Panel: http://localhost:{PORT}/admin.html")
        print(f"==================================================")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down server...")

if __name__ == '__main__':
    run()
