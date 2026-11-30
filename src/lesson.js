// Lesson engine: notes -> lesson (planner, GPU) -> voice every scene (Kokoro, GPU) -> player, in order.
// Writing and voicing run one after the other, not at the same time: run together on one laptop GPU, each slowed
// the other by up to 10x (a 2 s sentence took 24-41 s).

import { choosePictures, usePictures } from "./pictures.js";
import { speakable } from "./maths.js";
import { checkText, checkLesson } from "./safety.js";

export const LEAD = 0.35, GAP = 0.16, PAD = 0.8;
const SENT = /(?<=[.!?])\s+(?=[A-Z0-9"'(])/;
// lessonTokens includes the fact-check and typical rewrites (they run inside the "script" phase)
export const EST = { notesTokens: 300, lessonTokens: 950, sentences: 17, sentenceS: 3.2 };

/** An error for a topic or lesson the safety checks refused; the page shows `reason` to the child. */
function unsafe(detail, reason) {
  const e = new Error("UNSAFE");
  e.details = [detail];
  e.reason = reason || "Let's pick a different topic. Liberty Shorts only makes lessons that are safe and right for school.";
  return e;
}

export function splitSentences(text) {
  return String(text).trim().split(SENT).map((s) => s.trim()).filter(Boolean);
}

export function hashSeed(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 100000 + 1;
}

/** Beat times (sentence starts) and scene length from the voiced sentence lengths. */
export function timing(durs) {
  const beats = [];
  let t = LEAD;
  durs.forEach((d, j) => { beats.push(+t.toFixed(3)); t += d + (j < durs.length - 1 ? GAP : 0); });
  return { beats, duration: +(t + PAD).toFixed(3) };
}

/**
 * Three ways to write the lesson (fastest last):
 *   auto:  the writer checks the topic, writes notes, writes the lesson, fact-checks it
 *   notes: a person's notes replace the writer's notes (no topic check by the writer, no notes written)
 *   own:   a person wrote the whole lesson (own.plan from own.js): no writer at all, straight to the voice
 * hooks: onPhase(phase, info) with phase "notes" | "script" | "voice"; onNotes(notes); onPlan(plan);
 *        onTokens(phase, n); onChapter(k, state, extra); onScene(scene, done); onSentence(info); onLog(msg)
 */
export async function makeLesson({ topic, planner, voice, voiceId, hooks, mode = "auto", myNotes = "", own = null, theme = "auto", pictures = true }) {
  const h = { onPhase() {}, onNotes() {}, onPlan() {}, onTokens() {}, onChapter() {}, onScene() {}, onSentence() {}, onLog() {}, ...hooks };
  const t0 = performance.now();
  const log = (m) => h.onLog(`${((performance.now() - t0) / 1000).toFixed(1)} s  ${m}`);
  const seed = hashSeed(topic.toLowerCase() + "|" + Date.now());

  // 0. safety: the hard rules on the topic (and the person's notes), then, for topics typed with nothing else, the
  // writer's own suitability check. Nothing is written for an unsuitable topic.
  h.onPhase("notes");
  for (const t of [topic, ...(mode === "notes" ? myNotes.split(/\n+/) : [])].filter((x) => x.trim())) {
    const rule = checkText(t, "topic");
    if (!rule.ok) throw unsafe(`rule: ${rule.category} in "${t.slice(0, 60)}"`, rule.reason);
  }

  let plan, notes;
  if (mode === "own") {
    plan = { ...own.plan, repairs: [], flagged: [], tokens: 0, ms: 0 };
    log(`written by hand: ${plan.metaphor}, ${plan.scenes.map((s) => s.block).join(" > ")} (no lesson writer used)`);
    notes = own.notes; h.onNotes(notes);
  } else {
    if (mode === "auto") {
      const fit = await planner.suitable(topic);
      log(`topic check: ${fit.ok ? "suitable" : "not suitable"} (${fit.reason})`);
      if (!fit.ok) throw unsafe(`topic check: ${fit.reason}`);
    }
    // 1. notes: written by the writer, or the person's own
    const n = mode === "notes" ? planner.useNotes(topic, myNotes) : await planner.notes(topic, { onToken: (k) => h.onTokens("notes", k) });
    if (mode === "notes") log(`using the person's own notes (${myNotes.length} characters); no notes written`);
    else log(`notes (${n.tokens} tokens, ${n.ms} ms, ${planner.tps ? planner.tps.toFixed(1) : "?"} tok/s):\n${n.text}`);
    if (n.retry) log(`notes rewritten: ${n.retry.problem}; second try ${n.retry.fixed ? "fine" : "still not right"} (${n.retry.ms} ms)`);
    notes = n.notes; h.onNotes(notes);

    // 2. lesson
    h.onPhase("script");
    plan = await planner.lesson({ onToken: (k) => h.onTokens("script", k) });
    log(`lesson (${plan.tokens} tokens, ${plan.ms} ms): ${plan.metaphor}, ${plan.scenes.map((s) => s.block).join(" > ")}` +
        (plan.repairs.length ? `; rewrote ${plan.repairs.map((r) => `${r.key} (${r.errs.join(", ")}${r.fixed ? "" : ", kept"})`).join("; ")}` : ""));
    log(`fact-check: ${plan.flagged.length ? plan.flagged.map((f) => `${f.scene}: ${f.problem}`).join(" | ") : "no problems found"}`);
  }
  if (theme && theme !== "auto" && mode !== "own") plan.metaphor = theme;   // the person chose the pictures
  const bad = checkLesson(plan);
  if (bad.length) throw unsafe(`lesson text: ${bad.join(" | ")}`);
  const all = [{ key: "intro", section: "intro", block: "title_card", labels: [plan.title, "A one-minute lesson"], narration: plan.intro }, ...plan.scenes];
  all.forEach((s, i) => log(`  ${i + 1}. ${s.block} [${s.labels.join(" | ")}] ${s.narration}`));
  h.onPlan({ ...plan, all });
  all.forEach((s, i) => h.onChapter(i + 1, "writing", { sub: i === 0 ? plan.title : s.labels.join(" · ") }));

  // topic pictures in place of the picture world's standard objects (src/pictures.js): chosen from the lesson's own
  // words, ~5 KB fetched, well under a second. Any problem: the world's objects, as before.
  let pics = [];
  if (pictures) {
    try {
      const tp = performance.now();
      pics = await usePictures(await choosePictures({ title: plan.title, topic, labels: all.flatMap((s) => s.labels),
        words: (own && own.terms ? own.terms.map((t) => t.word) : []), narration: all.map((s) => s.narration) }));
      log(`topic pictures: ${pics.length ? pics.join(", ") : "none matched, using the picture world's objects"} (${Math.round(performance.now() - tp)} ms)`);
    } catch (e) { pics = await usePictures([]); log(`topic pictures skipped: ${e.message}`); }
  } else await usePictures([]);

  // 3. voice, scene by scene, handing each to the player as soon as it is complete
  h.onPhase("voice", { sentences: all.reduce((a, s) => a + splitSentences(s.narration).length, 0) });
  let previous = null;
  const scenes = [];
  for (let i = 0; i < all.length; i++) {
    const s = all[i], k = i + 1;
    const sentences = splitSentences(s.narration);
    const audio = [];
    for (const text of sentences) {
      const a = await voice.say(speakable(text), voiceId);
      audio.push(a);
      h.onSentence({ k, ms: a.ms, audio_s: a.samples.length / a.rate });
    }
    const durs = audio.map((a) => a.samples.length / a.rate);
    const { beats, duration } = timing(durs);
    const input = { id: s.block, labels: s.labels, beats, duration, seed, metaphor: plan.metaphor, section: s.section,
                    sceneIndex: i, sentences, format: "landscape", previous };
    const scene = { k, section: s.section, block: s.block, labels: s.labels, sentences, audio, beats, duration, input };
    scenes.push(scene);
    log(`scene ${k} voiced: ${duration.toFixed(1)} s (${audio.map((a) => a.ms).join("+")} ms)`);
    h.onScene(scene, (built) => { previous = { id: s.block, variant: built.ctx.variant, camera: built.ctx.camera, entrance: built.ctx.entrance }; });
  }
  log("all scenes ready");
  return { topic, seed, outline: { title: plan.title, metaphor: plan.metaphor, pictures: pics }, notes, scenes };
}
