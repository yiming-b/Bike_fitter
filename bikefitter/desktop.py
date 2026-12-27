"""Windows and Mac app: runs the local server and shows it in its own window.

The window is Edge or Chrome in app mode, with a separate profile. A Mac
without either uses the normal browser. Closing the window stops the server.
"""
from __future__ import annotations

import argparse
import asyncio
import contextlib
import ctypes
import os
import re
import socket
import subprocess
import sys
import time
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
    if sys.platform == "darwin":
        apps = (folder / f"{name}.app" for name in ("Google Chrome", "Microsoft Edge") for folder in (Path("/Applications"), Path.home() / "Applications"))
        return next((str(a) for a in apps if a.is_dir()), None)
    roots = [os.environ.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    for tail in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
        for root in filter(None, roots):
            if (Path(root) / tail).is_file():
                return str(Path(root) / tail)
    return None


def window_command(browser: str, url: str, extra: list[str]) -> list[str]:
    return [browser, f"--app={url}", f"--user-data-dir={assets.HOME / 'window'}", "--window-size=1440,920",
            "--no-first-run", "--no-default-browser-check", "--disable-background-mode", "--disable-sync", *extra]


def open_window(browser: str | None, url: str, extra: list[str]) -> subprocess.Popen | None:
    if not browser:
        webbrowser.open(url)
        return None
    cmd = window_command(browser, url, extra)
    if sys.platform == "darwin":  # opened by macOS, not by us, so that the browser's own camera permission counts
        cmd = ["/usr/bin/open", "-n", "-a", browser, "--args", *cmd[1:]]
    return subprocess.Popen(cmd)


async def last_window_closed(pages: server.Pages, wait_first: float = 600, wait_gone: float = 5) -> None:
    """A Mac browser keeps running without windows, so ask the page instead. Reloading takes less than wait_gone.

    The first wait is long because macOS may ask whether to open a newly installed browser.
    """
    since = time.monotonic()
    while True:
        await asyncio.sleep(0.5)
        if pages.open:
            since = time.monotonic()
        elif time.monotonic() - since > (wait_gone if pages.seen else wait_first):
            break
    if not pages.seen:
        raise RuntimeError("The window did not open. Try installing Google Chrome.")


def quit_mac_browser(url: str) -> None:
    """Ends only the browser copy that open_window started: the pattern holds its private profile."""
    mine = re.sub(r"([.\[\]()*+?{}|^$\\])", r"\\\1", f"app={url} --user-data-dir={assets.HOME / 'window'} ")
    subprocess.run(["/usr/bin/pkill", "-f", mine], check=False)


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
    elif sys.platform == "darwin":
        script = f'on run argv\ndisplay dialog (item 1 of argv) with title "{TITLE}" buttons {{"OK"}} default button 1\nend run'
        subprocess.run(["/usr/bin/osascript", "-e", script, text], check=False, capture_output=True)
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
        p = await asyncio.to_thread(open_window, browser, url, extra)
        if sys.platform == "darwin":
            await last_window_closed(runners[0].app[server.PAGES])
            if browser:
                quit_mac_browser(url)
        elif p:
            await asyncio.to_thread(p.wait)
        else:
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
            open_window(find_browser(), f"http://localhost:{args.port}/", args.browser_arg)  # second launch: just show another window
            return
        asyncio.run(run(args.port, args.browser_arg))
    except Exception as e:  # there is no console, so tell the user
        message(f"Bike Fitter could not start.\n\n{e}")
        sys.exit(1)


if __name__ == "__main__":
    main()
