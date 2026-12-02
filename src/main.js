// Liberty Shorts: everything runs in this tab. Planner (WebLLM, GPU) + voice (Kokoro, GPU) + the design lab's blocks.
import { BLOCKS } from "../../design-lab/src/hf/blocks/index.js";
import { BLOCK_META } from "../../design-lab/src/core/catalog.js";
import * as EXTRA from "./blocks-extra.js";
import { Planner, errText } from "./planner.js";
import { Voice, VOICES } from "./voice.js";
import { Player } from "./player.js";
import { PlayerUI } from "./ui.js";
import { makeLesson, EST } from "./lesson.js";
import { exportMP4, Exporter } from "./export.js";
import { asset, STUDIO, BUILD } from "./paths.js";
import { loadWords } from "./words.js";
import { WaitingRoom } from "./wait.js";
import { checkText } from "./safety.js";
import { buildOwnLesson, THEMES } from "./own.js";
import { workedExample } from "./maths.js";
import { canCreate, isHandheld } from "./device.js";
import { openStore } from "./store.js";
import { Shelves, PublishPanel } from "./shelf.js";
import { Account } from "./account.js";
import { Coverage } from "./coverage.js";
import { UploadDialog } from "./upload.js";
import { lessonRecord } from "./lessonfile.js";

// the design lab's blocks win; app-side blocks fill only the ids it hasn't built yet
for (const [id, fn] of Object.entries(EXTRA)) if (!BLOCKS[id]) BLOCKS[id] = fn;
// three_object draws with WebGL: the MP4 rasterizer (DOM -> SVG image) cannot capture a canvas, so it is left out
const AVAILABLE = Object.keys(BLOCKS).filter((b) => BLOCK_META[b] && b !== "three_object");

const $ = (id) => document.getElementById(id);
const IDEAS = ["Why volcanoes erupt", "How rainbows form", "What fractions are", "How bees make honey",
  "Why we have day and night", "What makes thunder"];
const logLines = [];
const log = (m) => { logLines.push(m); $("log").textContent = logLines.join("\n"); console.log("[lesson]", m); };
window.__app = { log: logLines, exportMP4, Exporter };   // for the export tests (tests/flip_check.py, tests/export_bench.py)

let planner, voice, player, busy = false, lastVideo = null, lastTopic = "";
let store, shelves, publish, account, coverage, pep = { subjects: [] }, forShelf = null;   // forShelf: {topic, shelf_id, subject_id, request_id, replaces, replacesTitle, grade}
const handheld = isHandheld();
const able = canCreate();
// Videos are made only on the studio page (…/studio), on a computer, by a signed-in teacher (role teacher or super:
// src/account.js). The main page is the shelves, for everyone.
let teacher = false;
const maker = () => STUDIO && !handheld && teacher;
const ui = new PlayerUI();
const wait = new WaitingRoom();
window.__app.wait = wait;
const progress = { brain: 0, voice: 0, brainDone: false, voiceDone: false };

/* ------------------------------------------------------------------ readiness */
/* ------------------------------------------------------------------ how the lesson is written */
// "auto": the writer does everything; "notes": the person's notes; "own": the person writes it (no writer at all)
const store$ = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const how = () => document.querySelector("input[name=how]:checked").value;
const needWriter = () => how() !== "own";

function renderReadiness() {
  // "I'll write it" needs only the voice: the writer isn't loaded unless another way is chosen
  const done = progress.voiceDone && (!needWriter() || progress.brainDone);
  // the lesson writer is ~12x the size of the voice, so weight the bar by bytes
  const frac = done ? 1 : needWriter() ? (progress.brain * 0.93 + progress.voice * 0.07) : progress.voice;
  $("readyBar").style.width = `${Math.round(frac * 100)}%`;
  $("readyPct").textContent = done ? "" : `${Math.round(frac * 100)}%`;
  $("readiness").classList.toggle("done", done);
  $("go").disabled = !done || busy;
  $("hear").disabled = !progress.voiceDone;
  $("go").querySelector(".go-label").textContent = done ? (busy ? "Making…" : "Make my video") : "Getting ready…";
  document.querySelectorAll(".panel-make").forEach((b) => { b.disabled = !done || busy; b.textContent = $("go").querySelector(".go-label").textContent; });
}

