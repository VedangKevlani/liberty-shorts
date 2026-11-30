// Lesson engine: notes -> lesson (planner, GPU) -> voice every scene (Kokoro, GPU) -> player, in order.
// Writing and voicing run one after the other, not at the same time: run together on one laptop GPU, each slowed
// the other by up to 10x (a 2 s sentence took 24-41 s).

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
 * hooks: onPhase(phase, info) with phase "notes" | "script" | "voice"; onNotes(notes); onPlan(plan);
 *        onTokens(phase, n); onChapter(k, state, extra); onScene(scene, done); onSentence(info); onLog(msg)
 */
export async function makeLesson({ topic, planner, voice, voiceId, hooks }) {
  const h = { onPhase() {}, onNotes() {}, onPlan() {}, onTokens() {}, onChapter() {}, onScene() {}, onSentence() {}, onLog() {}, ...hooks };
  const t0 = performance.now();
  const log = (m) => h.onLog(`${((performance.now() - t0) / 1000).toFixed(1)} s  ${m}`);
  const seed = hashSeed(topic.toLowerCase() + "|" + Date.now());

  // 0. safety: the hard rules, then the writer's own suitability check. Nothing is written for an unsuitable topic.
  h.onPhase("notes");
  const rule = checkText(topic, "topic");
  if (!rule.ok) throw unsafe(`topic rule: ${rule.category}`, rule.reason);
  const fit = await planner.suitable(topic);
  log(`topic check: ${fit.ok ? "suitable" : "not suitable"} (${fit.reason})`);
  if (!fit.ok) throw unsafe(`topic check: ${fit.reason}`);

  // 1. notes
  const n = await planner.notes(topic, { onToken: (k) => h.onTokens("notes", k) });
  log(`notes (${n.tokens} tokens, ${n.ms} ms, ${planner.tps ? planner.tps.toFixed(1) : "?"} tok/s):\n${n.text}`);
  h.onNotes(n.notes);

  // 2. lesson
  h.onPhase("script");
  const plan = await planner.lesson({ onToken: (k) => h.onTokens("script", k) });
  log(`lesson (${plan.tokens} tokens, ${plan.ms} ms): ${plan.metaphor}, ${plan.scenes.map((s) => s.block).join(" > ")}` +
      (plan.repairs.length ? `; rewrote ${plan.repairs.map((r) => `${r.key} (${r.errs.join(", ")}${r.fixed ? "" : ", kept"})`).join("; ")}` : ""));
  log(`fact-check: ${plan.flagged.length ? plan.flagged.map((f) => `${f.scene}: ${f.problem}`).join(" | ") : "no problems found"}`);
  const bad = checkLesson(plan);
  if (bad.length) throw unsafe(`lesson text: ${bad.join(" | ")}`);
  const all = [{ key: "intro", section: "intro", block: "title_card", labels: [plan.title, "A one-minute lesson"], narration: plan.intro }, ...plan.scenes];
  all.forEach((s, i) => log(`  ${i + 1}. ${s.block} [${s.labels.join(" | ")}] ${s.narration}`));
  h.onPlan({ ...plan, all });
  all.forEach((s, i) => h.onChapter(i + 1, "writing", { sub: i === 0 ? plan.title : s.labels.join(" · ") }));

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
  return { topic, seed, outline: { title: plan.title, metaphor: plan.metaphor }, notes: n.notes, scenes };
}
