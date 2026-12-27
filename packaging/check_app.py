"""Starts a built app like a user would, checks its window, closes the window, and checks that the app ends.

    python packaging/check_app.py "/Applications/Bike Fitter.app"        (Mac)
    python packaging/check_app.py "...\\Bike Fitter\\BikeFitter.exe"       (Windows)

Needs Playwright. Leaves check-app.png in the current folder.
"""
import os
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

APP, MAC, CDP = sys.argv[1], sys.platform == "darwin", "http://127.0.0.1:9337"
URL = "http://localhost:48217"


def wait(what: str, test, seconds: float = 60) -> None:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            if test():
                print("ok:", what)
                return
        except OSError:
            pass
        time.sleep(0.5)
    sys.exit(f"FAILED: {what}")


def get(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=3) as r:
        return r.read()


def stopped() -> bool:
    try:
        get(URL)
        return False
    except OSError:
        return True


def running(pattern: str) -> bool:
    return subprocess.run(["pgrep", "-f", pattern], capture_output=True).returncode == 0


extra = "--browser-arg=--remote-debugging-port=9337"
subprocess.Popen(["open", APP, "--args", extra] if MAC else [APP, extra], env=os.environ)
wait("the app answers", lambda: b"<title>Bike Fitter</title>" in get(URL))
wait("the pose model is included", lambda: len(get(f"{URL}/assets/pose_landmarker_heavy.task")) > 5_000_000)
wait("the window is open", lambda: URL.encode() in get(f"{CDP}/json/list"))
with sync_playwright() as w:
    browser = w.chromium.connect_over_cdp(CDP)
    page = next(p for p in browser.contexts[0].pages if p.url.startswith(URL))
    page.wait_for_selector("text=Try the demo")
    page.reload()
    page.click("#steps button:has-text('Camera')")
    page.click("text=Use a phone")
    page.wait_for_selector(".qr, .note")
    print("phone link offered:", page.locator(".qr").count() == 1)
    page.screenshot(path="check-app.png")
    if MAC:
        time.sleep(7)
        assert not stopped(), "a reload must not end the app"
        subprocess.run(["screencapture", "-x", "check-screen.png"], check=False)
    page.close()  # closes the window
wait("the app ends after its window closes", stopped, 30)
if MAC:
    wait("its browser copy ends too", lambda: not running("remote-debugging-port=9337"), 20)
    wait("the app process ends", lambda: not running("Contents/MacOS/BikeFitter"), 20)
