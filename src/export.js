// MP4 export in the browser. A hidden copy of every scene is built with the same inputs (the blocks are seeded, so
// it is frame-identical), seeked frame by frame, rasterized (DOM -> SVG foreignObject -> canvas) and encoded with
// WebCodecs (H.264 + AAC, or Opus where AAC encoding isn't available), then muxed with mp4-muxer. Nothing leaves
// the device: the file is handed straight to the student as a download.
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import { buildBlock } from "../../design-lab/src/hf/runtime.js";
import { asset } from "./paths.js";

const W = 1280, H = 720;
let CSS = null;

async function toDataURL(url) {
  const blob = await (await fetch(url)).blob();
  return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
}

/** All the CSS a scene needs, with fonts inlined (an SVG image can't load external files). */
async function sceneCSS() {
  if (CSS) return CSS;
  let tokens = await (await fetch(asset("tokens.css"))).text();
  for (const m of [...tokens.matchAll(/url\("(fonts\/[^"]+)"\)/g)]) tokens = tokens.replace(m[0], `url("${await toDataURL(asset(m[1]))}")`);
  const lab = await (await fetch(asset("lab.css"))).text();
  const app = await (await fetch(asset("scene.css"))).text();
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

/**
 * Makes the MP4 one scene at a time, so it can run while later scenes are still being voiced:
 *   const x = new Exporter(); await x.add(scene) for each scene in order; const video = await x.finish();
 * Speed-ups: the stylesheet (with its inlined fonts, ~125 KB) is URL-encoded once, not on every frame; and a frame
 * whose drawing hasn't changed since the last one (most of a scene between animations) reuses the canvas as it is.
 */
export class Exporter {
  // plain: both speed-ups off (only for tests/export_bench.py, to measure them)
  constructor({ fps = 30, onProgress, plain = false } = {}) {
    this.fps = fps; this.onProgress = onProgress; this.plain = plain;
    this.t0 = performance.now(); this.start = 0; this.f = 0; this.scenes = [];
    this.stats = { frames: 0, drawn: 0, renderMs: 0, seekMs: 0, drawMs: 0, encMs: 0 };
    this.ready = this.init();
  }

  async init() {
    const css = await sceneCSS();
    this.vcfg = await pickVideoConfig();
    this.acfg = await pickAudioConfig();
    this.host = document.createElement("div");
    this.host.style.cssText = `position:fixed;left:-${W + 50}px;top:0;width:${W}px;height:${H}px;overflow:hidden;pointer-events:none`;
    document.body.appendChild(this.host);
    this.target = new ArrayBufferTarget();
    this.muxer = new Muxer({
      target: this.target, fastStart: "in-memory",
      video: { codec: "avc", width: W, height: H, frameRate: this.fps },
      audio: this.acfg ? { codec: this.acfg.mux, sampleRate: 48000, numberOfChannels: 1 } : undefined,
    });
    this.encErr = null;
    this.venc = new VideoEncoder({ output: (c, m) => this.muxer.addVideoChunk(c, m), error: (e) => { this.encErr = e; } });
    this.venc.configure(this.vcfg);
    this.canvas = document.createElement("canvas");
    this.canvas.width = W; this.canvas.height = H;
    this.g = this.canvas.getContext("2d");
    // a data: URL (not a blob: URL) keeps the canvas untainted in Chromium, so VideoFrame can read it
    this.rawHead = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject x="0" y="0" width="${W}" height="${H}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${W}px;height:${H}px;position:relative;overflow:hidden"><style>${css}</style>`;
    this.rawTail = `</div></foreignObject></svg>`;
    this.head = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(this.rawHead);
    this.tail = encodeURIComponent(this.rawTail);
    this.ser = new XMLSerializer();
    this.last = null;
  }

  /** Render one scene's frames (scenes must be added in order). `expected`: total seconds, for the progress bar. */
  async add(scene, expected) {
    await this.ready;
    const tr = performance.now();
    const root = document.createElement("div");
    root.className = "scene-root on";
    this.host.appendChild(root);
    const { tl } = buildBlock(scene.input, root);
    const begin = this.start, end = begin + scene.duration, fps = this.fps;
    this.scenes.push(scene);
    for (; this.f / fps < end; this.f++) {
      if (this.encErr) throw this.encErr;
      const t = this.f / fps;
      let q = performance.now();
      tl.seek(Math.max(0, Math.min(t - begin, scene.duration - 0.001)) * 1000);
      hideBackFaces(root);
      const body = this.ser.serializeToString(root);
      this.stats.seekMs += performance.now() - q; q = performance.now();
      if (this.plain || body !== this.last) {           // unchanged since the last frame: the canvas already shows it
        const img = new Image();
        img.src = this.plain
          ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(this.rawHead + body + this.rawTail)   // the old way
          : this.head + encodeURIComponent(body) + this.tail;
        await img.decode();
        this.g.fillStyle = "#F2F3EF";
        this.g.fillRect(0, 0, W, H);
        this.g.drawImage(img, 0, 0);
        this.last = body; this.stats.drawn++;
      }
      this.stats.drawMs += performance.now() - q; q = performance.now();
      const vf = new VideoFrame(this.canvas, { timestamp: Math.round(t * 1e6), duration: Math.round(1e6 / fps) });
      this.venc.encode(vf, { keyFrame: this.f % (fps * 2) === 0 });
      vf.close();
      this.stats.frames++;
      this.stats.encMs += performance.now() - q;
      if (this.venc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 0));
      if (this.f % 15 === 0) {
        this.onProgress && expected && this.onProgress(Math.min(0.95, (t / expected) * 0.95));
        await new Promise((r) => setTimeout(r, 0));   // let the page breathe (the live player keeps running)
      }
    }
    this.start = end;
    if (!this.thumb) this.thumb = this.snapshot(root, tl, scene.duration);   // the first scene is the title card
    await this.thumb;
    root.remove();   // its frames are encoded; free the copy
    this.stats.renderMs += performance.now() - tr;
  }

  /**
   * The shelf picture: the title card once it has fully appeared (just before the scene ends), without the caption
   * layer. A frame taken from the video itself caught the title mid fade-in with a caption across it.
   */
  async snapshot(root, tl, duration) {
    try {
      tl.seek(Math.max(0, duration - 0.35) * 1000);
      hideBackFaces(root);
      const caps = root.querySelectorAll(".caps-layer");
      caps.forEach((c) => { c.style.display = "none"; });
      const body = this.ser.serializeToString(root);
      caps.forEach((c) => { c.style.display = ""; });
      const img = new Image();
      img.src = this.head + encodeURIComponent(body) + this.tail;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = 640; c.height = 360;
      const g = c.getContext("2d");
      g.fillStyle = "#F2F3EF"; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      this.last = null;   // the main canvas wasn't touched, but redraw the next frame to be safe
      return await new Promise((ok) => c.toBlob((b) => ok(b), "image/jpeg", 0.85));
    } catch { return null; }   // no picture: the shelf falls back to a frame of the video
  }

  /** Give up (the lesson failed): free the hidden scene copies and the encoder. */
  async abort() {
    try { await this.ready; } catch {}
    try { this.venc && this.venc.state !== "closed" && this.venc.close(); } catch {}
    this.host && this.host.remove();
  }

  /** Encode the soundtrack and close the file. */
  async finish() {
    await this.ready;
    await this.venc.flush();
    const total = this.start;
    if (this.acfg) {
      const mixed = await mixAudio(this.scenes, total);
      const data = mixed.getChannelData(0);
      const aenc = new AudioEncoder({ output: (c, m) => this.muxer.addAudioChunk(c, m), error: (e) => { this.encErr = e; } });
      aenc.configure(this.acfg.cfg);
      const N = 4800;
      for (let i = 0; i < data.length; i += N) {
        const chunk = data.subarray(i, Math.min(i + N, data.length));
        aenc.encode(new AudioData({ format: "f32-planar", sampleRate: 48000, numberOfFrames: chunk.length, numberOfChannels: 1,
                                    timestamp: Math.round((i / 48000) * 1e6), data: chunk }));
      }
      await aenc.flush();
    }
    if (this.encErr) throw this.encErr;
    this.muxer.finalize();
    this.host.remove();
    this.onProgress && this.onProgress(1);
    const blob = new Blob([this.target.buffer], { type: "video/mp4" });
    const thumb = this.thumb ? await this.thumb : null;
    return { blob, thumb, seconds: total, frames: this.stats.frames, parts: { seek: Math.round(this.stats.seekMs), draw: Math.round(this.stats.drawMs), encode: Math.round(this.stats.encMs) }, drawn: this.stats.drawn, renderMs: Math.round(this.stats.renderMs),
             ms: Math.round(performance.now() - this.t0), video: this.vcfg.codec, audio: this.acfg && this.acfg.cfg.codec };
  }
}

/** The whole lesson at once (used by tests). */
export async function exportMP4(lesson, { onProgress, fps = 30, plain = false } = {}) {
  const x = new Exporter({ fps, onProgress, plain });
  const total = lesson.scenes.reduce((a, s) => a + s.duration, 0);
  for (const s of lesson.scenes) await x.add(s, total);
  return x.finish();
}
