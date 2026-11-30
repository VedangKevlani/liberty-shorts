import json
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(".pw-profile", channel="msedge", headless=True, args=["--enable-unsafe-webgpu"])
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: print("PAGEERROR", e, flush=True))
    pg.goto("http://localhost:5173/bench.html"); pg.wait_for_function("typeof window.runExport === 'function'", timeout=60000)
    try:
        print(json.dumps(pg.evaluate("runExport()")))
    except Exception as e:
        print("ERROR", str(e)[:400])
    ctx.close()
