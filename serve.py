#!/usr/bin/env python3
"""Локальный сервер для «Снежной долины».

Модули ES не работают из file://, поэтому нужен http. Запуск:

    python serve.py            # http://127.0.0.1:5173
    python serve.py 8080       # другой порт

Никаких зависимостей — только стандартная библиотека.
"""

import http.server
import os
import sys
import webbrowser

# Если запущено без консоли (pythonw), потоки вывода пустые — писать в них нельзя.
if sys.stdout is None:
    sys.stdout = open(os.devnull, "w")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w")

PORT = 5173
for _arg in sys.argv[1:]:
    if _arg.isdigit():
        PORT = int(_arg)


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".json": "application/json",
        ".css": "text/css",
        ".html": "text/html",
        ".bin": "application/octet-stream",
    }

    def end_headers(self):
        # Чтобы правки в файлах сразу подхватывались.
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("  %s\n" % (fmt % args))


def main():
    # Потоки: браузер тянет модули и .bin пачками, одиночный сервер их не разгребал.
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as httpd:
        play = "http://127.0.0.1:%d/index.html" % PORT
        tests = "http://127.0.0.1:%d/tests.html" % PORT
        print("Снежная долина")
        print("  игра:     %s" % play)
        print("  проверки: %s" % tests)
        print("  (Ctrl+C — остановить)")
        if "--no-browser" not in sys.argv:
            try:
                webbrowser.open(tests)
            except Exception:
                pass
        httpd.serve_forever()


if __name__ == "__main__":
    main()