// The maker starts (and downloads/loads the models) only when the student opens it, on a computer that can make videos.
let makerStarted = false;
async function startMaker() {
  if (makerStarted) return;
  makerStarted = true;
  IDEAS.forEach((t) => {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = t;
    b.onclick = () => { $("topic").value = t; $("topic").focus(); forShelf = null; $("forRequest").hidden = true; };
    $("ideas").appendChild(b);
  });
  Object.entries(VOICES).forEach(([id, name], i) => {
    $("voices").insertAdjacentHTML("beforeend",
      `<label><input type="radio" name="voice" value="${id}" ${i === 0 ? "checked" : ""}><span>${name}</span></label>`);
  });
  setupHow();
  renderReadiness();
  const why = (!able.ok && able.why) || (!(await navigator.gpu.requestAdapter()) && "No graphics chip was found that WebGPU can use.");
  if (why) {
    $("unsupported").hidden = false; $("unsupportedWhy").textContent = why;
    $("readiness").hidden = true;
    return;
  }
  await loadWords(asset("words.txt"));
  log(`blocks available: ${AVAILABLE.join(", ")}`);
  planner = new Planner(AVAILABLE);
  voice = new Voice();

  // Ask the browser to keep the downloaded models (2.4 GB) permanently, so they aren't evicted when space runs low.
  // Chrome/Edge grant this silently for installed apps and often-visited sites; it's a no-op where unsupported.
  navigator.storage?.persist?.().then((ok) => log(`permanent storage: ${ok ? "granted" : "not granted (models may be cleared if the disk fills up)"}`)).catch(() => {});

  // One thing at a time on the graphics chip: the voice (small, ~10 s) first, then the lesson writer. Loading both
  // at once, then hammering the chip for minutes, coincided with whole-laptop crashes on an Iris Xe test machine.
  const tv = performance.now();
  const files = {};
  // WebGPU: ~1x real time on an Iris Xe laptop; WASM (q8, 4 threads) measured ~4x slower than real time
  const device = (await navigator.gpu.requestAdapter()) ? "webgpu" : "wasm";
  const voiceReady = voice.load({ device, dtype: device === "webgpu" ? "fp32" : "q8", voice: "af_heart", onProgress: (p) => {
    if (p.file && p.total) files[p.file] = [p.loaded || 0, p.total];
    const v = Object.values(files), got = v.reduce((a, x) => a + x[0], 0), all = v.reduce((a, x) => a + x[1], 0);
    if (all) { progress.voice = got / all; renderReadiness(); }
  } }).then((info) => {
    progress.voiceDone = true; renderReadiness();
    log(`voice ready in ${((performance.now() - tv) / 1000).toFixed(1)} s (warm-up ${info.warm_ms} ms)`);
  }).catch((e) => { $("readyText").textContent = "The voice couldn't start (" + errText(e) + "). Reload the page to try again."; log("voice error: " + errText(e)); });
  await voiceReady.catch(() => {});
  if (needWriter()) startWriter();
  else log("lesson writer not loaded: \"I'll write it\" doesn't need it");
}

// The lesson writer (1-2.4 GB on the graphics chip) loads only when a way of writing that needs it is chosen.
let writerStarted = false;
function startWriter() {
  if (writerStarted || !planner) return;
  writerStarted = true;
  const tb = performance.now();
  let cached = true;
  planner.load((p) => {
    if (p.progress < 1 && /Fetching/i.test(p.text || "")) cached = false;
    progress.brain = p.progress || 0; renderReadiness();
    if (cached && p.progress < 1) $("readyText").textContent = "Starting up…";
  }).then(() => {
    progress.brainDone = true; renderReadiness();
    log(`lesson writer ready in ${((performance.now() - tb) / 1000).toFixed(1)} s (${planner.model})`);
    (planner.startLog || []).forEach((n) => log(n));
  }).catch((e) => { $("readyText").textContent = "The lesson writer couldn't start (" + errText(e) + "). Close other tabs using Liberty Shorts and reload the page."; (planner.startLog || []).forEach((n) => log(n)); log("brain error: " + errText(e)); });
}

/** The "I'll write it" form as plain values. */
function ownForm(topic) {
  const t = [...document.querySelectorAll("#oTerms input")].map((i) => i.value);
  return {
    topic, title: $("oTitle").value, opening: $("oOpening").value,
    terms: [0, 2, 4].map((i) => ({ word: t[i], meaning: t[i + 1] })),
    steps: $("oSteps").value, example: $("oExample").value,
    hookKind: document.querySelector("input[name=oHook]:checked").value, mistake: $("oMistake").value, truth: $("oTruth").value, life: $("oLife").value,
    keyIdea: $("oKey").value, question: $("oQuestion").value, answer: $("oAnswer").value,
    useMaths: !$("oMathsRow").hidden && $("oMaths").checked, theme: $("theme").value,
  };
}

