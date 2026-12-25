"""Windows app: runs the local server and shows it in its own window.

The window is Microsoft Edge (part of Windows) in app mode, with a separate
profile. Closing the window stops the server.
"""
from __future__ import annotations

import argparse
import asyncio
import contextlib
import ctypes
import os
import socket
import subprocess
import sys
import urllib.request
import webbrowser
from pathlib import Path

from . import assets, server

PORT = 48217  # fixed, because saved settings belong to the address
TITLE = "Bike Fitter"


def bundled_assets() -> Path | None:
    d = Path(sys.executable).parent / "assets"
    return d if getattr(sys, "frozen", False) and not assets.missing(d) else None


def find_browser() -> str | None:
    roots = [os.environ.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    for tail in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
        for root in filter(None, roots):
            if (Path(root) / tail).is_file():
                return str(Path(root) / tail)
    return None


def window_command(browser: str, url: str, extra: list[str]) -> list[str]:
    return [browser, f"--app={url}", f"--user-data-dir={assets.HOME / 'window'}", "--window-size=1440,920",
            "--no-first-run", "--no-default-browser-check", "--disable-background-mode", "--disable-sync", *extra]


def already_running(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://localhost:{port}/", timeout=2) as r:
            return b"<title>Bike Fitter</title>" in r.read(4000)
    except OSError:
        return False


def free_port(first: int, host: str) -> int:
    for port in range(first, first + 20):
        with contextlib.closing(socket.socket()) as s:
            try:
                s.bind((host, port))
                return port
            except OSError:
                continue
    raise OSError("no free network port")


def message(text: str) -> None:
    if sys.platform == "win32":
        ctypes.windll.user32.MessageBoxW(None, text, TITLE, 0x40)
    else:
        print(text)


async def run(port: int, extra: list[str]) -> None:
    folder = bundled_assets()
    if folder is None:
        folder = assets.ASSETS
        await asyncio.to_thread(assets.ensure, folder, lambda *_: None)
    runners = await server.start(folder, port, free_port(8443, "0.0.0.0"))
    url, browser = f"http://localhost:{port}/", find_browser()
    try:
        if browser:
            p = await asyncio.to_thread(subprocess.Popen, window_command(browser, url, extra))
            await asyncio.to_thread(p.wait)
        else:
            webbrowser.open(url)
            await asyncio.to_thread(message, "Bike Fitter is open in your web browser.\nPress OK here when you have finished.")
    finally:
        for r in runners:
            await r.cleanup()


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=PORT)
    p.add_argument("--browser-arg", action="append", default=[], help="extra browser option, for tests")
    args = p.parse_args()
    try:
        if already_running(args.port):
            browser = find_browser()  # second launch: just show another window
            if browser:
                subprocess.Popen(window_command(browser, f"http://localhost:{args.port}/", args.browser_arg))
            return
        asyncio.run(run(args.port, args.browser_arg))
    except Exception as e:  # there is no console, so tell the user
        message(f"Bike Fitter could not start.\n\n{e}")
        sys.exit(1)


if __name__ == "__main__":
    main()
