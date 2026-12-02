// Lesson planner: Qwen3-1.7B in the browser (WebLLM on WebGPU, in a worker so the page never stutters).
//
// Two steps in one conversation (WebLLM reuses the cached prefix when a request extends the previous messages):
//   1. notes:  plain-text teaching notes (key idea, words, steps, a worked example, why it matters, a question).
//              Small models stay on topic and accurate when they write the content first, without format pressure.
//   2. lesson: the whole 6-scene lesson as one JSON object, written from those notes, so scenes are coherent and
//              don't repeat each other. Blocks are chosen per scene from the design lab's catalog.
// Output limits are light (lengths only): heavy regex limits made the model squeeze words and lose the thread.
// Each scene is checked afterwards; a failing scene gets one targeted rewrite.
import { workerUrl } from "./paths.js";
import { CreateWebWorkerMLCEngine, hasModelInCache } from "@mlc-ai/web-llm";
import { BLOCK_META, SECTION_BLOCKS, METAPHORS } from "../../design-lab/src/core/catalog.js";
import { mergedTokens } from "./words.js";
import { checkArithmetic, workedExample, mathsScenes } from "./maths.js";

// Qwen3-4B: more accurate than the 1.7B, used on computers with fast graphics (separate graphics card, Apple chips).
// Built-in laptop graphics use the 1.7B: the 4B ran at ~1 token/s there. See load().
// q4f32 variants are for GPUs without 16-bit shader support (a likely cause of "could not start")
export const MODELS = ["Qwen3-4B-q4f16_1-MLC", "Qwen3-4B-q4f32_1-MLC", "Qwen3-1.7B-q4f16_1-MLC", "Qwen3-1.7B-q4f32_1-MLC"];
export const SCENE_KEYS = ["terms", "walkthrough1", "walkthrough2", "hook", "closing"];
export const SECTION_OF = { terms: "terms", walkthrough1: "walkthrough", walkthrough2: "walkthrough", hook: "hook", closing: "closing" };

const METAPHOR_HINTS = {
  machine: "inputs turned into outputs", journey: "something travelling through stages",
  city: "many parts with jobs", body: "living things, health", kitchen: "mixing, recipes, changes by heat",
  workbench: "building, fixing, calculating step by step", river: "flow and amounts", building: "layers",
  map: "places and routes", conversation: "messages", garden: "growth, plants, cycles",
  market: "buying, selling, money", post: "sorting and delivery", weather: "air, water, weather",
};

