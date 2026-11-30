// Player chrome: chapter-segmented scrubber, chapter list (also the build progress), keyboard shortcuts,
// captions, mute and full screen. The engine (player.js) knows nothing about this.
const $ = (id) => document.getElementById(id);
export const fmt = (s) => (s == null || !isFinite(s) ? "–:––" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);

export const CHAPTER_NAMES = ["Introduction", "Key ideas", "How it works", "What happens next", "Why it matters", "Say it back"];
const EST = 11;   // seconds per chapter shown before a chapter exists

const ICON = {
  play: "M8 5v14l11-7z", pause: "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z",
  replay: "M12 5V2L7 6l5 4V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z",
  vol: "M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z",
  mute: "M4 9v6h4l5 4V5L8 9H4zm15.6 3 2.1-2.1-1.4-1.4-2.1 2.1-2.1-2.1-1.4 1.4 2.1 2.1-2.1 2.1 1.4 1.4 2.1-2.1 2.1 2.1 1.4-1.4z",
  fs: "M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z",
  fsExit: "M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z",
};

export class PlayerUI {
  constructor() {
    this.player = null;
    this.chapters = [];
    this.L = 0; this.ready = 0; this.total = null;
    this.bind();
  }

  attach(player) { this.player = player; }

  /** New lesson: 6 empty chapters, nothing ready. */
  reset(topic) {
    this.chapters = CHAPTER_NAMES.map((name, i) => ({ k: i + 1, name, sub: "", start: null, end: null, state: "waiting" }));
    this.L = 0; this.ready = 0; this.total = null; this.cur = 0;
    $("buildingTopic").textContent = topic;
    $("buildingStep").textContent = "Planning the lesson…";
    const m = document.querySelector("#building .meter"); m.classList.add("indet"); m.firstElementChild.style.width = "";
    $("building").hidden = false; $("failed").hidden = true; $("hold").hidden = true; $("bigplay").hidden = true;
    $("pp").disabled = true; this.icon("pp", "pause");
    $("chapNow").textContent = ""; $("cur").textContent = "0:00"; $("dur").textContent = "–:––";
    this.renderChapters(); this.renderSegs(); this.update();
  }

  setStep(text) { $("buildingStep").textContent = text; }

  /** Preparation progress before playback starts (0..1): the meter turns from indeterminate to determinate. */
  setProgress(f) {
    const m = document.querySelector("#building .meter");
    m.classList.remove("indet");
    m.firstElementChild.style.width = `${Math.round(Math.max(0.04, Math.min(1, f)) * 100)}%`;
  }

  chapterState(k, state, extra = {}) {
    const c = this.chapters[k - 1];
    if (!c) return;
    Object.assign(c, extra, { state });
    this.renderChapters();
    this.renderSegs();
  }

  failed(why) {
    $("building").hidden = true; $("failed").hidden = false; $("failedWhy").textContent = why;
  }

  /* ------------------------------------------------------------ engine events */
  onState(ev) {
    switch (ev.type) {
      case "first_frame": $("building").hidden = true; $("pp").disabled = false; break;
      case "play": this.icon("pp", "pause"); $("pp").setAttribute("aria-label", "Pause"); $("bigplay").hidden = true; break;
      case "pause": this.icon("pp", "play"); $("pp").setAttribute("aria-label", "Play"); this.showBig("play"); break;
      case "end": this.icon("pp", "replay"); $("pp").setAttribute("aria-label", "Replay"); this.showBig("replay"); break;
      case "stall": $("hold").hidden = false; break;
      case "resume": case "seek": $("hold").hidden = true; if (ev.type === "seek" && !this.player.paused) $("bigplay").hidden = true; break;
      case "scene_added": this.chapterState(ev.k, "ready", { start: ev.start, end: ev.end }); break;
      case "scene": this.cur = ev.k; this.renderChapters(); $("chapNow").textContent = this.chapters[ev.k - 1].name; break;
      case "time": this.L = ev.L; this.ready = ev.ready; this.total = ev.total; this.update(); break;
    }
  }