function setupHow() {
  Object.entries(THEMES).forEach(([id, name]) => $("theme").insertAdjacentHTML("beforeend", `<option value="${id}">${name}</option>`));
  $("theme").value = store$.get("ls-theme", "auto");
  $("theme").onchange = () => store$.set("ls-theme", $("theme").value);
  $("topicPics").checked = store$.get("ls-topic-pics", "1") === "1";
  $("topicPics").onchange = () => store$.set("ls-topic-pics", $("topicPics").checked ? "1" : "0");
  const saved = store$.get("ls-how", "auto");
  const r = document.querySelector(`input[name=how][value="${saved}"]`); if (r) r.checked = true;
  const show = () => {
    const m = how();
    $("notesPanel").hidden = m !== "notes"; $("ownPanel").hidden = m !== "own";
    $("ideasRow").hidden = m !== "auto";   // topic ideas only help when the app writes the lesson
    store$.set("ls-how", m);
    if (needWriter()) startWriter();
    renderReadiness();
  };
  document.querySelectorAll("input[name=how]").forEach((x) => x.addEventListener("change", show));
  document.querySelectorAll("input[name=oHook]").forEach((x) => x.addEventListener("change", () => {
    const mistake = document.querySelector("input[name=oHook]:checked").value === "mistake";
    $("oMistakeRow").hidden = !mistake; $("oLife").hidden = mistake;
  }));
  const maths = () => {
    $("oMathsRow").hidden = !workedExample($("topic").value || "");
    const on = !$("oMathsRow").hidden && $("oMaths").checked;
    document.querySelectorAll("[data-nomaths]").forEach((e) => { e.hidden = on; });
    $("oMathsNote").hidden = !on; $("oMathsFinish").hidden = !on;
    ticks();
  };
  $("topic").addEventListener("input", maths); $("oMaths").addEventListener("change", maths);
  // drafts are kept in this browser, so a half-written lesson survives a reload
  const fields = ["myNotes", "oTitle", "oOpening", "oSteps", "oExample", "oMistake", "oTruth", "oLife", "oKey", "oQuestion", "oAnswer"];
  const terms = [...document.querySelectorAll("#oTerms input")];
  try {
    const d = JSON.parse(store$.get("ls-draft", "{}"));
    fields.forEach((id) => { if (d[id]) $(id).value = d[id]; });
    terms.forEach((el, i) => { if (d.terms && d.terms[i]) el.value = d.terms[i]; });
  } catch {}
  const save = () => store$.set("ls-draft", JSON.stringify({ ...Object.fromEntries(fields.map((id) => [id, $(id).value])), terms: terms.map((e) => e.value) }));
  [...fields.map((id) => $(id)), ...terms].forEach((el) => el.addEventListener("input", save));
  $("ownPanel").addEventListener("submit", (e) => e.preventDefault());

  // the form's three tabs: Start, Explain, Finish (Back / Next, and a tick on each tab that's filled in)
  const TABS = ["start", "explain", "finish"];
  document.querySelectorAll(".own-tabs [data-tab]").forEach((b) => b.addEventListener("click", () => openTab(b.dataset.tab)));
  $("oBack").addEventListener("click", () => openTab(TABS[Math.max(0, TABS.indexOf(currentTab()) - 1)]));
  $("oNext").addEventListener("click", () => openTab(TABS[Math.min(2, TABS.indexOf(currentTab()) + 1)]));
  $("ownPanel").addEventListener("input", ticks);
  $("ownPanel").addEventListener("change", ticks);
  openTab("start");
  show(); maths();
}

