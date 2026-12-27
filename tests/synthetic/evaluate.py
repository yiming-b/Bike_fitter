"""Runs a synthetic ride through the app with the real pose model.

Usage: python tests/synthetic/evaluate.py APP_URL DIR LOOK [MODEL]
Prints true angles, the model's own angles, and the angles after a user (with
about 4 px of hand error) has corrected the joints in the five pictures.
"""
import json
import random
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

KEYS = ["kneeBdc", "kneeMax", "hipClosed", "trunk", "shoulder", "elbow", "kneeForward"]


def until(pg, js, sec):
    end = time.time() + sec
    while time.time() < end:
        if pg.evaluate(js):
            return True
        pg.wait_for_timeout(200)
    return False


def main(url, folder, look, model="heavy"):
    truth = json.loads((Path(folder) / f"truth{look}.json").read_text())
    rnd = random.Random(int(look))
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        pg = b.new_page(viewport={"width": 1440, "height": 900})
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(url + "/?test")
        pg.evaluate("m => { __app.S.model = m }", model)
        pg.click("#steps button:has-text('Camera')")
        pg.set_input_files("input[type=file]", str(Path(folder) / f"ride{look}.webm"))
        pg.wait_for_selector(f"text=Using: ride{look}.webm")
        pg.wait_for_timeout(5000)
        checks = [e.inner_text().replace("\n", ": ") for e in pg.query_selector_all(".verdict, ul.status li, .fine")]
        pg.click("text=Next: mark the bike")
        box = pg.locator("#view").bounding_box()
        for q in truth["marks"].values():
            pg.mouse.click(box["x"] + q["x"] * box["width"] / 1280, box["y"] + q["y"] * box["height"] / 720)
        pg.click("text=Next: ride")
        pg.wait_for_timeout(500)
        t = time.time()
        pg.click("button:text-is('Start')")
        until(pg, "__app.S.step === 5 || /few|circle|seen|turn/.test(document.querySelector('p[role=status]')?.textContent)", 90)
        took = time.time() - t
        if pg.evaluate("__app.S.step") != 5:
            print("REFUSED:", pg.inner_text("p[role=status]"), checks)
            pg.screenshot(path=str(Path(folder) / f"refused{look}.png"))
            return
        pg.screenshot(path=str(Path(folder) / f"joints{look}.png"))
        n = len(truth["joints"])
        times = pg.evaluate("__app.S.keys.map(k => k.t)")
        fixes = [{k: {a: q[a] + rnd.gauss(0, 4) for a in "xy"} for k, q in truth["joints"][round(s * truth["fps"]) % n].items()} for s in times]
        dump = pg.evaluate("({frames: __app.S.ride.frames, keys: __app.S.keys.map(k => ({t: k.t, phase: k.phase})), marks: __app.S.marks})")
        (Path(folder) / f"dump{look}.json").write_text(json.dumps(dump))
        off = pg.evaluate("f => __app.S.keys.map((k, i) => Object.fromEntries(Object.keys(k.pts).map(j => [j, Math.hypot(k.pts[j].x - f[i][j].x, k.pts[j].y - f[i][j].y)])))", fixes)
        true, raw, q = pg.evaluate("""async b => { const s = await import('/js/simrider.js'), c = await import('/js/cycle.js');
            return [c.strokeMetrics(Array.from({ length: 36 }, (_, i) => ({ phase: i * 10, j: s.pose(b, s.DEMO_BODY, i * 10) }))), __app.S.raw.metrics, __app.S.raw.quality] }""", truth["bike"])
        pg.evaluate("f => __app.S.keys.forEach((k, i) => { k.pts = f[i]; k.touched = true })", fixes)
        for _ in times:
            pg.click("button:text-is('These are right')")
        pg.wait_for_selector("#angles")
        fixed, steps = pg.evaluate("[__app.S.analysis.metrics, __app.S.plan.steps.map(s => s.title)]")
        print(f"rider {look}, {model}: {took:.0f} s, usable {q['usable']:.0%} of {q['frames']}, {q['cadence']:.0f} rpm, foot circle {q['circleRadius']:.0f} mm")
        print(f"{'':12}{'true':>8}{'model':>8}{'error':>8}{'checked':>9}{'error':>8}")
        for k in KEYS:
            print(f"{k:12}{true[k]:8.1f}{raw[k]:8.1f}{raw[k] - true[k]:+8.1f}{fixed[k]:9.1f}{fixed[k] - true[k]:+8.1f}")
        print("model joint miss, px:", {j: round(sum(o[j] for o in off) / len(off)) for j in off[0]})
        print("warnings:", q["warnings"], "| checks:", checks)
        print("advice:", steps, "errors:", errors)
        b.close()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(*sys.argv[1:])