  showBig(kind) { this.icon("bigplay", kind === "replay" ? "replay" : "play", "bigIcon"); $("bigplay").setAttribute("aria-label", kind === "replay" ? "Replay" : "Play"); $("bigplay").hidden = false; }

  icon(btn, name, pathId) { $(pathId || (btn === "pp" ? "ppIcon" : btn + "Icon")).setAttribute("d", ICON[name]); }

  /* ------------------------------------------------------------ scrubber */
  // Each chapter is a segment sized by its real length once it exists, by an estimate before.
  segLen(c) { return c.end != null ? c.end - c.start : EST; }
  totalLen() { return this.total || this.chapters.reduce((a, c) => a + this.segLen(c), 0); }

  renderSegs() {
    const segs = $("segs");
    segs.innerHTML = this.chapters.map((c) => `<div class="seg-c" style="flex-grow:${this.segLen(c).toFixed(2)}"><i class="ready"></i><i class="played"></i></div>`).join("");
    this.segEls = Array.from(segs.children);
  }

  update() {
    if (!this.segEls) return;
    let t = 0;
    this.chapters.forEach((c, i) => {
      const len = this.segLen(c), s = c.start != null ? c.start : t;
      const fr = (x) => Math.max(0, Math.min(1, (x - s) / len));
      this.segEls[i].firstChild.style.width = `${fr(this.ready) * 100}%`;
      this.segEls[i].lastChild.style.width = `${fr(this.L) * 100}%`;
      t = s + len;
    });
    const x = this.timeToX(this.L);
    $("head").style.left = `${x}px`;
    $("cur").textContent = fmt(this.L);
    $("dur").textContent = this.total ? fmt(this.total) : "–:––";
    const sc = $("scrub");
    sc.setAttribute("aria-valuenow", this.L.toFixed(1));
    sc.setAttribute("aria-valuemax", this.totalLen().toFixed(1));
    sc.setAttribute("aria-valuetext", `${fmt(this.L)} of ${this.total ? fmt(this.total) : "about " + fmt(this.totalLen())}`);
  }

  // lesson time <-> pixel on the track, chapter by chapter (segments have 3 px gaps)
  geometry() { const r = $("segs").getBoundingClientRect(); return { r, els: this.segEls.map((e) => e.getBoundingClientRect()) }; }

  timeToX(L) {
    const { r, els } = this.geometry();
    let t = 0;
    for (let i = 0; i < this.chapters.length; i++) {
      const c = this.chapters[i], len = this.segLen(c), s = c.start != null ? c.start : t;
      if (L <= s + len || i === this.chapters.length - 1) return els[i].left - r.left + 4 + Math.max(0, Math.min(1, (L - s) / len)) * els[i].width;
      t = s + len;
    }
    return 4;
  }

  xToTime(clientX) {
    const { els } = this.geometry();
    let t = 0;
    for (let i = 0; i < this.chapters.length; i++) {
      const c = this.chapters[i], len = this.segLen(c), s = c.start != null ? c.start : t;
      const e = els[i];
      if (clientX <= e.right + 1.5 || i === this.chapters.length - 1) return { t: s + Math.max(0, Math.min(1, (clientX - e.left) / e.width)) * len, i };
      t = s + len;
    }
    return { t: 0, i: 0 };
  }

  /* ------------------------------------------------------------ chapters list */
  renderChapters() {
    const ol = $("chapters");
    ol.innerHTML = this.chapters.map((c, i) => {
      const cls = c.state + (this.cur === c.k && c.state === "ready" ? " now" : "");
      const tm = c.start != null ? fmt(c.start) : "";
      const sub = c.state === "writing" ? "Writing…" : c.state === "waiting" ? "Coming up" : (c.sub || "");
      return `<li class="${cls}"><button type="button" data-i="${i}" ${c.state !== "ready" ? "disabled" : ""} aria-label="${c.name}${tm ? ", starts at " + tm : ""}">
        <span class="st" aria-hidden="true"></span><span><span class="nm">${c.name}</span><span class="sub">${sub}</span></span><span class="tm">${tm}</span></button></li>`;
    }).join("");
  }

