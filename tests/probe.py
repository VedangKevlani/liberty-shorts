import time
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(".pw-profile", channel="msedge", headless=True, args=["--enable-unsafe-webgpu"])
    pg = ctx.new_page()
    pg.on("console", lambda m: print("console", m.type, m.text[:300], flush=True))
    pg.on("pageerror", lambda e: print("PAGEERROR", e, flush=True))
    pg.on("requestfailed", lambda r: print("FAILED", r.url, flush=True))
    pg.on("response", lambda r: r.status >= 400 and print("HTTP", r.status, r.url, flush=True))
    pg.goto("http://localhost:5173/bench.html")
    for i in range(6):
        time.sleep(5)
        print(pg.evaluate("({rb: typeof window.runBench, rp: typeof window.runPlanner, url: location.href})"), flush=True)
    ctx.close()
