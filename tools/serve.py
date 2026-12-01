#!/usr/bin/env python3
"""音匣 XPlayer 本地静态服务（PWA 调试 / XShell 接入自检）。

- .webmanifest 映射为 application/manifest+json（旧版 Python 的 mimetypes 可能不认识）
- sw.js / manifest 显式 no-cache，避免更新被浏览器或代理卡住
- Service-Worker-Allowed 保证 SW 作用域覆盖整个站点
"""
from __future__ import annotations

import argparse
import functools
import http.server
import os
import sys

WEB_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web"))


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".webmanifest": "application/manifest+json",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
    }

    def end_headers(self) -> None:
        path = self.path.split("?", 1)[0]
        if path.endswith("/sw.js") or path.endswith("manifest.webmanifest"):
            self.send_header("Cache-Control", "no-cache, max-age=0, must-revalidate")
        else:
            self.send_header("Cache-Control", "no-cache")
        if path.endswith("/sw.js"):
            self.send_header("Service-Worker-Allowed", "/")
        super().end_headers()

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("  %s\n" % (fmt % args))


def main() -> None:
    parser = argparse.ArgumentParser(description="音匣 XPlayer 本地静态服务")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--bind", default="127.0.0.1")
    args = parser.parse_args()

    if not os.path.isdir(WEB_DIR):
        sys.exit("找不到 web/ 目录：%s" % WEB_DIR)

    handler = functools.partial(Handler, directory=WEB_DIR)
    base = "http://%s:%d" % (args.bind, args.port)
    print("音匣 XPlayer · 本地静态服务")
    print("  播放器:      %s/" % base)
    print("  接入自检:    %s/host-check.html" % base)
    print("  XShell 安装: 在壳面板里填 %s/（manifest 自动发现）" % base)
    print("  Ctrl+C 退出")
    with http.server.ThreadingHTTPServer((args.bind, args.port), handler) as httpd:
        httpd.serve_forever()


if __name__ == "__main__":
    main()
