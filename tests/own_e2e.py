r"""'I'll write it' end to end in headless Edge: fill the form, make the video without the lesson writer, save the MP4.

    ..\prototype\.venv\Scripts\python.exe tests\own_e2e.py      (needs: npm run serve)
"""
import base64, json, time
from pathlib import Path
from playwright.sync_api import sync_playwright

OUT = Path("tests/out/own-day-and-night"); OUT.mkdir(parents=True, exist_ok=True)
F = {
    "#oOpening": "Why does the Sun disappear every evening? The Earth is spinning, and you are riding along!",
    "#oSteps": "First, the Earth spins on its axis once a day.\nThe side facing the Sun has daytime.\nThe side facing away from the Sun has night.",
    "#oExample": "At breakfast, your side of Earth faces the Sun.\nBy bedtime, Earth has turned and your side faces away.\nThat is why the sky gets dark.",
    "#oMistake": "Many people think the Sun moves around the Earth.",
    "#oTruth": "It's the Earth that spins, not the Sun that moves.",
    "#oKey": "Day and night happen because the Earth spins.",
    "#oQuestion": "Which side of Earth has night?",
    "#oAnswer": "The side facing away from the Sun",
}
TERMS = ["Rotate", "to spin around a line through the middle", "Axis", "the imaginary line Earth spins around", "", ""]

with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(".pw-profile", channel="msedge", headless=True, viewport={"width": 1200, "height": 1000},
                                               args=["--enable-unsafe-webgpu", "--autoplay-policy=no-user-gesture-required"])
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("http://localhost:5173/#/make")
    pg.evaluate("localStorage.removeItem('ls-draft')")
    pg.check("input[name=how][value=own]", force=True)
    t0 = time.time()
    pg.wait_for_function("!document.getElementById('go').disabled", timeout=300_000, polling=500)
    print(f"ready to make in {time.time() - t0:.0f} s", flush=True)
    pg.fill("#topic", "Why we have day and night")
    for sel, v in F.items(): pg.fill(sel, v)
    for el, v in zip(pg.query_selector_all("#oTerms input"), TERMS): el.fill(v)
    pg.screenshot(path=str(OUT / "form.png"), full_page=True)
    t1 = time.time(); pg.click("#go")
    while time.time() - t1 < 900:
        time.sleep(0.5)
        if pg.evaluate("!document.getElementById('ready').hidden && document.getElementById('player').hidden"):
            print(f"ready to watch at {time.time() - t1:.0f} s", flush=True); pg.click("#watch")
        if pg.evaluate("!!window.__app.video") or any("error:" in l for l in pg.evaluate("window.__app.log")): break
    log = pg.evaluate("window.__app.log"); print("\n".join(log))
    v = pg.evaluate("window.__app.video"); print("video stats:", v)
    print("writer loaded:", any("lesson writer ready" in l for l in log), "| page errors:", errs)
    if pg.evaluate("!!window.__app.video"):
        data = pg.evaluate("""async () => { const b = await new Promise(res => { const o = URL.createObjectURL; URL.createObjectURL = (x) => { res(x); return o.call(URL, x); };
            document.getElementById('dl').click(); URL.createObjectURL = o; });
            const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return btoa(s); }""")
        (OUT / "lesson.mp4").write_bytes(base64.b64decode(data)); print("saved", OUT / "lesson.mp4")
    ctx.close()
