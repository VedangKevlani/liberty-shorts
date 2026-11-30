import sys
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    for headless in (True,):
        ctx = p.chromium.launch_persistent_context(".pw-profile", channel="msedge", headless=headless,
              args=["--enable-unsafe-webgpu", "--autoplay-policy=no-user-gesture-required"])
        pg = ctx.new_page()
        pg.goto("http://localhost:5173/")
        info = pg.evaluate("""async () => { const a = navigator.gpu && await navigator.gpu.requestAdapter();
          return { gpu: !!navigator.gpu, adapter: !!a, info: a && a.info ? {vendor: a.info.vendor, arch: a.info.architecture, desc: a.info.description} : null,
                   f16: a ? a.features.has('shader-f16') : null, coi: self.crossOriginIsolated, ve: 'VideoEncoder' in window } }""")
        print("headless" if headless else "headed", info)
        ctx.close()
