// Live player engine (no UI). Scenes arrive in order; each is built with the design lab's buildBlock into its own
// 1280x720 root. The Web Audio clock is the master: lesson time L = ctx.currentTime - offset. If L reaches the end
// of what exists, the frame holds and the clock offset shifts when the next scene lands. Seeking is allowed
// anywhere inside the part that exists.
import { buildBlock } from "../../design-lab/src/hf/runtime.js";

export class Player {
  constructor(stageEl, { onState } = {}) {
    this.stage = stageEl;
    this.autostart = false;   // the app starts playback once enough is ready (see main.js, startWhenSafe)
    this.onState = onState || (() => {});
    this.ac = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "playback" });
    this.gain = this.ac.createGain();
    this.gain.connect(this.ac.destination);
    this.sources = [];
    this.reset();
    const fit = () => this.stage.style.setProperty("--k", (this.stage.clientWidth / 1280).toFixed(4));
    new ResizeObserver(fit).observe(this.stage);
    fit();
    requestAnimationFrame(() => this.tick());
  }

  reset() {
    this.stopAudio();
    this.scenes = [];
    this.total = 6;
    this.started = false; this.ended = false; this.stalled = false; this.paused = false;
    this.offset = 0; this.hold = 0; this.cur = -1; this.stalls = 0;
    this.stage.querySelectorAll(".scene-root").forEach((n) => n.remove());
  }

  stopAudio() {
    (this.sources || []).forEach((s) => { try { s.stop(); } catch {} });
    this.sources = [];
    (this.scenes || []).forEach((s) => s.scheduled.clear());
  }

  /** Add a voiced scene. Returns the built block (the variation engine uses it as `previous`). */
  add(scene) {
    const root = document.createElement("div");
    root.className = "scene-root";
    this.stage.prepend(root);
    const built = buildBlock(scene.input, root);
    const start = this.readyEnd;
    const bufs = scene.audio.map((a) => {
      const b = this.ac.createBuffer(1, a.samples.length, a.rate);
      b.copyToChannel(a.samples, 0);
      return b;
    });
    this.scenes.push({ ...scene, root, tl: built.tl, start, end: start + scene.duration, bufs, scheduled: new Set() });
    this.onState({ type: "scene_added", k: scene.k, start, end: start + scene.duration });
    if (!this.started && this.autostart) this.start();
    return built;
  }

  get readyEnd() { return this.scenes.length ? this.scenes[this.scenes.length - 1].end : 0; }
  get complete() { return this.scenes.length === this.total; }
  get duration() { return this.complete ? this.readyEnd : null; }

  start() {
    if (this.ac.state === "suspended") this.ac.resume();
    this.started = true;
    this.offset = this.ac.currentTime + 0.08;
    this.onState({ type: "first_frame" });
    this.onState({ type: "play" });
  }

  now() {
    if (this.stalled || this.paused || this.ended) return this.hold;
    return Math.max(0, this.ac.currentTime - this.offset);
  }

  tick() {
    requestAnimationFrame(() => this.tick());
    if (!this.started) return;
    if (!this.paused && !this.ended) {
      const L = this.ac.currentTime - this.offset;
      if (!this.stalled) {
        if (this.complete && L >= this.readyEnd) { this.finish(); return; }
        if (!this.complete && L >= this.readyEnd - 0.02) {
          this.stalled = true; this.hold = Math.max(0, this.readyEnd - 0.02); this.stalls++;
          this.onState({ type: "stall" });
        }
      } else if (this.readyEnd > this.hold + 0.05) {
        this.offset = this.ac.currentTime - this.hold;
        this.stalled = false;
        this.onState({ type: "resume" });
      }
      if (!this.stalled) this.schedule(this.now());
    }
    this.draw(this.now());
  }

  draw(L) {
    let i = this.scenes.findIndex((s) => L < s.end);
    if (i < 0) i = this.scenes.length - 1;
    const s = this.scenes[i];
    if (!s) return;
    if (i !== this.cur) {
      this.scenes.forEach((x, j) => x.root.classList.toggle("on", j === i));
      this.cur = i;
      this.onState({ type: "scene", k: s.k });
    }
    s.tl.seek(Math.max(0, Math.min(L - s.start, s.duration - 0.001)) * 1000);
    this.onState({ type: "time", L, ready: this.readyEnd, total: this.duration });
  }

  schedule(L) {
    const now = this.ac.currentTime;
    for (const s of this.scenes) {
      s.beats.forEach((b, j) => {
        if (s.scheduled.has(j)) return;
        const at = s.start + b, dur = s.bufs[j].duration;
        if (at > L + 1.0 || at + dur < L) return;
        const src = this.ac.createBufferSource();
        src.buffer = s.bufs[j];
        src.connect(this.gain);
        const when = this.offset + at;
        if (when >= now) src.start(when); else src.start(now, Math.min(dur - 0.01, now - when));
        this.sources.push(src);
        s.scheduled.add(j);
      });
    }
  }

  finish() {
    this.hold = this.readyEnd - 0.001;
    this.ended = true;
    this.stopAudio();
    this.onState({ type: "end", stalls: this.stalls, length: this.readyEnd });
  }

  play() {
    if (!this.started) return;
    if (this.ended) { this.seek(0); }
    if (this.ac.state === "suspended") this.ac.resume();
    if (this.paused) { this.paused = false; this.offset = this.ac.currentTime - this.hold; }
    this.onState({ type: "play" });
  }

  pause() {
    if (!this.started || this.paused || this.ended) return;
    this.hold = this.now();
    this.paused = true;
    this.stopAudio();
    this.onState({ type: "pause" });
  }

  toggle() { (this.paused || this.ended) ? this.play() : this.pause(); return this.paused; }

  /** Jump to lesson time L (clamped to the part that exists). Keeps the play/pause state. */
  seek(L) {
    if (!this.started) return;
    const t = Math.max(0, Math.min(L, Math.max(0, this.readyEnd - 0.05)));
    this.stopAudio();
    this.ended = false;
    this.stalled = false;
    this.hold = t;
    this.offset = this.ac.currentTime - t;
    this.draw(t);
    this.onState({ type: "seek", L: t });
  }

  setVolume(v) { this.gain.gain.value = v; }
}
