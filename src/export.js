// MP4 export in the browser. A hidden copy of every scene is built with the same inputs (the blocks are seeded, so
// it is frame-identical), seeked frame by frame, rasterized (DOM -> SVG foreignObject -> canvas) and encoded with
// WebCodecs (H.264 + AAC, or Opus where AAC encoding isn't available), then muxed with mp4-muxer. Nothing leaves
// the device: the file is handed straight to the student as a download.
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import { buildBlock } from "../../design-lab/src/hf/runtime.js";

const W = 1280, H = 720;
let CSS = null;

async function toDataURL(url) {
  const blob = await (await fetch(url)).blob();
  return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
}

/** All the CSS a scene needs, with fonts inlined (an SVG image can't load external files). */
async function sceneCSS() {
  if (CSS) return CSS;
  let tokens = await (await fetch("tokens.css")).text();
  for (const m of [...tokens.matchAll(/url\("(fonts\/[^"]+)"\)/g)]) tokens = tokens.replace(m[0], `url("${await toDataURL(m[1])}")`);
  const lab = await (await fetch("lab.css")).text();
  const app = await (await fetch("scene.css")).text();
  CSS = (tokens + lab + app).replace(/html, body \{[^}]*\}/, "");
  return CSS;
}

async function pickVideoConfig() {
  for (const codec of ["avc1.4d401f", "avc1.42001f", "avc1.640028"]) {
    const cfg = { codec, width: W, height: H, bitrate: 2_500_000, framerate: 30, avc: { format: "avc" } };
    try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg; } catch {}
  }
  throw new Error("This browser can't make MP4 video (no H.264 encoder).");
}

async function pickAudioConfig() {
  for (const [codec, mux] of [["mp4a.40.2", "aac"], ["opus", "opus"]]) {
    const cfg = { codec, sampleRate: 48000, numberOfChannels: 1, bitrate: 96000 };
    try { if ((await AudioEncoder.isConfigSupported(cfg)).supported) return { cfg, mux }; } catch {}
  }
  return null;
}

/** Mix every sentence into one 48 kHz mono track on the lesson clock. */
async function mixAudio(scenes, total) {
  const off = new OfflineAudioContext(1, Math.ceil(total * 48000), 48000);
  let start = 0;
  for (const s of scenes) {
    s.audio.forEach((a, j) => {
      const b = off.createBuffer(1, a.samples.length, a.rate);
      b.copyToChannel(a.samples, 0);
      const src = off.createBufferSource();
      src.buffer = b;
      src.connect(off.destination);
      src.start(start + s.beats[j]);
    });
    start += s.duration;
  }
  return off.startRendering();
}

// Cards that flip (misconception) hide their back with backface-visibility, which the DOM -> SVG image rasterizer
// ignores: the hidden face showed through, mirrored. Before each frame, hide every such face turned away from the
// viewer, working out its turn from its own and its parents' rotateX/rotateY. The export's scene copies are its own,
// so the live player is untouched.
const ROT = /rotate([XY])\(\s*(-?[\d.]+)(deg|rad|turn)?\s*\)/g;
const toRad = (v, u) => (u === "rad" ? v : u === "turn" ? v * 2 * Math.PI : (v * Math.PI) / 180);
function hideBackFaces(root) {
  for (const el of root.querySelectorAll("[style*='backface-visibility']")) {
    if (!/backface-visibility:\s*hidden/.test(el.getAttribute("style"))) continue;
    let rx = 0, ry = 0;
    for (let e = el; e && e !== root.parentNode; e = e.parentElement) {
      for (const m of (e.style.transform || "").matchAll(ROT)) { if (m[1] === "X") rx += toRad(+m[2], m[3]); else ry += toRad(+m[2], m[3]); }
    }
    const away = Math.cos(rx) * Math.cos(ry) < -1e-6;
    if (away) { if (!("bfv" in el.dataset)) el.dataset.bfv = el.style.visibility; el.style.visibility = "hidden"; }
    else if ("bfv" in el.dataset) { el.style.visibility = el.dataset.bfv; delete el.dataset.bfv; }
  }
}

export async function exportMP4(lesson, { onProgress, fps = 30 } = {}) {
  const t0 = performance.now();
  const css = await sceneCSS();
  const vcfg = await pickVideoConfig();
  const acfg = await pickAudioConfig();

  // hidden copies of the scenes
  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:-${W + 50}px;top:0;width:${W}px;height:${H}px;overflow:hidden;pointer-events:none`;
  document.body.appendChild(host);
  let start = 0;
  const parts = lesson.scenes.map((s) => {
    const root = document.createElement("div");
    root.className = "scene-root on";
    host.appendChild(root);
    const built = buildBlock(s.input, root);
    const p = { root, tl: built.tl, start, end: start + s.duration };
    start += s.duration;
    return p;
  });
  const total = start;
  const frames = Math.ceil(total * fps);

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target, fastStart: "in-memory",
    video: { codec: "avc", width: W, height: H, frameRate: fps },
    audio: acfg ? { codec: acfg.mux, sampleRate: 48000, numberOfChannels: 1 } : undefined,
  });
  let encErr = null;
  const venc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: (e) => { encErr = e; } });
  venc.configure(vcfg);

  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext("2d");
  const head = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject x="0" y="0" width="${W}" height="${H}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${W}px;height:${H}px;position:relative;overflow:hidden"><style>${css}</style>`;
  const tail = `</div></foreignObject></svg>`;
  const ser = new XMLSerializer();

  for (let f = 0; f < frames; f++) {
    if (encErr) throw encErr;
    const t = f / fps;
    let p = parts.findIndex((x) => t < x.end);
    if (p < 0) p = parts.length - 1;
    const part = parts[p];
    part.tl.seek(Math.max(0, Math.min(t - part.start, part.end - part.start - 0.001)) * 1000);
    hideBackFaces(part.root);
    const svg = head + ser.serializeToString(part.root) + tail;
    // a data: URL (not a blob: URL) keeps the canvas untainted in Chromium, so VideoFrame can read it
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await img.decode();
    g.fillStyle = "#F2F3EF";
    g.fillRect(0, 0, W, H);
    g.drawImage(img, 0, 0);
    const vf = new VideoFrame(canvas, { timestamp: Math.round(t * 1e6), duration: Math.round(1e6 / fps) });
    venc.encode(vf, { keyFrame: f % (fps * 2) === 0 });
    vf.close();
    if (venc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 0));
    if (f % 15 === 0) {
      onProgress && onProgress(f / frames * 0.95);
      await new Promise((r) => setTimeout(r, 0));   // let the page breathe (the live player keeps running)
    }
  }
  await venc.flush();

  if (acfg) {
    const mixed = await mixAudio(lesson.scenes, total);
    const data = mixed.getChannelData(0);
    const aenc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: (e) => { encErr = e; } });
    aenc.configure(acfg.cfg);
    const N = 4800;
    for (let i = 0; i < data.length; i += N) {
      const chunk = data.subarray(i, Math.min(i + N, data.length));
      aenc.encode(new AudioData({ format: "f32-planar", sampleRate: 48000, numberOfFrames: chunk.length, numberOfChannels: 1,
                                  timestamp: Math.round((i / 48000) * 1e6), data: chunk }));
    }
    await aenc.flush();
  }
  if (encErr) throw encErr;
  muxer.finalize();
  host.remove();
  onProgress && onProgress(1);
  const blob = new Blob([target.buffer], { type: "video/mp4" });
  return { blob, seconds: total, frames, ms: Math.round(performance.now() - t0), video: vcfg.codec, audio: acfg && acfg.cfg.codec };
}
