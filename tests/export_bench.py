r"""Export speed: the same 6-scene lesson (silent audio, no models) exported the old way ("plain") and the fast way,
alternated so both see the same laptop conditions.

    ..\prototype\.venv\Scripts\python.exe tests\export_bench.py      (needs: npm run serve)
"""
import tempfile
from playwright.sync_api import sync_playwright

SCENES = [
    ("title_card", "intro", ["Why we have day and night", "A one-minute lesson"], [0.35, 3.2], 7.4),
    ("term_cards", "terms", ["Rotate", "Axis"], [0.35, 4.4], 8.5),
    ("process_flow", "walkthrough", ["The Earth spins on its axis", "The side facing the Sun has daytime", "The side facing away from the Sun"], [0.35, 3.8, 7.2], 10.8),
    ("worked_example", "walkthrough", ["Your side of Earth faces the Sun", "Earth has turned and your side faces away", "The sky gets dark"], [0.35, 3.9, 7.6], 10.9),
    ("misconception", "hook", ["The Sun moves around the Earth", "The Earth that spins"], [0.35, 4.1], 8.0),
    ("question_prompt", "closing", ["Which side of Earth has night?", "Day and night happen because the Earth spins"], [0.35, 3.6], 7.2),
]
JS = """async ([scenes, plain]) => {
  const rate = 24000;
  const list = scenes.map(([id, section, labels, beats, dur], i) => ({ k: i + 1, section, block: id, labels, beats, duration: dur,
    sentences: labels, audio: beats.map(() => ({ samples: new Float32Array(rate * 2), rate })),
    input: { id, labels, beats, duration: dur, seed: 42, metaphor: "map", section, sceneIndex: i, sentences: labels, format: "landscape", previous: null } }));
  const v = await __app.exportMP4({ topic: "bench", scenes: list, outline: { title: "bench" } }, { plain });
  return { ms: v.ms, frames: v.frames, drawn: v.drawn, size: v.blob.size, parts: v.parts };
}"""
with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(), channel="msedge", headless=True, viewport={"width": 1280, "height": 900})
    pg = ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("http://localhost:5173/#/shelf/pep"); pg.wait_for_function("!!(window.__app && window.__app.exportMP4)")
    for plain in [True, False, True, False]:
        r = pg.evaluate(JS, [SCENES, plain])
        print(("old " if plain else "fast"), round(r["ms"] / 1000, 1), "s | frames", r["frames"], "drawn", r["drawn"], "| ms per part:", r["parts"], flush=True)
    print("errors:", errs); ctx.close()