  /* ------------------------------------------------------------ input */
  bind() {
    const P = () => this.player;
    $("pp").onclick = () => P() && P().toggle();
    $("bigplay").onclick = () => P() && P().play();
    $("stage").addEventListener("click", (e) => { if (P() && P().started && !e.target.closest("button")) P().toggle(); });
    $("chapters").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-i]");
      if (!b || !P()) return;
      const c = this.chapters[+b.dataset.i];
      if (c.start != null) P().seek(c.start + 0.01);
    });
    $("cc").onclick = () => {
      const on = $("cc").getAttribute("aria-pressed") !== "true";
      $("cc").setAttribute("aria-pressed", on); $("player").classList.toggle("no-cc", !on);
    };
    let muted = false;
    $("mute").onclick = () => {
      muted = !muted; P() && P().setVolume(muted ? 0 : 1);
      this.icon("mute", muted ? "mute" : "vol"); $("mute").setAttribute("aria-label", muted ? "Unmute" : "Mute");
    };
    $("fs").onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen(); else $("player").requestFullscreen && $("player").requestFullscreen();
    };
    document.addEventListener("fullscreenchange", () => {
      const fs = !!document.fullscreenElement;
      this.icon("fs", fs ? "fsExit" : "fs"); $("fs").setAttribute("aria-label", fs ? "Exit full screen" : "Full screen");
    });

    // scrubber: hover tooltip, drag to seek (only inside the part that exists)
    const sc = $("scrub"), tip = $("tip");
    const showTip = (clientX) => {
      const { t, i } = this.xToTime(clientX);
      const r = sc.getBoundingClientRect();
      tip.hidden = false;
      tip.style.left = `${Math.max(60, Math.min(r.width - 60, clientX - r.left))}px`;
      $("tipTime").textContent = fmt(t);
      $("tipName").textContent = this.chapters[i].state === "ready" ? this.chapters[i].name : `${this.chapters[i].name} (not ready yet)`;
      return t;
    };
    let dragging = false;
    sc.addEventListener("pointermove", (e) => { const t = showTip(e.clientX); if (dragging && P()) P().seek(t); });
    sc.addEventListener("pointerleave", () => { if (!dragging) tip.hidden = true; });
    sc.addEventListener("pointerdown", (e) => {
      if (!P() || !P().started) return;
      dragging = true; sc.classList.add("drag"); sc.setPointerCapture(e.pointerId);
      P().seek(showTip(e.clientX));
    });
    const end = () => { dragging = false; sc.classList.remove("drag"); tip.hidden = true; };
    sc.addEventListener("pointerup", end);
    sc.addEventListener("pointercancel", end);

    // keyboard: like every web video player
    document.addEventListener("keydown", (e) => {
      if (!P() || !P().started || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target.closest("input, textarea, select")) return;
      const k = e.key.toLowerCase();
      const onScrub = e.target === sc;
      if (k === " " || k === "k") { if (e.target.closest("button") && k === " ") return; e.preventDefault(); P().toggle(); }
      else if (k === "arrowleft" || k === "j") { e.preventDefault(); P().seek(P().now() - (onScrub || k === "j" ? 5 : 5)); }
      else if (k === "arrowright" || k === "l") { e.preventDefault(); P().seek(P().now() + 5); }
      else if (k === "home") { e.preventDefault(); P().seek(0); }
      else if (k === "c") $("cc").click();
      else if (k === "m") $("mute").click();
      else if (k === "f") $("fs").click();
    });
  }
}
