#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
hkey HTTP 服务（替代已停服的 hkey.qcciii.com）
- GET  /hkey?mode=request&path=..&time=..&imei=..&heybox_id=..&os_version=..  → 签名
- POST /hkey  {mode:"report", path, text, time, imei, heybox_id, os_version} → 签名+上报加密
- 其他路径：按静态文件从 /home/opc/sub 提供（保持原 sub-http 行为：/lwn.txt 等）
监听 0.0.0.0:8081，经 CF 隧道 https://sub.lwn666.dpdns.org 暴露。
"""
import json
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hkey_server as signer  # noqa: E402

STATIC_DIR = os.environ.get("HKEY_STATIC_DIR", "/home/opc/sub")
HOST = os.environ.get("HKEY_HOST", "0.0.0.0")
PORT = int(os.environ.get("HKEY_PORT", "8081"))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=STATIC_DIR, **kwargs)

    def _json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _hkey_get(self, query):
        params = {k: v[0] for k, v in parse_qs(query).items() if v}
        mode = params.get("mode") or "request"
        if mode != "request":
            return self._json(400, {"status": "error", "msg": "mode must be request for GET"})
        try:
            result = signer.handle_request(params)
        except Exception as exc:  # noqa: BLE001
            return self._json(400, {"status": "error", "msg": str(exc)})
        return self._json(200, {"status": "ok", "result": result})

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/hkey" or parsed.path == "/hkey/":
            return self._hkey_get(parsed.query)
        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path != "/hkey" and parsed.path != "/hkey/":
            return self._json(404, {"status": "error", "msg": "not found"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 1_000_000:
                return self._json(400, {"status": "error", "msg": "bad body size"})
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            if body.get("mode") != "report":
                return self._json(400, {"status": "error", "msg": "mode must be report"})
            result = signer.handle_report(body)
        except Exception as exc:  # noqa: BLE001
            return self._json(400, {"status": "error", "msg": str(exc)})
        return self._json(200, {"status": "ok", "result": result})

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def main():
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    sys.stderr.write("hkey service listening on %s:%d static=%s\n" % (HOST, PORT, STATIC_DIR))
    server.serve_forever()


if __name__ == "__main__":
    main()
