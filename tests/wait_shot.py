from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(channel="msedge", headless=True)
    pg = b.new_page(viewport={"width": 1280, "height": 1000})
    pg.route("**/*huggingface*/**", lambda r: r.abort())
    pg.route("**/raw.githubusercontent.com/**", lambda r: r.abort())
    pg.on("pageerror", lambda e: print("PAGEERROR", e, flush=True))
    pg.goto("http://localhost:5173/")
    pg.wait_for_timeout(1500)
    pg.evaluate("""() => { document.body.classList.add('has-lesson'); document.getElementById('lesson').hidden = false;
      document.getElementById('lessonTitle').textContent = 'How rainbows form';
      window.__app.wait.open('How rainbows form', () => {}); window.__app.wait.setProgress(0.42, 'Writing part 2 of 5…'); }""")
    cards = pg.locator(".mg-card")
    cards.nth(0).click(); cards.nth(1).click()
    pg.wait_for_timeout(500)
    pg.locator("#lesson").screenshot(path="tests/out/wait.png")
    pg.evaluate("window.__app.wait.ready()")
    pg.locator(".wait-head").screenshot(path="tests/out/wait-ready.png")
    b.close()
print("ok")
