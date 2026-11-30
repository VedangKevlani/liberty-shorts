"""End-to-end check in headless Edge: load, make one lesson, screenshot it while it plays, save the MP4 and the log.

    ..\\prototype\\.venv\\Scripts\\python.exe tests\\e2e.py "How rainbows form" [voice]
"""
import base64
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

topic = sys.argv[1] if len(sys.argv) > 1 else "How rainbows form"
voice = sys.argv[2] if len(sys.argv) > 2 else "af_heart"
import re
OUT = Path("tests/out") / re.sub(r"[^a-z0-9]+", "-", topic.lower()).strip("-")
OUT.mkdir(parents=True, exist_ok=True)

with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(".pw-profile", channel="msedge", headless=True, viewport={"width": 1100, "height": 1000},
                                               args=["--enable-unsafe-webgpu", "--autoplay-policy=no-user-gesture-required"])
    pg = ctx.new_page()
    console = []
    pg.on("console", lambda m: console.append(f"{m.type}: {m.text}"))
    pg.on("pageerror", lambda e: console.append(f"PAGEERROR {e}"))
    t0 = time.time()
    pg.goto("http://localhost:5173/")
    pg.wait_for_function("!document.getElementById('go').disabled", timeout=1800_000, polling=1000)
    print(f"setup ready in {time.time() - t0:.0f} s", flush=True)
    pg.screenshot(path=str(OUT / "00-page.png"))
    pg.fill("#topic", topic)
    pg.check(f"input[value={voice}]", force=True)
    t1 = time.time()
    pg.click("#go")
    shot, last = 0, -10
    while time.time() - t1 < 1500:
        time.sleep(0.5)
        st = pg.evaluate("(() => ({video: !!window.__app.video, played: window.__app.played || null, n: window.__app.log.length}))()")
        el = time.time() - t1
        if el - last >= 6 and not st["played"]:
            pg.locator("#lesson").screenshot(path=str(OUT / f"live-{shot:02d}.png")); shot += 1; last = el
        if pg.evaluate("!document.getElementById('ready').hidden && document.getElementById('player').hidden"):
            print(f"ready to watch at {el:.0f} s", flush=True); pg.click("#watch")
        if st["video"] and st["played"]:
            break
        if any("error:" in l for l in pg.evaluate("window.__app.log")):
            break
    log = pg.evaluate("window.__app.log")
    print("\n".join(log), flush=True)
    vid = pg.evaluate("window.__app.video")
    print("video:", vid)
    if vid:
        data = pg.evaluate("""async () => { const r = new FileReader(); const b = await new Promise(res => {
            const orig = URL.createObjectURL; let got = null;
            URL.createObjectURL = (x) => { got = x; return orig.call(URL, x); };
            document.getElementById('dl').click(); URL.createObjectURL = orig; res(got); });
            return await new Promise(res => { r.onload = () => res(r.result.split(',')[1]); r.readAsDataURL(b); }); }""")
        (OUT / "lesson.mp4").write_bytes(base64.b64decode(data))
        print("saved", OUT / "lesson.mp4")
    (OUT / "console.txt").write_text("\n".join(console), encoding="utf-8")
    (OUT / "log.json").write_text(json.dumps({"log": log, "video": vid}, indent=1), encoding="utf-8")
    ctx.close()
