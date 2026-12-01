// The lesson saved beside each shelf video (lessons/<name>.json, a few KB). It holds what the video teaches, as text:
// the key words and meanings, the steps, the example, the closing question and answer, and every sentence with its
// start and end time in the video. It also keeps the form the lesson was made from, so the teacher who made it can
// reopen it in the studio ("Edit") instead of typing it again.
// The shelf uses it on every device with no AI: the quick check after a video (src/check.js), and later captions,
// a transcript and a word wall. Only the lesson's own words are in it (all safety-checked), never anything about a
// student.

export const LESSON_VERSION = 1;
const r2 = (x) => Math.round(x * 100) / 100;
const text = (s) => String(s ?? "").trim();

/**
 * lesson: from makeLesson (src/lesson.js). form: what was typed (main.js formSnapshot, plus how and theme).
 * seconds: the MP4's length. Returns a plain object, ready for JSON.
 */
export function lessonRecord(lesson, { mode, form, seconds } = {}) {
  let t = 0;
  // the video is the scenes one after another; each sentence starts on its scene's beat (as in src/export.js)
  const scenes = lesson.scenes.map((s) => {
    const start = t;
    t += s.duration;
    return {
      section: s.section, block: s.block, labels: s.labels, start: r2(start), duration: r2(s.duration),
      sentences: s.sentences.map((say, j) => {
        const a = s.audio[j], from = start + (s.beats[j] || 0);
        return { text: say, start: r2(from), end: r2(from + (a ? a.samples.length / a.rate : 0)) };
      }),
    };
  });
  const n = lesson.notes || {};
  const steps = (Array.isArray(n.steps) ? n.steps : String(n.steps || "").split(/\n+/)).map(text).filter(Boolean);
  return {
    v: LESSON_VERSION,
    title: text(lesson.outline && lesson.outline.title) || lesson.topic,
    topic: lesson.topic,
    made: new Date().toISOString(),
    mode: mode || "auto",
    seconds: r2(seconds ?? t),
    key: text(n.key),
    words: (n.words || []).map((w) => ({ word: text(w.word), meaning: text(w.meaning) })).filter((w) => w.word && w.meaning),
    steps,
    example: text(n.example),
    why: text(n.why),
    question: text(n.question),
    answer: text(n.answer),
    scenes,
    form: form || null,
  };
}

/** A lesson file as read back from the shelf, or null if it isn't one this page understands. */
export function readLesson(json) {
  if (!json || typeof json !== "object" || typeof json.v !== "number" || json.v > LESSON_VERSION) return null;
  return { words: [], steps: [], scenes: [], key: "", question: "", answer: "", ...json };
}
