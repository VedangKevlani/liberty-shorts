// "I'll write it": a person writes the lesson in a short form and the app turns it into the six scenes with fixed
// rules. No lesson writer (AI) runs, so the graphics chip only records the voice and makes the video.
// Every sentence becomes one narration sentence, and its short label appears on screen as it is spoken.
import { BLOCK_META, METAPHORS } from "../../design-lab/src/core/catalog.js";
import { checkText, checkLesson } from "./safety.js";
import { checkArithmetic, workedExample, mathsScenes } from "./maths.js";

/* ------------------------------------------------------------------ picture themes */
export const THEMES = {
  auto: "Choose for me", workbench: "Workbench (maths, building)", garden: "Garden (plants, growth)", body: "Body (health)",
  weather: "Weather (air, water)", map: "Map (places, travel)", city: "City (communities, jobs)", market: "Market (money)",
  kitchen: "Kitchen (mixing, heating)", machine: "Machine (how things work)", journey: "Journey (stages)",
  river: "River (flow, amounts)", building: "Building (layers)", conversation: "Conversation (language)", post: "Post (sorting)",
};
const THEME_HINTS = [
  [/fraction|number|place value|digit|add|subtract|multipl|divid|sum|shape|angle|area|perimeter|volume|equation|algebra|graph|data|mean|ratio|probab|measure|mass|length|symmetry|prime|factor|set|pattern|cartesian/i, "workbench"],
  [/money|budget|discount|price|shop|trade|market/i, "market"],
  [/plant|seed|flower|tree|grow|living|animal|environment|food chain/i, "garden"],
  [/body|sense|health|diet|medicine|teeth|heart|lung|organ/i, "body"],
  [/weather|climate|air|water|rain|cloud|atmosphere|pollution|season/i, "weather"],
  [/map|parish|countr|continent|ocean|mountain|island|caribbean|jamaica|earth|solar|planet|day and night|sunb|moon|star/i, "map"],
  [/communit|government|citizen|culture|people|history|independence|caricom|decision/i, "city"],
  [/read|writ|word|language|story|poem|speech|persuasi|summar|inferenc|creole|english/i, "conversation"],
  [/force|machine|lever|light|sound|energy|electric|magnet/i, "machine"],
  [/solid|liquid|gas|mixture|material|chang|melt|heat|cook/i, "kitchen"],
];
/** The picture world for a topic: the person's choice, or a guess from the topic's words. */
export function themeFor(topic, choice) {
  if (choice && choice !== "auto" && METAPHORS.includes(choice)) return choice;
  for (const [re, m] of THEME_HINTS) if (re.test(topic)) return m;
  return "journey";
}

/* ------------------------------------------------------------------ text helpers */
const sentence = (s) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t && !/[.!?]$/.test(t) ? t + "." : t; };
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const words = (s) => String(s || "").trim().split(/\s+/).filter(Boolean);
const LEAD = /^(?:first(?:ly)?|then|next|after that|finally|lastly|so|now|also|and|step \d+|that is why|this is why|that's why|many people think(?: that)?|people often think(?: that)?|some people think(?: that)?|it'?s|it is|there (?:is|are)|remember(?: that)?|in fact)[,:]?\s+/i;
const TAIL = new Set(("the a an of to and or in on at by for with is are was were be that this its it as from because not but so which who " +
  "when why where than then your my our their gets get has have can will would should could once every each very really just also only").split(" "));
const SETTING = /^(?:at|in|on|by|after|before|when|during|today|now|first|next|then|later)\b/i;
/**
 * A short on-screen label from a sentence, up to `max` words: drops lead-ins ("First,", "That is why", "Many people
 * think"), uses one side of a comma when that fits, and never ends on a word like "the", "because" or "gets".
 */
