// Read along: captions on the shelf player, and a transcript beside it that lights up each sentence as it's spoken.
// Both come from the video's lesson file (src/lessonfile.js: every sentence with its start and end time), so they
// work on every device with no AI, and look the same on every video that has a lesson file.
// Helps children still building reading fluency, and lets a class watch with the sound off.
import { CHAPTER_NAMES } from "./ui.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TINTS = ["a", "b", "c", "d", "e"];

/** Every sentence of a lesson file in order: {text, start, end, scene}. */
export function sentencesOf(rec) {
  const out = [];
  (rec && rec.scenes || []).forEach((s, k) => (s.sentences || []).forEach((x) => {
    if (x && x.text && x.end > x.start) out.push({ text: x.text, start: x.start, end: x.end, scene: k });
  }));
  return out;
}

/* ------------------------------------------------------------------ captions (WebVTT) */
const stamp = (t) => {
  const ms = Math.max(0, Math.round(t * 1000)), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
};
/** A sentence as caption pieces of at most two short lines, each shown for its share of the sentence's time. */
function pieces(x, maxChars = 84) {
  const words = x.text.split(/\s+/), out = [];
  let cur = [];
  for (const w of words) {
    if (cur.length && [...cur, w].join(" ").length > maxChars) { out.push(cur.join(" ")); cur = []; }
    cur.push(w);
  }
  if (cur.length) out.push(cur.join(" "));
  // a last piece of one or two words reads badly on its own: give it to the one before
  if (out.length > 1 && out[out.length - 1].split(" ").length <= 2) out.splice(-2, 2, `${out[out.length - 2]} ${out[out.length - 1]}`);
  const total = out.reduce((a, p) => a + p.length, 0);
  let t = x.start;
  return out.map((text) => { const from = t; t += (x.end - x.start) * (text.length / total); return { text, start: from, end: t }; });
}
/** A lesson file's captions, as WebVTT text. */
export function captionsVTT(rec) {
  const cues = sentencesOf(rec).flatMap((x) => pieces(x));
  return `WEBVTT\n\n${cues.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end + 0.15)}\n${c.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}`).join("\n\n")}\n`;
}

/* ------------------------------------------------------------------ the player: captions and transcript */
const PREFS = "ls-readalong";
const prefs = () => { try { return JSON.parse(localStorage.getItem(PREFS) || "null") || {}; } catch { return {}; } };
const savePrefs = (p) => { try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch {} };

export class ReadAlong {
  /** video: the <video>; panel: where the transcript goes; buttons: {captions, transcript} toggles;
   *  defaults: whether each is on before the person has chosen. */
  constructor(video, panel, buttons, defaults = { captions: true, transcript: true }) {
    Object.assign(this, { video, panel, buttons, defaults });
    this.lines = []; this.now = -1; this.url = null;
    video.addEventListener("timeupdate", () => this.follow());
    video.addEventListener("seeked", () => this.follow(true));
    panel.addEventListener("click", (e) => {
      const b = e.target.closest("[data-at]");
      if (!b) return;
      this.video.currentTime = +b.dataset.at + 0.01;
      this.video.play().catch(() => {});
    });
    buttons.captions.addEventListener("click", () => this.set("captions", !this.on("captions")));
    buttons.transcript.addEventListener("click", () => this.set("transcript", !this.on("transcript")));
  }
  on(what) { const p = prefs(); return what in p ? !!p[what] : !!this.defaults[what]; }
  set(what, value) { savePrefs({ ...prefs(), [what]: value }); this.apply(); }

  /** Show a video's lesson (or nothing, for a video without a lesson file). */
  load(rec) {
    this.clear();
    this.lines = sentencesOf(rec);
    if (!this.lines.length) return false;
    // captions: a track made from the lesson file (same page, so no download)
    this.url = URL.createObjectURL(new Blob([captionsVTT(rec)], { type: "text/vtt" }));
    const t = document.createElement("track");
    Object.assign(t, { kind: "captions", label: "English", srclang: "en", src: this.url });
    this.video.appendChild(t);
    this.track = t;
    // transcript: the sentences under their chapter names
    let html = "", scene = -1;
    this.lines.forEach((x, i) => {
      if (x.scene !== scene) {
        if (scene >= 0) html += "</ol>";
        scene = x.scene;
        html += `<h3 class="ra-ch tint-${TINTS[scene % TINTS.length]}">${esc(CHAPTER_NAMES[scene] || `Part ${scene + 1}`)}</h3><ol class="ra-list tint-${TINTS[scene % TINTS.length]}">`;
      }
      html += `<li><button type="button" class="ra-s" data-at="${x.start}" data-i="${i}">${esc(x.text)}</button></li>`;
    });
    this.panel.innerHTML = `<p class="ra-title">Read along <span>Tap a sentence to hear it again</span></p>${html}</ol>`;
    this.buttons.captions.hidden = false; this.buttons.transcript.hidden = false;
    this.apply();
    return true;
  }

  clear() {
    if (this.track) this.track.remove();
    if (this.url) URL.revokeObjectURL(this.url);
    this.track = null; this.url = null; this.lines = []; this.now = -1;
    this.panel.innerHTML = ""; this.panel.hidden = true;
    this.buttons.captions.hidden = true; this.buttons.transcript.hidden = true;
    this.video.closest(".watch-stage")?.classList.remove("with-ra");
  }

  /** Captions and transcript on or off, as chosen. */
  apply() {
    const cap = this.on("captions"), tr = this.on("transcript") && !!this.lines.length;
    if (this.track) {
      // the track's mode can only be set once the browser has added it
      const set = () => { if (this.track) this.track.track.mode = cap ? "showing" : "hidden"; };
      set(); this.track.addEventListener("load", set, { once: true });
    }
    this.buttons.captions.setAttribute("aria-pressed", String(cap));
    this.buttons.transcript.setAttribute("aria-pressed", String(tr));
    this.panel.hidden = !tr || this.paused;
    this.video.closest(".watch-stage")?.classList.toggle("with-ra", tr && !this.paused);
    if (tr) this.follow(true);
  }

  /** Hide the transcript while something else (the quick check) has the video's place. */
  pause(yes) { this.paused = yes; this.apply(); }

  /** Light up the sentence being spoken, and keep it in view inside the transcript. */
  follow(jump = false) {
    if (!this.lines.length) return;
    const t = this.video.currentTime;
    let i = -1;
    for (let k = 0; k < this.lines.length && this.lines[k].start <= t + 0.05; k++) i = k;
    if (i === this.now && !jump) return;
    this.now = i;
    this.panel.querySelectorAll(".ra-s").forEach((b) => {
      const k = +b.dataset.i;
      b.classList.toggle("now", k === i);
      b.classList.toggle("said", k < i);
      if (k === i) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
    });
    const cur = this.panel.querySelector(".ra-s.now");
    if (cur && !this.panel.hidden) {
      // scroll the transcript only (never the page): the sentence sits a third of the way down
      const top = cur.offsetTop - this.panel.clientHeight / 3;
      this.panel.scrollTo({ top, behavior: jump ? "auto" : "smooth" });
    }
  }
}