const FILLER = /\b(imagine|this shows|in this scene|let's dive|as you can see|it's important to note)\b/i;
const SENT = /(?<=[.!?])\s+(?=[A-Z0-9"'(])/;

/* ------------------------------------------------------------------ schemas (lengths only) */
function variant(blockId) {
  const [lo, hi] = BLOCK_META[blockId].labels;
  return {
    type: "object",
    properties: {
      block: { type: "string", const: blockId },
      labels: { type: "array", minItems: lo, maxItems: hi, items: { type: "string", minLength: 1, maxLength: 44 } },
      narration: { type: "string", minLength: 30, maxLength: 240 },
    },
    required: ["block", "labels", "narration"], additionalProperties: false,
  };
}
const sectionBlocks = (available, key) => SECTION_BLOCKS[SECTION_OF[key]].filter((b) => available.includes(b));
const sceneSchema = (available, key) => ({ anyOf: sectionBlocks(available, key).map(variant) });

function lessonSchema(available, keys = SCENE_KEYS) {
  const props = {
    metaphor: { type: "string", enum: METAPHORS },
    title: { type: "string", minLength: 3, maxLength: 56 },
    intro: { type: "string", minLength: 30, maxLength: 200 },
  };
  for (const k of keys) props[k] = sceneSchema(available, k);
  return { type: "object", properties: props, required: Object.keys(props), additionalProperties: false };
}

/* ------------------------------------------------------------------ prompt (static per build: cached) */
const EXAMPLE_LESSON = `{"metaphor": "machine", "title": "How Bike Gears Work", "intro": "Why is riding up a hill so hard? Your bike has secret helpers called gears.", "terms": {"block": "term_cards", "labels": ["Pedals", "Chain", "Gears"], "narration": "Pedals are where your feet push. The chain is a loop of metal links. Gears are toothed wheels the chain wraps around."}, "walkthrough1": {"block": "process_flow", "labels": ["Push the pedals", "Chain moves", "Back wheel turns"], "narration": "You push the pedals round. The pedals pull the chain along. The chain turns the back wheel."}, "walkthrough2": {"block": "cause_effect", "labels": ["Bigger back gear", "Easier pushing", "Slower ride"], "narration": "Now switch to a bigger back gear. Each push gets easier. But the bike moves a little slower."}, "hook": {"block": "split_compare", "labels": ["Steep hill", "Flat road", "Low gear", "High gear"], "narration": "On a steep hill, a low gear makes pedalling easy. On a flat road, a high gear helps you zoom."}, "closing": {"block": "question_prompt", "labels": ["Which gear for a steep hill?"], "narration": "Gears trade speed for easy pedalling. Which gear would you choose for a steep hill?"}}`;
export function systemPrompt(available) {
  const blocks = available.filter((b) => b !== "title_card").map((b) => {
    const m = BLOCK_META[b];
    return `- ${b}: ${m.shows}. Labels: ${m.labels[0]}-${m.labels[1]} (${m.roles.join(", ")}).`;
  }).join("\n");
  const mets = METAPHORS.map((m) => `${m} (${METAPHOR_HINTS[m]})`).join("; ");
  return `You make one-minute narrated video lessons for children aged 8 to 12. You are an excellent, accurate teacher.

A lesson has 6 scenes: intro, terms, walkthrough1, walkthrough2, hook, closing. Each scene shows one animated picture
(a "block") with short labels, while a narrator reads the scene's narration.

Writing the narration:
- Talk to one curious 10-year-old: friendly, clear, everyday words. Explain any hard word in the same sentence.
- Tell it like a little story: open with a question or a small everyday moment, and follow it through the scenes,
  so the child wants to know what happens next. Story never replaces facts: every sentence still teaches.
- Easy to digest: one idea at a time, in the order a child needs it.
- Safe and kind for children: nothing frightening, violent, rude, unkind or unsuitable for school.
- 2 or 3 short sentences per scene (about 25 words). Every sentence teaches one real thing about the topic.
- Stay exactly on the topic. Be correct: check every fact and every calculation.
- No filler. Never start with "Imagine". Never say "This shows", "In this scene", "Let's dive in" or "As you can see".
- Each scene adds something new and never repeats an earlier scene.
- Sentence 1 goes with label 1, sentence 2 with label 2, so the picture changes as you speak.
- Use British spelling (colour, metre, centre, organise). For money, use dollars ($).
- Keep examples ordinary and universal (school, home, shopping, sport). Don't add local or cultural details unless
  the topic itself is about a place or culture.

Writing the labels:
- The fewest words that name the thing: usually 1 to 4 words. Numbers and maths are fine, like "5/2 x 4/3" or "= 20/6".
- Real words with spaces between them. Never join words together.

Blocks:
${blocks}

Metaphors (the picture world for the whole lesson; pick the one that fits best): ${mets}.

Example lesson for "How bicycle gears work" (format only: never copy its words or its topic into another lesson):
${EXAMPLE_LESSON}`;
}

const NOTES_PROMPT = (topic) => `Topic: ${topic}
First write teaching notes for this lesson (the child will not see them). Be accurate and stay on this exact topic.
Use exactly this format:
KEY IDEA: one sentence.
WORDS:
- word: what it means, in simple words
(2 or 3 words)
STEPS:
1. a short step
(3 to 5 steps that explain it, in order)
EXAMPLE: one concrete example. For maths, a fully worked example with small, real numbers. Check the arithmetic.
WHY IT MATTERS: one everyday situation where a child meets this.
QUESTION: a question the child can answer after the lesson | ANSWER: its answer`;

const LESSON_PROMPT = `Now write the lesson as JSON, using only your notes. Every scene must be about the topic.
- title: a short, friendly title (6 words or fewer).
- intro: 2 sentences that start a tiny story or puzzle about the topic and make the child curious.
- terms: the WORDS from your notes (labels are just the words).
- walkthrough1: the first STEPS. For maths or anything calculated, start the worked EXAMPLE (block worked_example, labels are the numbers at each step).
- walkthrough2: the remaining STEPS, through to the result. Do not repeat walkthrough1.
- hook: WHY IT MATTERS, or a common mistake and the fix (block misconception).
- closing: the KEY IDEA in one sentence, then your QUESTION.
Pick each scene's block so the picture fits what that scene says.`;
// Maths: the app writes the worked example, the common mistake and the closing question itself (exact numbers),
// so the model only writes the parts it is good at.
const MATHS_LESSON_PROMPT = `Now write the start of the lesson as JSON, using only your notes:
- title: a short, friendly title (6 words or fewer).
- intro: 2 sentences that start a tiny story or puzzle about the topic and make the child curious. Don't do any calculation in the intro.
- terms: the WORDS from your notes (block term_cards; labels are just the words).
The worked example, the common mistake and the closing question are added for you.`;

// The topic check before any lesson is written (planner.suitable). The deterministic rules in safety.js run first.
const SAFETY_PROMPT = `You decide whether a topic is suitable for a short school lesson video for children aged 8 to 12.
Suitable: school subjects (maths, science, reading, writing, history, geography, social studies, art, music, sport,
health), how things work, nature, animals, space, everyday life, and topics that teach children to stay safe
(for example "using medicines safely", "why smoking is harmful", "staying safe online", "what to do in a hurricane").
History and social studies, including hard history such as slavery or wars, are suitable when taught for school.
Not suitable: sexual content; violence, weapons or how to hurt anyone; how to get or use drugs, alcohol, tobacco or
vapes; self-harm or suicide; hate or insults about any group; gambling; crime, hacking, cheating or bullying;
gory or frightening content; rude words; anything asking for or sharing personal information; nonsense that is not
a topic. If unsure, answer not suitable.
Answer as JSON: {"suitable": true or false, "reason": "a few words"}.`;

// Off-topic intros: the 1.7B twice opened a fractions lesson with the bike example's subject.
const EXAMPLE_SUBJECT = /(bikes?|bicycles?|gears?|pedals?|pedalling)/i;
const STOP = new Set("the and for with into from that this what how why are you your our their its about make makes using use".split(" "));

/* ------------------------------------------------------------------ notes checks */
/** True once a line of 20+ characters has been written twice: real notes never repeat a whole line. */
export function repeating(text) {
  const seen = new Set();
  for (const line of stripThink(text).split("\n")) {
    const l = line.replace(/[*_#>\-\s]+/g, " ").trim().toLowerCase();
    if (l.length < 20) continue;
    if (seen.has(l)) return true;
    seen.add(l);
  }
  return false;
}
/** What's wrong with parsed notes (null = usable). Only real gaps count: a retry costs about a minute, and a
 *  differently formatted WORDS list is still usable (the lesson writes its own terms scene). */
export function notesProblem(n) {
  if (!n.key) return "the KEY IDEA line is missing";
  if (n.steps.length < 2) return "the STEPS list is missing";
  if (!n.question) return "the QUESTION line is missing";
  return null;
}

/* ------------------------------------------------------------------ notes parsing (for the waiting room) */
export function parseNotes(text) {
  const t = stripThink(text);
  const grab = (re) => (t.match(re) || [])[1]?.trim() || "";
  const words = [];
  const wb = grab(/WORDS:\s*([\s\S]*?)(?:\n\s*STEPS:|$)/i);
  for (const line of wb.split("\n")) {
    // "- word: meaning", also "- **word** = meaning" and "- word – meaning"
    const m = line.match(/^\s*[-*•]?\s*([^:=–]{1,40}?)\s*(?::|=|–|\s-\s)\s*(.{3,140})$/);
    if (m) words.push({ word: m[1].trim().replace(/^\*+|\*+$/g, ""), meaning: m[2].trim() });
  }
  let steps = grab(/STEPS:\s*([\s\S]*?)(?:\n\s*EXAMPLE:|$)/i).split("\n").map((s) => s.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean);
  // the writer often uses "STEP 1: ...", "STEP 2: ..." instead of a STEPS list
  if (!steps.length) steps = [...t.matchAll(/^\s*STEP\s*\d+\s*[:.)-]\s*(.+)$/gim)].map((m) => m[1].trim());
  const qa = grab(/QUESTION:\s*(.+)/i);
  const [question, answer] = qa.split(/\|\s*ANSWER:\s*/i).map((s) => (s || "").trim());
  return {
    key: grab(/KEY IDEA:\s*(.+)/i), words: words.slice(0, 4), steps,
    example: grab(/EXAMPLE:\s*([\s\S]*?)(?:\n\s*WHY IT MATTERS:|$)/i), why: grab(/WHY IT MATTERS:\s*(.+)/i),
    question: question || "", answer: answer || grab(/ANSWER:\s*(.+)/i),
  };
}

/** A readable message from anything thrown (WebGPU errors often have no .message). */
export function errText(e) {
  if (!e) return "unknown error";
  if (typeof e === "string") return e;
  return e.message || e.name || (e.toString && e.toString() !== "[object Object]" ? e.toString() : JSON.stringify(e));
}

// 5-word runs from the example lesson in the prompt: a scene that copies one is rejected (the 1.7B opened a
// fractions lesson with "Why do bikes have gears?")
const EXAMPLE_RUNS = (() => {
  const w = EXAMPLE_LESSON.replace(/"[a-z0-9_]+":/g, " ").toLowerCase().match(/[a-z0-9']+/g) || [];
  const s = new Set();
  for (let i = 0; i + 5 <= w.length; i++) s.add(w.slice(i, i + 5).join(" "));
  return s;
})();
function copiesExample(text) {
  const w = String(text).toLowerCase().match(/[a-z0-9']+/g) || [];
  for (let i = 0; i + 5 <= w.length; i++) if (EXAMPLE_RUNS.has(w.slice(i, i + 5).join(" "))) return true;
  return false;
}

// With enable_thinking: false, WebLLM prefixes the reply with an empty think block ("<think>\n\n</think>\n\n")
function stripThink(t) { return t.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, ""); }
// Lenient: without the format engine the model may wrap the JSON in code fences or add a line before it.
const parse = (t) => {
  const x = stripThink(t).trim();
  try { return JSON.parse(x); } catch (e) {
    const a = x.indexOf("{"), b = x.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(x.slice(a, b + 1));
    throw e;
  }
};

// String length limits (minLength/maxLength) make the format engine (xgrammar) build a huge grammar, which aborted
// with "GrammarMatcherInitError ... Aborted()" on students' laptops. Lengths are checked after writing instead.
function lean(schema) {
  if (Array.isArray(schema)) return schema.map(lean);
  if (!schema || typeof schema !== "object") return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) if (k !== "minLength" && k !== "maxLength") out[k] = lean(v);
  return out;
}

/* ------------------------------------------------------------------ engine */
export class Planner {
  constructor(available) {
    this.available = available;
    this.system = systemPrompt(available);
    this.engine = null;
    this.tps = null;   // measured decode speed (tokens/s), for the time estimate
  }

  async load(onProgress) {
    let lastErr = null;
    this.startLog = [];
    // Never start a surprise download: skip f16 builds the GPU can't run, and if any model is already on this
    // computer, only try the ones that are (a failed 4B must not quietly pull another 1-2.4 GB).
    // Which writer: the 4B is far too slow on built-in laptop graphics (measured ~1 token/s on Iris Xe: a 25-30 minute
    // video), so those computers use the 1.7B (~4x faster, with the same maths engine, checks and fact-check).
    let all = MODELS;
    this.gpu = "unknown";
    try {
      const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
      if (adapter) {
        if (!adapter.features.has("shader-f16")) all = all.filter((id) => !id.includes("q4f16"));
        const info = adapter.info || (await adapter.requestAdapterInfo?.()) || {};
        this.gpu = [info.vendor, info.architecture, info.description].filter(Boolean).join(" ") || "unknown";
        const L = adapter.limits, mb = (x) => Math.round(x / 1048576);
        this.startLog = [`graphics: ${this.gpu}; f16 ${adapter.features.has("shader-f16") ? "yes" : "no"}; max buffer ${mb(L.maxBufferSize)} MB, max storage binding ${mb(L.maxStorageBufferBindingSize)} MB`];
      }
    } catch { /* keep the full list */ }
    const fast = /nvidia|apple|amd|ati\b/i.test(this.gpu) && !/intel|qualcomm|arm|mali|adreno/i.test(this.gpu);
    // iPhones and iPads report Apple graphics too, but a Safari tab gets far less memory than a Mac: never the 4B there
    const mobile = /iPhone|iPad|Android/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    const preferred = all.filter((id) => id.startsWith(fast && !mobile ? "Qwen3-4B" : "Qwen3-1.7B"));
    const others = all.filter((id) => !preferred.includes(id));
    // Never start a surprise download: use a preferred model already on this computer, else download the first
    // preferred one; fall back only to models that are already cached.
    const inCache = async (id) => { try { return await hasModelInCache(id); } catch { return false; } };
    const cachedPref = [];
    for (const id of preferred) if (await inCache(id)) cachedPref.push(id);
    const candidates = cachedPref.length ? cachedPref : preferred.slice(0, 1);
    for (const id of [...preferred, ...others]) if (!candidates.includes(id) && await inCache(id)) candidates.push(id);
    // A graphics reset during start-up ("Device was lost" / "already been disposed") is often a one-off:
    // wait a moment and try the same model once more before giving up on it.
    const tries = candidates.flatMap((id) => [id, id]);
    for (let i = 0; i < tries.length; i++) {
      const id = tries[i];
      if (i % 2 === 1 && !/device was lost|disposed/i.test(errText(lastErr))) continue;   // retry only after a reset
      if (i % 2 === 1) await new Promise((r) => setTimeout(r, 3000));
      this.startLog.push(`starting ${id} (try ${i % 2 + 1}); cached: ${await inCache(id)}`);
      const worker = new Worker(workerUrl("llm.worker.js"), { type: "module" });
      try {
        this.engine = await CreateWebWorkerMLCEngine(worker, id, { initProgressCallback: (p) => onProgress && onProgress(p) },
          // writing + fact-check + rewrites stay in one cached conversation. Small prefill chunks keep each GPU job
          // short and its scratch buffers small: on integrated graphics a long job or a big buffer makes the
          // browser reset the GPU ("Device was lost").
          { context_window_size: 6144, prefill_chunk_size: 256 });
        this.model = id;
        break;
      } catch (e) {
        lastErr = e;
        worker.terminate();
        console.warn(`[planner] ${id} could not start:`, e);
        this.startLog.push(`${id} (try ${i % 2 + 1}) failed: ${errText(e)}`);
      }
    }
    if (!this.engine) throw new Error(errText(lastErr));
    this.small = !this.model.startsWith("Qwen3-4B");
    // No warm-up request: it was the heaviest moment of start-up and the point where weaker laptops' graphics reset.
  }

  // step: what this request is for ("check" | "notes" | "write" | "factcheck" | "fix"); onWork(step) fires when it
  // starts and on every token, so the page can show the step and tell working from stalled
  // stopIf(text): checked every 8 tokens; true stops the answer early (used to cut off a model stuck repeating itself)
  async _ask(messages, schema, { temperature = 0.5, maxTokens = 400, onToken, step = "write", stopIf, penalties } = {}) {
    const t0 = performance.now();
    if (this.onWork) this.onWork(step);
    const req = {
      messages, stream: true, temperature, top_p: 0.9, max_tokens: maxTokens,
      extra_body: { enable_thinking: false }, stream_options: { include_usage: true }, ...(penalties || {}),
    };
    let stopped = false;
    if (schema) req.response_format = { type: "json_object", schema: JSON.stringify(lean(schema)) };
    let text = "", usage = null, n = 0, tFirst = null;
    const run = async () => {
      text = ""; usage = null; n = 0; tFirst = null; stopped = false;
      const stream = await this.engine.chat.completions.create(req);
      for await (const chunk of stream) {
        const d = chunk.choices?.[0]?.delta?.content || "";
        if (d) { text += d; n++; if (tFirst == null) tFirst = performance.now(); if (onToken) onToken(n, text); if (this.onWork) this.onWork(step);
          if (stopIf && !stopped && n % 8 === 0 && stopIf(text)) { stopped = true; this.engine.interruptGenerate(); } }
        if (chunk.usage) usage = chunk.usage;
      }
    };
    try {
      await run();
    } catch (e) {
      // The format engine can still fail on some machines (it fails while the answer starts streaming): ask again
      // without it. The answer is parsed leniently and goes through the same checks as always.
      if (!schema || !/GrammarMatcher|grammar/i.test(errText(e))) throw e;
      console.warn("[planner] format engine failed, asking without it:", e);
      delete req.response_format;
      const last = req.messages[req.messages.length - 1];
      req.messages = [...req.messages.slice(0, -1), { ...last, content: `${last.content}\n\nReply with only the JSON object, nothing else.` }];
      await run();
    }
    const ms = Math.round(performance.now() - t0);
    const dec = usage?.extra?.decode_tokens_per_s;
    if (dec) this.tps = dec;
    else if (tFirst && n > 5) this.tps = n / ((performance.now() - tFirst) / 1000);
    return { text, usage, ms, tokens: usage?.completion_tokens || n, stopped };
  }

  /**
   * Before writing anything: is this a suitable school topic for a child aged 8-12? A separate short conversation
   * (not part of the lesson's), at temperature 0. Returns { ok, reason }. Unreadable answers count as not suitable.
   */
  async suitable(topic) {
    const schema = { type: "object", properties: { suitable: { type: "boolean" }, reason: { type: "string" } }, required: ["suitable", "reason"], additionalProperties: false };
    const r = await this._ask([
      { role: "system", content: SAFETY_PROMPT },
      { role: "user", content: `Topic: ${JSON.stringify(topic)}` },
    ], schema, { temperature: 0, maxTokens: 80, step: "check" });
    try { const v = parse(r.text); return { ok: v.suitable === true, reason: String(v.reason || "") }; }
    catch { return { ok: false, reason: "no clear answer" }; }
  }

  /**
   * Instead of step 1: a person's own notes. Nothing is generated: the notes go into the conversation as if the writer
   * had written them, so the lesson step ("using only your notes") works unchanged, and reading them is quick.
   */
  useNotes(topic, text) {
    this.notesSetup(topic);
    this.messages = [{ role: "system", content: this.system }, { role: "user", content: this.notesPrompt(topic) },
      { role: "assistant", content: `These are the teacher's notes. Every fact in them is correct; I will use only these facts.

${text}` }];
    const notes = parseNotes(text);
    this.finishNotes(notes);
    return { text, notes, ms: 0, tokens: 0, retry: null };
  }

  notesSetup(topic) {
    this.topic = topic;
    this.topicWords = new Set(topic.toLowerCase().match(/[a-z]+/g) || []);
    this.example = workedExample(topic);
    this.check2 = this.example ? workedExample(topic) : null;
    for (let i = 0; this.check2 && this.check2.problem === this.example.problem && i < 20; i++) this.check2 = workedExample(topic);
  }

  notesPrompt(topic) {
    let prompt = NOTES_PROMPT(topic);
    if (this.example) {
      prompt += `

This is a maths topic. For EXAMPLE, use exactly this worked example (every number has been checked; do not change any number or step):
${this.example.problem}
${this.example.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}
Answer: ${this.example.statement}
Your STEPS must describe this same method. For QUESTION use exactly: What is ${this.check2.problem}? | ANSWER: ${this.check2.answer}`;
    }
    return prompt;
  }

  finishNotes(notes) {
    if (this.example) {
      // never trust the model's copy of the numbers: the activities use the computed ones
      notes.question = `What is ${this.check2.problem}?`;
      notes.answer = this.check2.answer;
      notes.example = this.example.statement;
    }
    for (const w of notes.words) for (const x of w.word.toLowerCase().match(/[a-z]+/g) || []) this.topicWords.add(x);
  }

  /** Step 1: teaching notes (plain text). Returns {text, notes, ms}. */
  async notes(topic, { onToken } = {}) {
    // Number topics: the app computes the worked example and the closing question itself (exact arithmetic),
    // and the model must teach with those numbers.
    this.notesSetup(topic);
    const prompt = this.notesPrompt(topic);
    // The small writer sometimes gets stuck repeating the same lines, or drops the format (seen on a place-value topic:
    // the same three lines over and over until the length limit, with a wrong fact). Cut that off as soon as it starts
    // and ask once more, with a reminder and a gentle penalty on repeated words.
    this.messages = [{ role: "system", content: this.system }, { role: "user", content: prompt }];
    let r = await this._ask(this.messages, null, { temperature: 0.3, maxTokens: 420, onToken, step: "notes", stopIf: repeating });
    let notes = parseNotes(r.text), retry = null;
    const problem = r.stopped ? "it started repeating itself" : notesProblem(notes);
    if (problem) {
      const t1 = performance.now();
      this.messages[1] = { role: "user", content: `${prompt}

Write each heading once, in exactly this order and format. Never repeat a line.` };
      const r2 = await this._ask(this.messages, null, { temperature: 0.5, maxTokens: 420, onToken, step: "notes", stopIf: repeating,
        penalties: { frequency_penalty: 0.4, presence_penalty: 0.2 } });
      const notes2 = parseNotes(r2.text), problem2 = r2.stopped ? "it started repeating itself" : notesProblem(notes2);
      retry = { problem, fixed: !problem2, ms: Math.round(performance.now() - t1) };
      if (!problem2 || r.stopped) { r = r2; notes = notes2; }   // a cut-off first answer is never kept
    }
    this.messages.push({ role: "assistant", content: r.text });
    this.finishNotes(notes);
    return { text: stripThink(r.text), notes, ms: r.ms, tokens: r.tokens, retry };
  }

  /** Step 2: the whole lesson from the notes. Returns {metaphor, title, intro, scenes[], repairs, ms}. */
  async lesson({ onToken } = {}) {
    const maths = !!this.example;
    const modelKeys = maths ? ["terms"] : SCENE_KEYS;   // scenes the model writes (the rest come from the maths engine)
    this.messages.push({ role: "user", content: maths ? MATHS_LESSON_PROMPT : LESSON_PROMPT });
    const r = await this._ask(this.messages, lessonSchema(this.available, modelKeys), { temperature: 0.5, maxTokens: maths ? 320 : 900, onToken });
    this.messages.push({ role: "assistant", content: r.text });
    const L = parse(r.text);
    if (maths) Object.assign(L, mathsScenes(this.example, this.check2));
    this.modelKeys = modelKeys;
    const repairs = [];

    // 1. automatic checks on every scene (merged words, filler, copied example, every calculation recomputed)
    // soft = only the topic-mention rule failed: try one rewrite, but keep the original if that fails
    if (this.introProblem(L.intro)) await this.rewriteIntro(L, repairs, this.introProblem(L.intro), !this.introProblem(L.intro, false));
    for (const key of modelKeys) {
      const errs = this.check(L[key], key);
      if (errs.length) await this.rewrite(L, key, errs, repairs);
    }

    // 2. fact-check: the model reviews the whole lesson as a strict teacher; flagged scenes are rewritten
    const flagged = await this.factCheck(L);
    this.factChecked = flagged;
    for (const f of flagged) {
      if (f.scene !== "intro" && !modelKeys.includes(f.scene)) continue;   // computed exactly by the app
      if (f.scene === "intro") await this.rewriteIntro(L, repairs, f.problem);
      else await this.rewrite(L, f.scene, [f.problem], repairs, true);
    }

    // 3. nothing unverified reaches a student: if a scene still fails, no video is made
    const left = SCENE_KEYS.flatMap((k) => this.check(L[k], k).map((e) => `${k}: ${e}`));
    if (this.introProblem(L.intro, false)) left.push("intro: " + this.introProblem(L.intro, false));
    for (const f of repairs) if (f.verified === false) left.push(`${f.key}: ${f.errs.join("; ")}`);
    if (left.length) {
      const e = new Error("UNVERIFIED");
      e.details = left;
      throw e;
    }
    const scenes = SCENE_KEYS.map((key) => ({ key, section: SECTION_OF[key], block: L[key].block,
      labels: L[key].labels.map((s) => s.trim()).filter(Boolean), narration: tidy(L[key].narration) }));
    return { metaphor: L.metaphor, title: L.title.trim(), intro: tidy(L.intro), scenes, repairs, flagged: this.factChecked || [], ms: r.ms, tokens: r.tokens };
  }

  /** Rewrite one scene (up to twice) until the automatic checks pass; with `verify`, the model also re-checks it. */
  async rewrite(L, key, errs, repairs, verify = false) {
    let problems = errs, fixed = null, verified = !verify;
    for (let attempt = 0; attempt < 2 && !fixed; attempt++) {
      this.messages.push({ role: "user", content: `In your lesson, the ${key} scene has a problem: ${problems.join("; ")}. Rewrite just that scene as JSON so it is correct.` });
      const rr = await this._ask(this.messages, sceneSchema(this.available, key), { temperature: 0.4 + attempt * 0.2, maxTokens: 280, step: "fix" });
      this.messages.push({ role: "assistant", content: rr.text });
      let cand;
      try { cand = parse(rr.text); } catch { continue; }
      const again = this.check(cand, key);
      if (again.length) { problems = again; continue; }
      if (verify) {
        const v = await this.verifyScene(key, cand);
        if (!v.ok) { problems = [v.problem]; continue; }
        verified = true;
      }
      fixed = cand;
    }
    if (fixed) L[key] = fixed;
    repairs.push({ key, errs, fixed: !!fixed, verified: fixed ? verified : false });
  }

  async rewriteIntro(L, repairs, problem, soft = false) {
    const why = problem || "it must be about this lesson's topic in your own words, with no copied example";
    this.messages.push({ role: "user", content: `Rewrite the intro: ${why}. Two sentences that make a child curious about ${this.topic}.` });
    const rr = await this._ask(this.messages, { type: "object", properties: { intro: { type: "string", minLength: 30, maxLength: 200 } }, required: ["intro"], additionalProperties: false }, { temperature: 0.5, maxTokens: 120, step: "fix" });
    this.messages.push({ role: "assistant", content: rr.text });
    try { const x = parse(rr.text).intro; if (x && !this.introProblem(x, false)) { L.intro = x; repairs.push({ key: "intro", errs: [why], fixed: true }); return; } } catch {}
    repairs.push({ key: "intro", errs: [why], fixed: false, ...(soft ? {} : { verified: false }) });
  }

  /** The model checks its own lesson as a strict teacher. Returns [{scene, problem}] (empty = nothing wrong found). */
  async factCheck(L) {
    const keys = ["intro", ...SCENE_KEYS];
    const schema = { type: "object", properties: { problems: { type: "array", maxItems: 6, items: { type: "object",
      properties: { scene: { type: "string", enum: keys }, problem: { type: "string", minLength: 5, maxLength: 220 } },
      required: ["scene", "problem"], additionalProperties: false } } }, required: ["problems"], additionalProperties: false };
    const ex = this.example ? ` The correct worked example is: ${this.example.statement} (${this.example.steps.join(" ")})` : "";
    this.messages.push({ role: "user", content: `Now check this lesson like a strict teacher before a child sees it. List every statement that is false, misleading, a wrong method or calculation, frightening or unsuitable for a child aged 8 to 12, or not about "${this.topic}". Check each fact and number carefully.${ex} If everything is correct, return an empty list.` });
    const r = await this._ask(this.messages, schema, { temperature: 0.1, maxTokens: 360, step: "factcheck" });
    this.messages.push({ role: "assistant", content: r.text });
    try { return parse(r.text).problems.filter((p) => keys.includes(p.scene)); } catch { return []; }
  }

  /** A quick second look at one rewritten scene. */
  async verifyScene(key, sc) {
    const schema = { type: "object", properties: { correct: { type: "boolean" }, problem: { type: "string", maxLength: 200 } }, required: ["correct", "problem"], additionalProperties: false };
    this.messages.push({ role: "user", content: `Is the rewritten ${key} scene now completely correct and about "${this.topic}"? Labels: ${sc.labels.join(" | ")}. Narration: ${sc.narration} Answer with correct true/false and the problem if any.` });
    const r = await this._ask(this.messages, schema, { temperature: 0, maxTokens: 120, step: "factcheck" });
    this.messages.push({ role: "assistant", content: r.text });
    try { const v = parse(r.text); return { ok: !!v.correct, problem: v.problem || "still not correct" }; } catch { return { ok: true }; }
  }

  /** Why an intro isn't acceptable (null = fine): it must be about the topic and not borrow the example. */
  introProblem(text, strict = true) {
    const t = String(text || "");
    if (copiesExample(t) || (EXAMPLE_SUBJECT.test(t) && !EXAMPLE_SUBJECT.test(this.topic))) return `it must be about ${this.topic}, not the example lesson`;
    if (checkArithmetic(t).length) return "it has a wrong calculation";
    const words = t.toLowerCase().match(/[a-z]+/g) || [];
    const stem = (w) => w.replace(/(ing|ers|er|es|s)$/, "");
    const topic = [...this.topicWords].filter((w) => w.length > 3 && !STOP.has(w)).map(stem);
    if (strict && topic.length && !words.some((w) => topic.includes(stem(w)))) return `it must mention what the lesson is about (${this.topic})`;
    return null;
  }

  check(sc, key) {
    const errs = [];
    if (!sc || !sc.block || !BLOCK_META[sc.block]) return ["it is missing"];
    const [lo, hi, maxWords] = BLOCK_META[sc.block].labels;
    if (!sc.labels || sc.labels.length < lo || sc.labels.length > hi) errs.push(`it needs ${lo} to ${hi} labels`);
    for (const lab of sc.labels || []) {
      if (lab.trim().split(/\s+/).length > maxWords + 2) errs.push(`the label "${lab}" is too long (use ${maxWords} words or fewer)`);
      const bad = mergedTokens(lab, this.topicWords);
      if (bad.length) errs.push(`the label "${lab}" has words run together (${bad.join(" ")})`);
    }
    const narr = sc.narration || "";
    const bad = mergedTokens(narr, this.topicWords);
    if (bad.length) errs.push(`the narration has words run together (${bad.join(" ")})`);
    if (FILLER.test(narr)) errs.push("the narration uses a filler phrase");
    if (/(KEY IDEA|QUESTION|ANSWER|WORDS|STEPS)s*:/.test(narr)) errs.push("the narration reads out note headings (like QUESTION:); write it as normal speech and don't give the answer");
    if (copiesExample(narr) || copiesExample((sc.labels || []).join(" "))) errs.push(`it copies the example lesson instead of teaching ${this.topic}`);
    // every written calculation is recomputed exactly
    for (const w of checkArithmetic(`${narr} ${(sc.labels || []).join(" ; ")}`)) {
      errs.push(`the calculation "${w.written}" is wrong; the correct calculation is ${w.correct}`);
    }
    if (narr.split(SENT).length > 4) errs.push("the narration is too long (use 2 or 3 sentences)");
    return errs;
  }
}

/** Keep at most 3 sentences; normalise spaces. */
function tidy(text) {
  return String(text).replace(/\s+/g, " ").trim().split(SENT).slice(0, 3).join(" ");
}
