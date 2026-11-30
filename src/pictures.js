// Topic pictures: up to four pictures that match what a lesson is about, drawn in place of the picture world's
// four standard objects (the world's background stays). Pictures: Microsoft Fluent Emoji, flat style (MIT), with
// search words from emojibase (MIT); tools/pics.mjs writes them to pics/ at build time.
//
// Speed: one small index (~60 KB, once per page) and four ~1 KB pictures per lesson, fetched while the voice
// records. No model, nothing on the graphics chip.
import { asset } from "./paths.js";

let INDEX = null;           // [[name, Set(words)]]
const BODY = new Map();     // name -> SVG inner markup
let current = null;         // the pictures for the lesson being made, or null (the world's own objects)

// words that say nothing about what to draw
const STOP = new Set(("a an the of to and or in on at by for with is are was were be been being it its this that these those " +
  "how why what when where which who does do did make makes made making work works working use used using learn learning " +
  "lesson about all some many much more most very really just also only can could will would should may might than then " +
  "there here your you we our they them their his her my me i us if so not no yes one minute video kids part parts way " +
  "ways thing things find found get gets got have has had know show shows let lets take takes give gives each every other " +
  "into from out up down over under again because like same different big small new old first next last").split(" "));

// school words with no picture of their own: what to draw instead (searched as if typed)
const SYN = {
  fraction: "pizza pie", fractions: "pizza pie", half: "pizza", quarter: "pie", decimal: "input numbers", percent: "hundred points",
  number: "input numbers abacus", numbers: "input numbers abacus", digit: "input numbers", place: "abacus input numbers",
  value: "abacus coin", add: "plus", addition: "plus", subtract: "minus", subtraction: "minus", multiply: "multiply",
  multiplication: "multiply", times: "multiply", divide: "divide", division: "divide", equal: "equals", equation: "equals",
  math: "abacus straight ruler", maths: "abacus straight ruler", mathematics: "abacus straight ruler",
  shape: "triangular ruler", shapes: "triangular ruler", angle: "triangular ruler", area: "straight ruler", perimeter: "straight ruler",
  length: "straight ruler", measure: "straight ruler", measurement: "straight ruler", mass: "balance scale", weight: "balance scale",
  volume: "test tube", capacity: "test tube", time: "alarm clock", data: "bar chart", graph: "chart", mean: "bar chart",
  average: "bar chart", probability: "game", chance: "four leaf clover", pattern: "puzzle", ratio: "balance scale",
  plant: "seedling herb potted", plants: "seedling herb potted", photosynthesis: "seedling sun leaf", seed: "seedling",
  flower: "blossom tulip", tree: "deciduous evergreen", leaf: "leaf", animal: "paw", animals: "paw", habitat: "deciduous paw",
  food: "red apple bread", chain: "link", digestion: "stomach", body: "anatomical heart lungs brain", heart: "anatomical heart",
  blood: "anatomical heart", breathing: "lungs", lung: "lungs", teeth: "tooth", skeleton: "bone", senses: "eye ear nose",
  health: "stethoscope", healthy: "red apple", germ: "microbe", germs: "microbe", disease: "microbe", hygiene: "soap",
  water: "droplet water wave", cycle: "cloud rain droplet", evaporation: "sun droplet", condensation: "cloud", rain: "cloud rain",
  weather: "sun cloud", climate: "thermometer globe", air: "wind face dashing", wind: "wind", pollution: "factory",
  energy: "high voltage battery", electricity: "high voltage electric plug", electric: "high voltage", circuit: "battery light bulb",
  light: "light bulb", sound: "speaker musical note", force: "magnet", forces: "magnet", gravity: "apple", magnet: "magnet",
  machine: "gear", machines: "gear", simple: "gear", lever: "gear", solid: "rock", liquid: "droplet", gas: "balloon", matter: "rock droplet balloon",
  mixture: "bowl", material: "brick wood", materials: "brick wood", heat: "fire thermometer", melt: "ice", soil: "potted plant",
  earth: "globe", planet: "ringed planet", planets: "ringed planet", solar: "sun ringed planet", space: "rocket", moon: "moon",
  star: "star", night: "night with stars", day: "sun", season: "fallen leaf snowflake", seasons: "fallen leaf snowflake",
  map: "world map compass", maps: "world map compass", direction: "compass", country: "world map", continent: "globe",
  ocean: "water wave", island: "desert island", mountain: "mountain", river: "water wave", community: "house", communities: "house",
  family: "house", school: "school", government: "classical building", law: "balance scale", rules: "balance scale",
  vote: "ballot box", election: "ballot box", history: "scroll", culture: "drum", money: "coin dollar banknote", trade: "package",
  job: "briefcase", jobs: "briefcase", farming: "tractor", farm: "tractor", transport: "bus", travel: "airplane",
  read: "open book", reading: "open book", story: "open book", write: "pencil", writing: "pencil", poem: "scroll",
  letter: "envelope", word: "input latin letters", words: "input latin letters", spelling: "input latin letters",
  grammar: "input latin letters", noun: "input latin letters", verb: "input latin letters", sentence: "memo", punctuation: "question mark",
  speech: "speaking head", speaking: "speaking head", listening: "ear", language: "speech balloon", summary: "memo",
  computer: "laptop", internet: "globe with meridians", online: "laptop", safety: "safety vest", safe: "shield",
  recycle: "recycling", recycling: "recycling", waste: "wastebasket", environment: "deciduous tree recycling",
};

