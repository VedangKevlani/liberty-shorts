import time
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(".pw-profile", channel="msedge", headless=True,
          args=["--enable-unsafe-webgpu", "--autoplay-policy=no-user-gesture-required"])
    pg = ctx.new_page()
    pg.on("console", lambda m: print("console", m.type, m.text[:300], flush=True))
    pg.on("pageerror", lambda e: print("PAGEERROR", e, flush=True))
    pg.goto("http://localhost:5173/")
    t0 = time.time()
    while time.time() - t0 < 280:
        time.sleep(5)
        s = pg.evaluate("({ready: document.getElementById('readyText').textContent, pct: document.getElementById('readyPct').textContent, go: document.getElementById('go').disabled, coi: self.crossOriginIsolated, log: (window.__app||{}).log})")
        print(f"{time.time()-t0:5.0f}s", {k: v for k, v in s.items() if k != "log"}, (s["log"] or [])[-1:], flush=True)
        if not s["go"]: break
    pg.screenshot(path="tests/out/diag.png", full_page=True)
    ctx.close()
