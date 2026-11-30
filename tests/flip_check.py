"""Export one misconception (flip card) scene to MP4 without the models, to check the hidden back of the card stays hidden.

    ..\\prototype\\.venv\\Scripts\\python.exe tests\\flip_check.py      (needs: npm run serve)
Writes tests/out/flip-check/flip.mp4; look at frames with ffmpeg.
"""
import base64, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

OUT = Path("tests/out/flip-check"); OUT.mkdir(parents=True, exist_ok=True)
with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(), channel="msedge", headless=True, viewport={"width": 1280, "height": 900})
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("http://localhost:5173/#/shelf/pep"); pg.wait_for_function("!!(window.__app && window.__app.exportMP4)")
    b64 = pg.evaluate("""async () => {
      const dur = 9, rate = 24000, beats = [0.35, 3.2, 6.0];
      const audio = [{ samples: new Float32Array(rate * 8.5), rate }];
      const labels = ["The 7 is worth 7", "Its place sets its value", "7 tens = 70"];
      const scene = { k: 1, section: "hook", block: "misconception", labels, sentences: ["a", "b", "c"], audio, beats, duration: dur,
        input: { id: "misconception", labels, beats, duration: dur, seed: 7, metaphor: "kitchen", section: "hook", sceneIndex: 4,
                 sentences: ["A common mistake.", "A digit's value depends on its place.", "Here it means 7 tens."], format: "landscape", previous: null } };
      const v = await __app.exportMP4({ topic: "flip", scenes: [scene], outline: { title: "flip" } }, {});
      const buf = new Uint8Array(await v.blob.arrayBuffer());
      let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      return btoa(s);
    }""")
    (OUT / "flip.mp4").write_bytes(base64.b64decode(b64))
    print("saved", OUT / "flip.mp4", "errors:", errs)
    ctx.close()
