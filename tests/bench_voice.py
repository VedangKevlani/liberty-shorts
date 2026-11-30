import json
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(".pw-profile", channel="msedge", headless=True, args=["--enable-unsafe-webgpu"])
    pg = ctx.new_page()
    pg.goto("http://localhost:5173/bench.html"); pg.wait_for_function("window.runBench", timeout=60000)
    for dev, dt in (("wasm", "q8"), ("webgpu", "fp32")):
        try:
            print(json.dumps(pg.evaluate(f"runBench('{dev}', '{dt}')")), flush=True)
        except Exception as e:
            print(dev, "ERROR", str(e)[:300], flush=True)
    ctx.close()
