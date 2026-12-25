"""Drives the whole demo in a real browser. Skipped when Chrome is not available."""
import asyncio
import threading

import pytest
from aiohttp import web

from bikefitter import server

pw = pytest.importorskip("playwright.sync_api")


@pytest.fixture
def url(tmp_path):
    loop, ready, box = asyncio.new_event_loop(), threading.Event(), {}

    def work():
        asyncio.set_event_loop(loop)
        desk, _ = server.make_apps(tmp_path, [])
        runner = web.AppRunner(desk)
        loop.run_until_complete(runner.setup())
        site = web.TCPSite(runner, "127.0.0.1", 0)
        loop.run_until_complete(site.start())
        box["port"] = site._server.sockets[0].getsockname()[1]
        ready.set()
        loop.run_forever()
        loop.run_until_complete(runner.cleanup())

    t = threading.Thread(target=work)
    t.start()
    ready.wait(10)
    yield f"http://localhost:{box['port']}/?test"
    loop.call_soon_threadsafe(loop.stop)
    t.join(10)


@pytest.mark.parametrize("rollers", [False, True])
def test_demo_from_bad_fit_to_good(url, rollers):
    with pw.sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="chrome")
        except pw.Error as e:
            pytest.skip(f"Chrome not available: {e}")
        page, errors = browser.new_page(viewport={"width": 1440, "height": 900}), []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.goto(url)
        page.click("text=Try the demo")
        if rollers:
            page.check("text=Put the demo bike on rollers")
        page.click("text=Next: mark the bike")
        page.click("text=Place marks for me")
        titles = []
        for _ in range(4):
            page.click("text=Next: ride")
            page.evaluate("window.__app.S.seconds = 10")
            page.click("button:text-is('Start')")
            page.wait_for_selector("text=Picture 1 of 4", timeout=40000)
            assert page.evaluate("window.__app.S.ride.lost / window.__app.S.ride.frames.length") < 0.05
            for _ in range(4):
                page.click("text=Snap to the demo")
                page.click("button:text-is('These are right')")
            page.wait_for_selector("#angles")
            titles.append([e.inner_text() for e in page.query_selector_all("ol.plan h3")])
            if not titles[-1]:
                break
            page.click("text=Make these changes on the demo bike")
        assert titles[0][0].startswith("Raise the saddle 10 mm")
        assert any("nose down" in t for t in titles[0])
        assert titles[-1] == [], titles
        assert errors == []
        browser.close()