const currentTab = () => (document.querySelector(".own-tabs [aria-selected=true]") || {}).dataset?.tab || "start";
function openTab(name) {
  document.querySelectorAll(".own-tabs [data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  document.querySelectorAll(".own-step").forEach((el) => { el.hidden = el.dataset.step !== name; });
  $("oBack").hidden = name === "start";
  $("oNext").hidden = name === "finish";
}
/** Open the tab holding a form field and put the cursor in it (used when the form has a problem). */
function openField(id) {
  if (!id) return;
  if (id === "topic") { $("topic").focus(); return; }
  const el = $(id), step = el && el.closest(".own-step");
  if (step) openTab(step.dataset.step);
  (id === "oTerms" ? el.querySelector("input") : el)?.focus();
}
/** A tick on each tab once its part is filled in (only a guide: the full check runs on Make). */
function ticks() {
  const v = (id) => $(id).value.trim(), lines = (id) => v(id).split(/\n+/).filter((x) => x.trim()).length;
  const t = [...document.querySelectorAll("#oTerms input")].map((e) => e.value.trim());
  const pairs = [0, 2, 4].filter((i) => t[i] && t[i + 1]).length;
  const maths = !$("oMathsRow").hidden && $("oMaths").checked;
  const mistake = document.querySelector("input[name=oHook]:checked").value === "mistake";
  const done = {
    start: !!v("oOpening") && pairs >= 2,
    explain: maths || (lines("oSteps") >= 3 && lines("oExample") >= 3 && (mistake ? !!(v("oMistake") && v("oTruth")) : lines("oLife") >= 2)),
    finish: maths && !v("oQuestion") ? true : !!(v("oKey") && v("oQuestion")),
  };
  document.querySelectorAll(".own-tabs [data-tab]").forEach((b) => b.classList.toggle("done", done[b.dataset.tab]));
}

/* ------------------------------------------------------------------ voice preview */
const previews = {};
$("hear").addEventListener("click", async () => {
  const id = document.querySelector("input[name=voice]:checked").value;
  $("hear").disabled = true;
  try {
    if (!previews[id]) previews[id] = await voice.say("Hi! I'll be your narrator. Let's learn something amazing.", id);
    const a = previews[id];
    const ac = (player && player.ac) || (window.__previewAC ||= new AudioContext());
    const b = ac.createBuffer(1, a.samples.length, a.rate);
    b.copyToChannel(a.samples, 0);
    const src = ac.createBufferSource(); src.buffer = b; src.connect(ac.destination); src.start();
  } finally { $("hear").disabled = false; }
});

/* ------------------------------------------------------------------ make a lesson */
async function make(topic) {
  if (busy) return;
  const mode = how();
  let own = null, myNotes = "";
  $("ownErr").textContent = "";
  if (mode === "own") {
    own = buildOwnLesson(ownForm(topic));
    if (own.problems.length) { $("ownErr").textContent = own.problems[0]; openField(own.field); return; }
  } else if (mode === "notes") {
    myNotes = $("myNotes").value.trim();
    if (myNotes.length < 40) { showTopicProblem("Paste your notes in the box first (at least a few lines).", "Your notes are missing."); $("myNotes").focus(); return; }
  }
  busy = true; lastVideo = null; lastTopic = topic;
  // a request from the shelf: keep its shelf and subject; it fulfils the request only if the topic wasn't changed
  const ctx = forShelf ? { shelf_id: forShelf.shelf_id, subject_id: forShelf.subject_id,
    request_id: forShelf.topic.toLowerCase() === topic.toLowerCase() ? forShelf.request_id : null,
    replaces: forShelf.replaces || null, replacesTitle: forShelf.replacesTitle || "", grade: forShelf.grade || null } : {};
  publish.reset(ctx);
  // the form's content is now this video's: empty the form for the next one (it comes back if making fails)
  const typed = formSnapshot();
  // saved with the video (its lesson file), so the teacher can reopen it later ("Edit" on the shelf)
  const savedForm = { boxes: typed.boxes, terms: typed.terms, maths: typed.maths, hook: typed.hook, how: mode, theme: $("theme").value };
  clearForm();
  renderReadiness();
  document.body.classList.add("has-lesson");
  // the lesson takes the page while it's made (the form comes back with "Make another video")
  $("composer").hidden = true; $("readyBanner").hidden = true;
  $("lesson").hidden = false; $("again").hidden = true;
  $("lessonTitle").textContent = topic;
  $("dl").disabled = true; $("dlLabel").textContent = "Download video"; $("dlBar").style.width = "0%";
  $("dlState").textContent = "It will be ready to download when the lesson is finished.";
  if (!player) { player = new Player($("stage"), { onState: (ev) => onState(ev) }); ui.attach(player); }
  else player.reset();
  ui.reset(topic);
  $("player").hidden = true; $("yourGuess").hidden = true;
  wait.open(topic, () => { wait.close(); $("player").hidden = false; player.start(); $("player").focus({ preventScroll: true }); });
  window.scrollTo({ top: 0 });
  const voiceId = document.querySelector("input[name=voice]:checked").value;
  const t0 = performance.now();
  log(`--- "${topic}" (voice ${voiceId})`);

  // Time estimate and safe start. Writing then voicing run one after the other; playback may start once the voiced
  // part ahead covers the time to voice the rest (plus a margin), like a video stream's buffer.
  const st = { phase: "notes", tokens: 0, sentences: EST.sentences, voicedSent: 0, sentMs: 0, sentAudio: 0, ready: false };
  const perSentence = () => (st.voicedSent ? st.sentMs / st.voicedSent / 1000 : 2.6);
  const audioPerSentence = () => (st.voicedSent ? st.sentAudio / st.voicedSent : EST.sentenceS);
  const needAhead = () => (st.sentences - st.voicedSent) * perSentence() * 1.2 + 2;
  const voiceToStart = () => {   // seconds of voicing until the safe-start rule holds
    const x = Math.max(0, (needAhead() - player.readyEnd) / (audioPerSentence() + perSentence() * 1.2));
    return Math.ceil(x) * perSentence() + 1;
  };
  const updateETA = () => {
    const tps = planner.tps || 6;
    let left;
    if (st.phase === "notes") left = Math.max(0, EST.notesTokens - st.tokens) / tps + EST.lessonTokens / tps + 4 + voiceToStart();
    else if (st.phase === "script") left = Math.max(0, EST.lessonTokens - st.tokens) / tps + 2 + voiceToStart();
    else left = voiceToStart();
    wait.setETA(left);
    const f = st.phase === "notes" ? 0.03 + 0.17 * Math.min(1, st.tokens / EST.notesTokens)
      : st.phase === "script" ? 0.2 + 0.4 * Math.min(1, st.tokens / EST.lessonTokens)
      : 0.6 + 0.4 * Math.min(1, 1 - left / Math.max(1, voiceToStart() + st.voicedSent * perSentence()));
    wait.setProgress(f);
    ui.setProgress(f);
  };
  const startWhenSafe = (all) => {
    if (st.ready) return;
    if (all || (st.phase === "voice" && player.readyEnd >= needAhead())) {
      log(`ready to watch: ${player.readyEnd.toFixed(1)} s voiced, ~${needAhead().toFixed(1)} s of voicing left (${perSentence().toFixed(1)} s/sentence)`);
      st.ready = true;
      wait.ready();   // the student presses Watch when they like (a game isn't yanked away mid-move)
    }
  };
  updateETA();
  // The MP4 is made while the voice records: each scene goes to the exporter as soon as it is voiced. If that fails,
  // the whole video is exported at the end instead, the old way, so a lesson never loses its video.
  const showDl = (f, early) => {
    $("dlBar").style.width = `${Math.round(f * 100)}%`;
    $("dlState").textContent = `${early ? "Making the video file while the voice records…" : "Making the video file…"} ${Math.round(f * 100)}%`;
  };
  let exporter = null, exportChain = Promise.resolve(), exportBroken = null, voicedSeconds = 0;
  const expectedSeconds = () => voicedSeconds + Math.max(0, st.sentences - st.voicedSent) * (audioPerSentence() + 0.4);
  const exportScene = (scene) => {
    voicedSeconds += scene.duration;
    exporter ||= new Exporter({ onProgress: (f) => showDl(f, true) });
    exportChain = exportChain.then(() => (exportBroken ? null : exporter.add(scene, expectedSeconds())))
      .catch((e) => { exportBroken = e; log("early export stopped, will export at the end: " + errText(e)); });
  };
  let lastStep = null;
  planner.onWork = (step) => {
    wait.alive(step);
    if (step !== lastStep) { lastStep = step; log(`${((performance.now() - t0) / 1000).toFixed(1)} s  step: ${step}`); }
  };
  try {
    const lesson = await makeLesson({
      topic, planner, voice, voiceId, mode, myNotes, own, theme: $("theme").value, pictures: $("topicPics").checked,
      hooks: {
        onLog: log,
        onPhase: (phase, info) => {
          st.phase = phase; st.tokens = 0; wait.setPhase(phase);
          if (info && info.sentences) st.sentences = info.sentences;
          ui.setStep({ notes: "Reading up on your topic…", script: "Writing the lesson…", voice: "Recording the voice…" }[phase]);
          updateETA();
        },
        onTokens: (phase, n) => { st.tokens = n; if (n % 8 === 0) updateETA(); },
        onNotes: (notes) => wait.setNotes(notes),
        onPlan: (plan) => { $("lessonTitle").textContent = plan.title; },
        onChapter: (k, state, extra) => ui.chapterState(k, state, extra),
        onSentence: (s) => { wait.alive("voice"); st.voicedSent++; st.sentMs += s.ms; st.sentAudio += s.audio_s; updateETA(); },
        onScene: (scene, done) => { done(player.add(scene)); startWhenSafe(scene.k === 6); exportScene(scene); },
      },
    });
    window.__app.lesson = lesson;
    log(`lesson planned and voiced in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    $("dlState").textContent = "Finishing the video file…";
    const tv = performance.now();
    await exportChain;
    let v = null;
    if (exporter && !exportBroken) {
      try { v = await exporter.finish(); } catch (e) { log("early export couldn't finish, exporting again: " + errText(e)); }
    }
    if (!v) { exporter && exporter.abort(); v = await exportMP4(lesson, { onProgress: (f) => showDl(f, false) }); }
    log(`video file finished ${((performance.now() - tv) / 1000).toFixed(1)} s after the voice${v.parts ? `; time per part (ms): ${JSON.stringify(v.parts)}, ${v.drawn} of ${v.frames} frames drawn` : ""}`);
    const slug = (lesson.outline.title || topic).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "lesson";
    lastVideo = { ...v, name: slug };
    window.__app.video = { ms: v.ms, size: v.blob.size, seconds: v.seconds, video: v.video, audio: v.audio, frames: v.frames, drawn: v.drawn, renderMs: v.renderMs };
    log(`MP4 ready: ${(v.blob.size / 1e6).toFixed(1)} MB, ${v.seconds.toFixed(1)} s of video, made in ${(v.ms / 1000).toFixed(1)} s (${v.video}, ${v.audio})`);
    log(`video ready ${((performance.now() - t0) / 1000).toFixed(1)} s after pressing the button`);
    $("dl").disabled = false; $("dlLabel").textContent = `Download video · ${(v.blob.size / 1e6).toFixed(1)} MB`;
    $("dlState").textContent = "Your video is ready.";
    let record = null;
    try { record = lessonRecord(lesson, { mode, form: savedForm, seconds: v.seconds }); }
    catch (e) { log("lesson file not made: " + errText(e)); }   // the video goes on the shelf without it
    window.__app.record = record;
    publish.ready(v, lesson, record);
    // say so where it can't be missed: a banner at the top of the lesson, and the tab's title
    $("readyBanner").hidden = false;
    $("readyDl").textContent = `Download · ${(v.blob.size / 1e6).toFixed(1)} MB`;
    document.title = `✓ Video ready · ${document.title.replace(/^✓ Video ready · /, "")}`;
    $("readyBanner").scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (err) {
    console.error(err);
    if (exporter) exporter.abort();
    log("error: " + (err && err.stack || errText(err)) + (err && err.details ? "\n  unverified: " + err.details.join("\n  ") : ""));
    wait.close(); $("player").hidden = false;
    const gpuLost = /device was lost|already been disposed/i.test(errText(err));
    ui.failed(err && err.message === "UNSAFE" ? err.reason
      : err && err.message === "UNVERIFIED"
      ? "I couldn't make a lesson I'm sure is completely correct, so I didn't make the video. Try again, or word your topic a little differently."
      : gpuLost
        ? "This computer ran out of graphics memory. Close other tabs and apps, then reload the page and try again."
        : `${errText(err)}. Try again, or try a different topic.`);
    $("dlState").textContent = "No video this time.";
    restoreForm(typed);   // nothing was made: what was typed comes back, to fix or try again
  } finally {
    busy = false; renderReadiness(); $("again").hidden = false;
    $("again").textContent = lastVideo ? "Make another video" : "Back to the form";
  }
}

function onState(ev) {
  ui.onState(ev);
  if (ev.type === "end" && wait.guess) {
    $("yourGuess").textContent = `Your guess before the video: “${wait.guess}”. Was it right?`;
    $("yourGuess").hidden = false;
  }
  if (ev.type === "end") { log(`played to the end: ${ev.length.toFixed(1)} s, ${ev.stalls} stalls`); window.__app.played = ev; }
}

$("ask").addEventListener("submit", (e) => {
  e.preventDefault();
  const topic = $("topic").value.trim();
  if (!topic) { $("topic").focus(); return; }
  const rule = checkText(topic, "topic");   // before anything starts: the student sees why straight away
  if (!rule.ok) { showTopicProblem(rule.reason); return; }
  make(topic);
});
function showTopicProblem(text, heading = "Let's try another topic.") {
  $("unsupported").hidden = false;
  $("unsupported").innerHTML = `<b>${heading}</b> ${text.replace(/^Let's pick a different topic\. /, "")}`;
  $("topic").focus();
}
$("topic").addEventListener("input", () => { if (/Let's try another topic|Your notes are missing|The topic is missing/.test($("unsupported").textContent)) $("unsupported").hidden = true; });
$("retry").addEventListener("click", () => lastTopic && make(lastTopic));
const FORM_BOXES = ["topic", "myNotes", "oTitle", "oOpening", "oSteps", "oExample", "oMistake", "oTruth", "oLife", "oKey", "oQuestion", "oAnswer"];
/** Everything typed in the form (all three ways of writing), to put back if making a video fails. */
function formSnapshot() {
  return { boxes: Object.fromEntries(FORM_BOXES.map((id) => [id, $(id).value])), terms: [...document.querySelectorAll("#oTerms input")].map((i) => i.value),
    maths: $("oMaths").checked, hook: document.querySelector("input[name=oHook]:checked").value, forShelf,
    forRequest: $("forRequest").hidden ? null : $("forRequest").textContent };
}
function restoreForm(s) {
  if (!s) return;
  FORM_BOXES.forEach((id) => { $(id).value = s.boxes[id] || ""; });
  document.querySelectorAll("#oTerms input").forEach((i, k) => { i.value = s.terms[k] || ""; });
  $("oMaths").checked = s.maths;
  const hook = document.querySelector(`input[name=oHook][value="${s.hook}"]`); if (hook) { hook.checked = true; hook.dispatchEvent(new Event("change")); }
  forShelf = s.forShelf;
  if (s.forRequest) { $("forRequest").textContent = s.forRequest; $("forRequest").hidden = false; }
  $("myNotes").dispatchEvent(new Event("input"));   // saves it as the draft again
  $("topic").dispatchEvent(new Event("input"));
}
/** Empty every box of the form (topic, notes, "I'll write it") and forget the saved draft. Pictures, narrator and
 *  the way of writing stay as chosen. */
function clearForm() {
  FORM_BOXES.forEach((id) => { $(id).value = ""; });
  document.querySelectorAll("#oTerms input").forEach((i) => { i.value = ""; });
  $("oMaths").checked = false;
  const hook = document.querySelector('input[name=oHook][value="mistake"]'); hook.checked = true; hook.dispatchEvent(new Event("change"));
  $("ownErr").textContent = ""; $("unsupported").hidden = true;
  forShelf = null; $("forRequest").hidden = true;
  store$.set("ls-draft", "{}");
  $("topic").dispatchEvent(new Event("input"));   // re-checks the maths option and the tabs' ticks
  openTab("start");
}
// "Make another video" (the form was emptied when Make was pressed) or, after a failure, "Back to the form" (what was
// typed was put back, to fix and try again)
$("again").addEventListener("click", () => {
  if (player) player.pause();
  $("lesson").hidden = true; $("composer").hidden = false; document.body.classList.remove("has-lesson");
  document.title = document.title.replace(/^✓ Video ready · /, "");
  window.scrollTo({ top: 0 }); $("topic").focus();
});
$("readyDl").addEventListener("click", () => $("dl").click());
$("readyShelf").addEventListener("click", () => { $("publish").scrollIntoView({ behavior: "smooth", block: "center" }); $("pubTitle").focus({ preventScroll: true }); });

$("dl").addEventListener("click", () => {
  if (!lastVideo) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(lastVideo.blob);
  a.download = `${lastVideo.name}.mp4`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
});

/* ------------------------------------------------------------------ pages
   #/shelves, #/shelf/<id>, #/watch/<video id> (a link to one video): everyone · #/make: the studio, signed-in teachers on a computer
   #/signin, #/signup, #/help: anyone · #/profile: signed in · #/requests, #/pep: teachers · #/admin: the site owner */
const ACCOUNT_PAGES = ["signin", "signup", "help", "profile", "requests", "pep", "admin"];
function route() {
  const h = location.hash || "";
  const m = h.match(/^#\/shelf\/(.+)$/), a = h.match(/^#\/([a-z]+)$/), w = h.match(/^#\/watch\/(.+)$/);
  let page = w ? "watch" : m ? "shelf" : h === "#/shelves" ? "shelves" : h === "#/make" ? "make" : a && ACCOUNT_PAGES.includes(a[1]) ? a[1] : null;
  // the studio on a computer without teacher rights: only the account pages (nothing else loads)
  if (STUDIO && !handheld && !teacher && !["signin", "signup", "help", "profile"].includes(page)) page = account.signedIn ? "profile" : "signin";
  // (the PEP topics page also works on a computer with no shared shelf, where the person at it is the teacher)
  if ((["profile", "requests", "admin"].includes(page) || (page === "pep" && store.mode === "shared")) && !account.signedIn) page = "signin";
  if (((page === "requests" || page === "pep") && !account.isTeacher) || (page === "admin" && !account.isSuper)) page = "profile";
  if ((page === "signin" || page === "signup") && account.signedIn) page = "profile";
  if (!page || (page === "make" && !maker())) page = maker() ? "make" : "shelf";
  const acct = ACCOUNT_PAGES.includes(page);
  $("makeView").hidden = page !== "make"; $("shelfView").hidden = page !== "shelf" && page !== "shelves" && page !== "watch"; $("accountView").hidden = !acct;
  const tab = { make: "navMake", shelf: "navShelf", shelves: "navShelf", watch: "navShelf", requests: "navRequests", pep: "navPep", admin: "navAdmin", profile: "navProfile" }[page];
  ["navMake", "navShelf", "navRequests", "navPep", "navAdmin", "navProfile"].forEach((id) => $(id).removeAttribute("aria-current"));
  if (tab) $(tab).setAttribute("aria-current", "page");
  $("userMenu").open = false;
  const title = { make: "Make a video", shelf: "Shelves", shelves: "Shelves", watch: "Shelves", signin: "Teacher sign-in", signup: "Ask for a teacher account",
    help: "Trouble signing in", profile: "Profile", requests: "Requests", pep: "PEP topics", admin: "Admin" }[page];
  document.title = `${title}${STUDIO ? " · Studio" : ""} · Liberty Shorts`;
  if (page === "make") { startMaker(); return; }
  if (page === "pep") coverage.show($("accountView"));
  else if (acct) account.show(page);
  else if (page === "shelves") shelves.showList();
  else if (page === "watch") shelves.openVideo(decodeURIComponent(w[1]));
  else shelves.showShelf(m ? decodeURIComponent(m[1]) : "pep");
  if (h && h !== "#") $("main").focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

/** The header: the account's name with Profile and Log out, and the tabs this account may use. */
function showNav() {
  const p = account.profile, on = account.signedIn;
  // "Make a video": in the studio, the maker; on the main site, a link to the studio for teachers on a computer
  $("navMake").hidden = !(maker() || (!STUDIO && !handheld && account.isTeacher));
  if (!STUDIO) $("navMake").href = "studio/#/make";
  $("navShelf").hidden = STUDIO && !handheld && !teacher;
  $("navRequests").hidden = !account.isTeacher || store.mode !== "shared";
  $("navPep").hidden = !account.isTeacher;
  $("navAdmin").hidden = !account.isSuper;
  $("userMenu").hidden = !on;
  $("footSignin").hidden = on;
  if (on) {
    $("userName").textContent = account.displayName;
    $("userInitial").textContent = (account.displayName[0] || "?").toUpperCase();
    $("userEmail").textContent = `${p.email || ""}${p.role === "pending" ? " · waiting for approval" : ""}`;
  }
  if (account.isSuper) account.adminCount().then((k) => { $("adminBadge").hidden = !k; $("adminBadge").textContent = k; });
}

/** After signing in or out, or a profile change: who may do what. */
function accountChanged() {
  teacher = account.isTeacher;
  shelves.creator = maker() && able.ok;
  shelves.signedIn = account.signedIn; shelves.userId = account.signedIn ? account.profile.id : null; shelves.isSuper = account.isSuper;
  showNav();
  log(account.signedIn ? `signed in (${account.role})` : "signed out");
}

async function boot() {
  try { pep = await (await fetch(asset("pep.json"))).json(); } catch { /* suggestions are optional */ }
  const seed = [{ id: "pep", name: "PEP", description: "Short video lessons for the Primary Exit Profile, grades 4 to 6.", sort: 1,
    subjects: pep.subjects.filter((s) => s.pep).map((s) => s.name) }];
  if (!seed[0].subjects.length) seed[0].subjects = ["Mathematics", "Science", "Social Studies", "Language Arts"];
  store = await openStore(seed);
  window.__app.store = store;
  log(`page: ${STUDIO ? "studio" : "shelves"}; device: ${handheld ? "phone or tablet (shelves only)" : able.ok ? "computer (can make videos)" : "computer (can't make videos: " + able.why + ")"}; shelf: ${store.mode}`);
  // a request picked on the Requests list (r.id), or a topic from the PEP topics list (r.request_id if students asked
  // for it too), to make here in the studio
  const makeThis = (r) => {
    const request_id = r.request_id || r.id || null;
    forShelf = { topic: r.topic, shelf_id: r.shelf_id, subject_id: r.subject_id, request_id };
    location.hash = "#/make";
    $("topic").value = r.topic;
    $("topic").dispatchEvent(new Event("input"));   // offers the checked maths example if the topic has one
    $("forRequest").hidden = false;
    $("forRequest").textContent = request_id ? "A student asked for this video. When it's ready, add it to the shelf so they can watch it."
      : "A PEP topic with no video yet. When it's ready, add it to the PEP shelf.";
  };
  // "Edit" on a shelf video (studio, the teacher who made it): its lesson back in the form, to fix and make again.
  // The new video can take the old one's place when it's added to the shelf.
  const editThis = (rec, v) => {
    location.hash = "#/make";
    startMaker();   // sets the form up now (its saved draft is read first, then replaced below)
    const f = rec.form || {};
    const how = document.querySelector(`input[name=how][value="${f.how || "own"}"]`);
    if (how && !how.checked) { how.checked = true; how.dispatchEvent(new Event("change", { bubbles: true })); }
    if (f.theme && [...$("theme").options].some((o) => o.value === f.theme)) { $("theme").value = f.theme; $("theme").dispatchEvent(new Event("change")); }
    const boxes = { ...(f.boxes || {}) };
    boxes.topic ||= rec.topic;
    restoreForm({ boxes, terms: f.terms || [], maths: !!f.maths, hook: f.hook || "mistake",
      forShelf: { topic: boxes.topic, shelf_id: v.shelf_id, subject_id: v.subject_id, request_id: null, replaces: v.id, replacesTitle: v.title, grade: v.grade || null },
      forRequest: `Editing “${v.title}”. Fix what you need, press Make, then add the new video to the shelf in place of the old one.` });
    openTab("start");
    window.scrollTo({ top: 0 });
  };
  account = new Account(store, { studio: STUDIO, handheld, canMake: () => maker() && able.ok, onChange: accountChanged, onMake: makeThis });
  window.__app.account = account;
  await account.load();   // still signed in from before?
  teacher = account.isTeacher;
  if (STUDIO) $("navShelf").href = "#/shelves";   // in the studio, the list of all shelves (with New shelf)
  // signing out reloads the page, so the models (if any were loaded) are let go too
  $("signOut").addEventListener("click", async () => { await store.signOut(); location.hash = ""; location.reload(); });
  // close the account menu when clicking elsewhere
  document.addEventListener("click", (e) => { if (!$("userMenu").contains(e.target)) $("userMenu").open = false; });
  const suggest = (name) => (pep.subjects.find((s) => s.name.toLowerCase() === name.toLowerCase())?.topics || []).map((t) => t.title);
  shelves = new Shelves(store, { creator: maker() && able.ok, suggest,
    notice: STUDIO && handheld ? "This is the studio, but videos are made on laptops and desktop computers. On this device you can watch the shelves and ask for videos." : "",
    onMake: (topic, ctx) => makeThis({ topic, ...ctx }), onEdit: editThis });
  shelves.signedIn = account.signedIn; shelves.userId = account.signedIn ? account.profile.id : null; shelves.isSuper = account.isSuper;
  // a PEP topic's grade, for the grade picker when a video is added to a shelf
  const gradeFor = (topic) => {
    const t = String(topic || "").trim().toLowerCase();
    for (const s of pep.subjects) for (const x of s.topics || []) if (x.title.toLowerCase() === t) return x.grade;
    return null;
  };
  publish = new PublishPanel(store, { gradeFor });
  coverage = new Coverage(store, { pep, studio: STUDIO, handheld, canMake: () => maker() && able.ok, onMake: makeThis });
  // "Upload a video instead": an MP4 the teacher already has, for the request or PEP topic in hand (if any)
  const upload = new UploadDialog(store, { gradeFor });
  $("upOpen").onclick = () => upload.open(forShelf ? { ...forShelf, topic: $("topic").value.trim() || forShelf.topic } : { topic: $("topic").value.trim() });
  window.__app.publish = publish;
  showNav();
  const pending = sessionStorage.getItem("ls-make-request");
  if (pending && maker()) { sessionStorage.removeItem("ls-make-request"); try { makeThis(JSON.parse(pending)); } catch {} }
  // only page addresses (#/...) change the page; in-page links such as the skip link don't
  window.addEventListener("hashchange", () => { if (!location.hash || location.hash.startsWith("#/")) route(); });
  route();
}
boot();

/* ------------------------------------------------------------------ a newer version published while this tab is open
   The studio is often left open for hours (the models are slow to load), so it would keep running old code. Every
   5 minutes, and when the tab comes back into view, the page's own address is read again; if it loads a different
   build, a note offers Reload. Never automatic: a video being made must not be lost. */
async function checkVersion() {
  if (BUILD === "dev") return;
  try {
    const html = await (await fetch(`${location.pathname}?check=${Date.now()}`, { cache: "no-store" })).text();
    const live = (html.match(/app\.js\?v=([a-z0-9]+)/) || [])[1];
    if (!live || live === BUILD) return;
    $("updateNote").hidden = false;
    $("updateWhen").textContent = busy ? "Reload the page when your video is finished (and downloaded or on a shelf)." : "Reload the page to use it.";
  } catch { /* offline: try again later */ }
}
$("updateGo").addEventListener("click", () => {
  if (busy && !confirm("A video is still being made. Reloading now stops it. Reload anyway?")) return;
  location.reload();
});
setInterval(checkVersion, 5 * 60 * 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkVersion(); });