const stem = (w) => w.replace(/(ies)$/, "y").replace(/(sses)$/, "ss").replace(/([^s])s$/, "$1");
const tokens = (s) => String(s || "").toLowerCase().match(/[a-z]+/g) || [];

async function index() {
  if (!INDEX) {
    const rows = await (await fetch(asset("pics/index.json"))).json();
    INDEX = rows.map(([name, words]) => [name, new Set(words.split(" ").map(stem))]);
  }
  return INDEX;
}

/**
 * Up to `n` picture names for a lesson. parts: { title, topic, words: [key words], labels: [on-screen labels],
 * narration: [sentences] }; the title and topic count most, then key words, labels, and narration least.
 */
export async function choosePictures({ title = "", topic = "", words = [], labels = [], narration = [] }, n = 4) {
  const ix = await index();
  const weight = new Map();
  const add = (text, w) => {
    for (const t of tokens(text)) {
      if (STOP.has(t) || t.length < 3) continue;
      const extra = SYN[t] ? tokens(SYN[t]) : [];
      for (const [x, k] of [[t, 1], ...extra.map((e) => [e, 0.8])]) {
        const s = stem(x);
        weight.set(s, Math.max(weight.get(s) || 0, w * k));
      }
    }
  };
  add(title, 3); add(topic, 3);
  words.forEach((x) => add(x, 2));
  labels.forEach((x) => add(x, 1));
  narration.forEach((x) => add(x, 0.4));
  const scored = [];
  for (const [name, ws] of ix) {
    let s = 0;
    for (const [t, w] of weight) if (ws.has(t)) s += w;
    if (!s) continue;
    // the picture's own name counts double (a "volcano" beats something merely tagged "volcano")
    for (const part of name.split("-")) if (weight.has(stem(part))) s += weight.get(stem(part));
    scored.push([s / Math.sqrt(ws.size), name]);   // fewer, sharper tags beat long tag lists
  }
  scored.sort((a, b) => b[0] - a[0]);
  // four different-looking pictures: no two sharing their first word ("cloud-with-rain", "cloud-with-snow")
  const out = [], heads = new Set();
  for (const [, name] of scored) {
    const head = name.split("-")[0];
    if (heads.has(head)) continue;
    heads.add(head); out.push(name);
    if (out.length === n) break;
  }
  return out;
}

/** Load these pictures and use them for the next scenes drawn (an empty list: the picture world's own objects). */
export async function usePictures(names) {
  const ok = [];
  await Promise.all(names.map(async (name) => {
    try {
      if (!BODY.has(name)) {
        const svg = await (await fetch(asset(`pics/${name}.svg`))).text();
        const m = svg.match(/<svg[^>]*>([\s\S]*)<\/svg>/);
        if (!m) return;
        BODY.set(name, m[1]);
      }
      ok.push(name);
    } catch { /* a missing picture just isn't used */ }
  }));
  // keep the chosen order
  current = ok.length >= 2 ? names.filter((x) => ok.includes(x)) : null;
  return current || [];
}

/** The pictures for the lesson being drawn, or null. */
export const lessonPictures = () => current;

/** A picture's SVG markup with its ids made unique (two copies on one page must not share gradient ids). */
let uniq = 0;
export function pictureMarkup(name) {
  const body = BODY.get(name);
  if (!body) return "";
  if (!/id="/.test(body)) return body;
  const p = `p${(uniq++).toString(36)}-`;
  return body.replace(/id="([^"]+)"/g, `id="${p}$1"`).replace(/url\(#([^)]+)\)/g, `url(#${p}$1)`).replace(/href="#([^"]+)"/g, `href="#${p}$1"`);
}