export function shortLabel(s, max) {
  const clean = (x) => String(x).replace(/[.!?]+$/, "").trim();
  let t = clean(s);
  for (let i = 0; i < 3 && LEAD.test(t); i++) t = t.replace(LEAD, "");
  const fits = (x) => words(x).length <= max && words(x).length >= 1;
  if (!fits(t) && t.includes(",")) {
    const [a, ...rest] = t.split(","), b = rest.join(",").trim();
    // "At breakfast, your side faces the Sun": the part after a short setting; otherwise the first clause
    if (words(a).length <= 3 && SETTING.test(a) && fits(b)) t = b;
    else if (fits(a) && words(a).length >= 2) t = a;
  }
  let w = words(t);
  if (w.length > max) w = w.slice(0, max);
  while (w.length > 1 && TAIL.has(w[w.length - 1].toLowerCase().replace(/[^a-z']/g, ""))) w.pop();
  return cap(w.join(" ").replace(/[,;:]+$/, ""));
}
const lines = (s) => String(s || "").split(/\n+/).map((x) => x.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim()).filter(Boolean);

/**
 * Turn the form into a lesson plan. f: { topic, title, opening, terms: [{word, meaning}], steps, example, hookKind
 * ("mistake" | "life"), mistake, truth, life, keyIdea, question, answer, useMaths, theme }.
 * Returns { plan, problems } where problems are sentences for the person (empty = ready to make).
 */
export function buildOwnLesson(f) {
  const problems = [];
  const FIELDS = [["topic", f.topic], ["oTitle", f.title], ["oOpening", f.opening], ["oSteps", f.steps], ["oExample", f.example],
    ["oMistake", f.mistake], ["oTruth", f.truth], ["oLife", f.life], ["oKey", f.keyIdea], ["oQuestion", f.question], ["oAnswer", f.answer],
    ...(f.terms || []).flatMap((t) => [["oTerms", t.word], ["oTerms", t.meaning]])];
  const fieldOf = (text) => (FIELDS.find(([, v]) => v && String(v).includes(String(text).trim())) || [null])[0];
  // each problem remembers the form field it's about (the page opens the right tab and focuses it)
  let field = null;
  const need = (ok, msg, at) => { if (!ok) { problems.push(msg); field ||= at; } };
  const topic = String(f.topic || "").trim();
  const title = String(f.title || topic).trim();
  const opening = String(f.opening || "").trim();
  const terms = (f.terms || []).filter((t) => t.word.trim() || t.meaning.trim());
  const ex = f.useMaths ? workedExample(topic) : null;
  const steps = lines(f.steps), example = lines(f.example);

  need(topic.length >= 3, "Type the topic in the box at the top.", "topic");
  need(opening, "Write an opening: a question or a tiny story that makes children curious.", "oOpening");
  need(terms.length >= 2 && terms.length <= 3, "Add 2 or 3 key words, each with what it means.", "oTerms");
  for (const t of terms) {
    need(t.word.trim() && t.meaning.trim(), `Give “${t.word || "each key word"}” a word and a meaning.`, "oTerms");
    need(words(t.word).length <= 3, `Keep the key word “${t.word}” to 3 words or fewer.`, "oTerms");
  }
  need(!(f.useMaths && !ex), "The checked maths example only works for fraction and place value topics. Untick it and write your own steps.", "oMaths");
  if (!ex) {
    need(steps.length >= 3 && steps.length <= 4, "Write 3 or 4 steps that explain how it works, one per line.", "oSteps");
    need(example.length >= 3 && example.length <= 4, "Write an example in 3 or 4 short lines, one per line.", "oExample");
    if (f.hookKind === "mistake") need(f.mistake && f.truth, "Write the common mistake and what's actually true.", "oMistake");
    else need(lines(f.life).length >= 2, "Write a real-life case in 2 or 3 short lines.", "oLife");
  }
  const ownClosing = !ex || String(f.question || "").trim();   // with the maths example, its exact question is the default
  if (ownClosing) {
    need(f.keyIdea, "Write the big idea in one sentence.", "oKey");
    need(f.question, "Write a question for children to answer at the end.", "oQuestion");
  }
  need(words(f.question).length <= 10, "Keep the closing question to 10 words or fewer, so it fits on screen.", "oQuestion");
  const long = [opening, f.keyIdea, ...steps, ...example, ...lines(f.life), f.mistake, f.truth, ...terms.map((t) => t.meaning)]
    .filter((s) => s && words(s).length > 30);
  if (long.length) { problems.push(`Keep each sentence under 30 words. This one is too long: “${long[0].slice(0, 60)}…”`); field ||= fieldOf(long[0]); }
  if (problems.length) return { plan: null, problems, field };

  // safety: every field, and every written calculation recomputed
  const all = [topic, title, opening, ...terms.flatMap((t) => [t.word, t.meaning]), ...steps, ...example, f.mistake, f.truth, ...lines(f.life), f.keyIdea, f.question, f.answer];
  for (const s of all.filter(Boolean)) {
    const c = checkText(s, "topic");
    if (!c.ok) return { plan: null, problems: [`${c.reason} (in “${String(s).slice(0, 50)}”)`], field: fieldOf(s) };
  }
  for (const s of all.filter(Boolean)) {
    const w = checkArithmetic(s);
    if (w.length) return { plan: null, problems: [`Check this calculation: “${w[0].written}”. It should be ${w[0].correct}.`], field: fieldOf(s) };
  }

  const max = (block) => BLOCK_META[block].labels[2] + 2;   // the same allowance the lesson writer's labels get
  const flow = (ls, block) => ({ block, labels: ls.map((s) => shortLabel(s, max(block))), narration: ls.map(sentence).join(" ") });
  const scenes = {};
  scenes.terms = { block: "term_cards", labels: terms.map((t) => cap(t.word.trim())),
    narration: terms.map((t) => sentence(`${cap(t.word.trim())} means ${t.meaning.trim().replace(/^(means|is)\s+/i, "")}`)).join(" ") };
  let q2 = null;
  if (ex) {
    q2 = workedExample(topic);
    for (let i = 0; q2.problem === ex.problem && i < 20; i++) q2 = workedExample(topic);
    Object.assign(scenes, mathsScenes(ex, q2));
  } else {
    scenes.walkthrough1 = flow(steps, "process_flow");
    scenes.walkthrough2 = flow(example, "worked_example");
    scenes.hook = f.hookKind === "mistake"
      ? { block: "misconception", labels: [shortLabel(f.mistake, max("misconception")), shortLabel(f.truth, max("misconception"))],
          narration: `${sentence(f.mistake)} ${sentence(f.truth)}` }
      : flow(lines(f.life).slice(0, 3), "real_world_case");
  }
  if (ownClosing) scenes.closing = { block: "question_prompt", labels: [cap(String(f.question).trim()), shortLabel(f.keyIdea, max("question_prompt"))],
    narration: `${sentence(f.keyIdea)} Now you try: ${String(f.question).trim().replace(/^now you try:?\s*/i, "")}` };
  if (ownClosing && !/[?]$/.test(scenes.closing.narration)) scenes.closing.narration += "?";

  const order = ["terms", "walkthrough1", "walkthrough2", "hook", "closing"];
  const SECTION = { terms: "terms", walkthrough1: "walkthrough", walkthrough2: "walkthrough", hook: "hook", closing: "closing" };
  const plan = {
    metaphor: themeFor(topic, f.theme), title: title.slice(0, 56), intro: opening.split(/(?<=[.!?])\s+/).slice(0, 2).map(sentence).join(" "),
    scenes: order.map((key) => ({ key, section: SECTION[key], ...scenes[key] })),
  };
  const bad = checkLesson(plan);
  if (bad.length) return { plan: null, problems: ["Something in the lesson isn't right for school. Check the wording and try again."] };
  // what the waiting room shows (its quiz and word games)
  const notes = { key: f.keyIdea, words: terms.map((t) => ({ word: t.word.trim(), meaning: t.meaning.trim() })),
    steps, example: example.join(" "), why: lines(f.life).join(" "), question: f.question, answer: f.answer || "" };
  if (ex) { notes.example = ex.statement; if (!ownClosing) { notes.question = `What is ${q2.problem}?`; notes.answer = q2.answer; notes.key = notes.key || ""; } }
  return { plan, notes, problems: [] };
}
