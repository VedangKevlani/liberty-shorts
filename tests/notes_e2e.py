r"""'From my notes' end to end: the person's notes replace the writer's notes step.

    ..\prototype\.venv\Scripts\python.exe tests\notes_e2e.py      (needs: npm run serve)
"""
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

NOTES = """KEY IDEA: Plants make their own food using sunlight, water and air.
WORDS:
- photosynthesis: how plants make food from light
- chlorophyll: the green stuff in leaves that catches sunlight
STEPS:
1. Roots take in water from the soil.
2. Leaves take in carbon dioxide from the air.
3. Chlorophyll catches sunlight.
4. The plant uses the light to turn water and carbon dioxide into sugar, and gives out oxygen.
EXAMPLE: A bean plant on a sunny windowsill grows towards the light.
WHY IT MATTERS: The oxygen we breathe comes from plants.
QUESTION: What three things does a plant need to make food? | ANSWER: sunlight, water and carbon dioxide"""

with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(".pw-profile", channel="msedge", headless=True, viewport={"width": 1200, "height": 1000},
                                               args=["--enable-unsafe-webgpu", "--autoplay-policy=no-user-gesture-required"])
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("http://localhost:5173/#/make")
    pg.check("input[name=how][value=notes]", force=True)
    t0 = time.time()
    pg.wait_for_function("!document.getElementById('go').disabled", timeout=600_000, polling=500)
    print(f"ready to make in {time.time() - t0:.0f} s", flush=True)
    pg.fill("#topic", "How plants make their food")
    pg.fill("#myNotes", NOTES)
    t1 = time.time(); pg.click("#go")
    while time.time() - t1 < 1500:
        time.sleep(0.5)
        if pg.evaluate("!document.getElementById('ready').hidden && document.getElementById('player').hidden"):
            print(f"ready to watch at {time.time() - t1:.0f} s", flush=True); pg.click("#watch")
        if pg.evaluate("!!window.__app.video") or any("error:" in l for l in pg.evaluate("window.__app.log")): break
    print("\n".join(pg.evaluate("window.__app.log")))
    print("page errors:", errs)
    ctx.close()
