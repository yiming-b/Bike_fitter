"""Renders synthetic rides. Usage: python tests/synthetic/render.py OUT_DIR

Needs: pip install playwright opencv-python-headless, and Chrome.
Writes ride0..2.webm (12 s, 30 fps, 80 rpm) and truth0..2.json.
"""
import base64
import functools
import json
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import cv2
import numpy as np
from playwright.sync_api import sync_playwright

FPS, LOOP, REPEAT, STEP = 30, 45, 8, 16  # 80 rpm = 16 degrees a frame; repeats every 45


class Quiet(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}

    def log_message(self, *_):
        pass


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    root = Path(__file__).resolve().parents[2]
    srv = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(root)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        pg = b.new_page()
        pg.goto(f"http://127.0.0.1:{srv.server_port}/tests/synthetic/rider.html")
        pg.wait_for_function("window.rider", timeout=30000)
        marks, bike = pg.evaluate("[rider.marks, rider.bike]")
        for look in range(3):
            got = [pg.evaluate("([c, l]) => rider.jpeg(c, l)", [i * STEP % 360, look]) for i in range(LOOP)]
            imgs = [cv2.imdecode(np.frombuffer(base64.b64decode(g["img"].split(",")[1]), np.uint8), 1) for g in got]
            w = cv2.VideoWriter(str(out / f"ride{look}.webm"), cv2.VideoWriter_fourcc(*"VP80"), FPS, (1280, 720))
            for im in imgs * REPEAT:
                w.write(im)
            w.release()
            (out / f"truth{look}.json").write_text(json.dumps({"marks": marks, "bike": bike, "fps": FPS, "joints": [g["joints"] for g in got]}))
        b.close()
    srv.shutdown()


if __name__ == "__main__":
    main(Path(sys.argv[1]))
