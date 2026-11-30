import json
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(".pw-profile", channel="msedge", headless=True, args=["--enable-unsafe-webgpu"])
    pg = ctx.new_page()
    pg.on("console", lambda m: print("console", m.type, m.text[:300], flush=True))
    pg.on("pageerror", lambda e: print("PAGEERROR", e, flush=True))
    pg.goto("http://localhost:5173/bench.html"); pg.wait_for_function("typeof window.runPlanner === 'function'", timeout=60000)
    print(json.dumps(pg.evaluate("runPlanner()"), indent=1))
    ctx.close()
