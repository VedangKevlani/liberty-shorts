// Exact arithmetic for lessons. A language model can't be trusted with numbers, so:
//  1. workedExample(topic): for number topics the app computes the worked example itself (exact fractions), and the
//     planner must use it word for word.
//  2. checkArithmetic(text): every written calculation ("5/2 × 7/2 = 35/4", "2 x 3 = 6", "6 + 1/4 = 6 1/4") is
//     recomputed exactly; any wrong one is reported with the correct value, and the scene is rewritten.

const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a || 1; };

export class Q {
  constructor(n, d = 1) {
    if (d === 0) throw new Error("division by zero");
    if (d < 0) { n = -n; d = -d; }
    const g = gcd(n, d);
    this.n = n / g; this.d = d / g;
  }
  static of(x) { return x instanceof Q ? x : new Q(x, 1); }
  add(o) { return new Q(this.n * o.d + o.n * this.d, this.d * o.d); }
  sub(o) { return new Q(this.n * o.d - o.n * this.d, this.d * o.d); }
  mul(o) { return new Q(this.n * o.n, this.d * o.d); }
  div(o) { return new Q(this.n * o.d, this.d * o.n); }
  eq(o) { return this.n === o.n && this.d === o.d; }
  /** "3", "3/4", or "3 1/4" (mixed) */
  toString(mixed = true) {
    if (this.d === 1) return String(this.n);
    if (mixed && Math.abs(this.n) > this.d) {
      const w = Math.trunc(this.n / this.d), r = Math.abs(this.n % this.d);
      return `${w} ${r}/${this.d}`;
    }
    return `${this.n}/${this.d}`;
  }
  improper() { return this.d === 1 ? String(this.n) : `${this.n}/${this.d}`; }
}

/* ------------------------------------------------------------------ parsing written calculations */
// A number: mixed "2 1/2", fraction "5/2", decimal "0.5" or integer "12" (commas in thousands allowed).
const NUM = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:,\d{3})*(?:\.\d+)?)`;
const OP = String.raw`(?:[+\-−–×x*÷]|times|plus|minus|divided by)`;
// a calculation: NUM (OP NUM)+ (= NUM)+   e.g. "5/2 × 7/2 = 35/4 = 8 3/4"
const CALC = new RegExp(String.raw`(${NUM}(?:\s*${OP}\s*${NUM})+(?:\s*=\s*${NUM})+)`, "gi");

function parseNum(s) {
  s = s.trim().replace(/,/g, "");
  let m;
  if ((m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/))) return new Q(+m[1] * +m[3] + +m[2], +m[3]);
  if ((m = s.match(/^(\d+)\/(\d+)$/))) return new Q(+m[1], +m[2]);
  if ((m = s.match(/^(\d+)\.(\d+)$/))) return new Q(+(m[1] + m[2]), 10 ** m[2].length);
  return new Q(+s, 1);
}

/**
 * A number typed by a child, or null if it isn't one: "3/4", "2 1/4", "2 and 1/4", "9/4", "300", "3,000", "0.5".
 * Used by the quick check to mark an answer by its value, so 9/4, 2 1/4 and 18/8 are all the same answer.
 */
export function readNumber(typed) {
  const t = String(typed ?? "").trim().replace(/\s*\/\s*/g, "/").replace(/\s+and\s+/i, " ").replace(/\s+/g, " ").replace(/\.$/, "");
  if (!new RegExp(`^${NUM}$`).test(t)) return null;
  try { return parseNum(t); } catch { return null; }
}

function tokenize(expr) {
  const re = new RegExp(String.raw`\s*(${NUM}|${OP})`, "gi");
  const out = [];
  let m;
  while ((m = re.exec(expr))) {
    const t = m[1].toLowerCase();
    if (/^(?:[+\-−–×x*÷]|times|plus|minus|divided by)$/.test(t)) out.push({ op: { "+": "+", plus: "+", "-": "-", "−": "-", "–": "-", minus: "-", "×": "*", x: "*", "*": "*", times: "*", "÷": "/", "divided by": "/" }[t] });
    else out.push({ v: parseNum(m[1]) });
  }
  return out;
}

function evaluate(tokens) {
  // × and ÷ before + and −
  const terms = [];
  let cur = tokens[0].v, pending = [];
  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i].op, v = tokens[i + 1].v;
    if (op === "*") cur = cur.mul(v);
    else if (op === "/") cur = cur.div(v);
    else { terms.push(cur); pending.push(op); cur = v; }
  }
  terms.push(cur);
  let r = terms[0];
  pending.forEach((op, i) => { r = op === "+" ? r.add(terms[i + 1]) : r.sub(terms[i + 1]); });
  return r;
}

/** Wrong calculations in `text`: [{ written, correct }] (empty = every calculation is right). */
export function checkArithmetic(text) {
  const wrong = [];
  for (const m of String(text).matchAll(CALC)) {
    const parts = m[1].split(/\s*=\s*/);
    let value;
    try { value = evaluate(tokenize(parts[0])); } catch { continue; }
    for (const rhs of parts.slice(1)) {
      let claimed;
      try { claimed = parseNum(rhs); } catch { continue; }
      // the right side may itself be an expression ("= 35/4"); compare exactly
      if (!claimed.eq(value)) {
        wrong.push({ written: m[1].trim(), correct: `${parts[0].trim()} = ${value.improper()}${value.d !== 1 && value.n > value.d ? ` = ${value}` : ""}` });
        break;
      }
    }
  }
  return wrong;
}

/* ------------------------------------------------------------------ worked examples the app computes itself */
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

function mixedNumber() { const d = rnd(2, 4); return new Q(rnd(1, 3) * d + rnd(1, d - 1), d); }
function properFraction() { const d = rnd(3, 8); return new Q(rnd(1, d - 1), d); }

/**
 * For number topics, a checked worked example: { problem, steps[], answer } with every value computed exactly.
 * Returns null when the topic isn't one this engine covers.
 */
export function workedExample(topic) {
  const t = topic.toLowerCase();
  if (/place value|value of (a|each|the) digit|digit'?s? value|value of a number/.test(t)) return placeValueExample();
  const fractions = /fraction|mixed number|improper|numerator|denominator/.test(t);
  if (!fractions) return null;
  const op = /divid|division|÷/.test(t) ? "/" : /\badd|addition|plus|sum/.test(t) ? "+" : /subtract|minus|take away|difference/.test(t) ? "-" : "*";
  const mixed = /mixed|improper/.test(t);
  let a = mixed ? mixedNumber() : properFraction(), b = mixed ? mixedNumber() : properFraction();
  while (a.eq(b)) b = mixed ? mixedNumber() : properFraction();   // two different numbers make a clearer example
  if (op === "-" && a.sub(b).n < 0) [a, b] = [b, a];
  const sym = { "*": "×", "/": "÷", "+": "+", "-": "−" }[op];
  const steps = [];
  const show = (q) => (mixed ? q.toString() : q.improper());
  const problem = `${show(a)} ${sym} ${show(b)}`;
  if (mixed) steps.push(`Turn the mixed numbers into improper fractions: ${a} = ${a.improper()} and ${b} = ${b.improper()}.`);
  let result;
  if (op === "*") {
    steps.push(`Multiply the tops: ${a.n} × ${b.n} = ${a.n * b.n}. Multiply the bottoms: ${a.d} × ${b.d} = ${a.d * b.d}.`);
    result = a.mul(b);
    const simplified = a.n * b.n !== result.n;
    steps.push(`That gives ${a.n * b.n}/${a.d * b.d}${simplified ? `, which simplifies to ${result.improper()}` : ""}.`);
  } else if (op === "/") {
    steps.push(`To divide, flip the second fraction and multiply: ${a.improper()} × ${b.d}/${b.n}.`);
    result = a.div(b);
    steps.push(`Multiply the tops: ${a.n} × ${b.d} = ${a.n * b.d}. Multiply the bottoms: ${a.d} × ${b.n} = ${a.d * b.n}. That gives ${result.improper()} after simplifying.`);
  } else {
    const L = (a.d * b.d) / gcd(a.d, b.d);
    steps.push(`Give both fractions the same bottom number, ${L}: ${a.improper()} = ${a.n * (L / a.d)}/${L} and ${b.improper()} = ${b.n * (L / b.d)}/${L}.`);
    result = op === "+" ? a.add(b) : a.sub(b);
    steps.push(`${op === "+" ? "Add" : "Subtract"} the tops: ${a.n * (L / a.d)} ${sym} ${b.n * (L / b.d)} = ${a.n * (L / a.d) + (op === "+" ? 1 : -1) * b.n * (L / b.d)}, so the answer is ${result.improper()} after simplifying.`);
  }
  if (result.d !== 1 && result.n > result.d) steps.push(`As a mixed number, ${result.improper()} = ${result}.`);
  return { kind: "fractions", problem, steps, answer: result.toString(), answerImproper: result.improper(), statement: `${problem} = ${result}`, op, sym, mixed, a, b, result };
}

/* ------------------------------------------------------------------ place value */
const PLACES = ["ones", "tens", "hundreds", "thousands"];
const PLACE_ONE = ["one", "ten", "hundred", "thousand"];
const count = (d, place) => `${d} ${d === 1 ? PLACE_ONE[place] : PLACES[place]}`;   // "1 hundred", "3 hundreds"
const commas = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** A 4-digit number with four different non-zero digits, and one digit (not the ones digit) to find the value of. */
export function placeValueExample() {
  const pool = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const digits = [];
  while (digits.length < 4) digits.push(pool.splice(rnd(0, pool.length - 1), 1)[0]);   // thousands, hundreds, tens, ones
  const n = digits.reduce((a, d) => a * 10 + d, 0);
  const pos = rnd(1, 3);                       // 1 tens, 2 hundreds, 3 thousands
  const digit = digits[3 - pos], value = digit * 10 ** pos;
  const parts = digits.map((d, i) => d * 10 ** (3 - i));
  const problem = `the value of the ${digit} in ${commas(n)}`;
  const steps = [
    "Read the places from the right: ones, tens, hundreds, thousands.",
    `${commas(n)} = ${digits.map((d, i) => count(d, 3 - i)).join(" + ")} = ${parts.join(" + ")}.`,
    `The ${digit} is in the ${PLACES[pos]} place, so its value is ${digit} × ${10 ** pos} = ${value}.`,
  ];
  return { kind: "placevalue", problem, steps, answer: String(value), statement: `The value of the ${digit} in ${commas(n)} is ${value}.`,
    question: `What is ${problem}?`, n, digits, parts, digit, pos, value };
}

function placeValueScenes(ex, q) {
  const { n, digits, parts, digit, pos, value } = ex;
  const N = commas(n);
  return {
    walkthrough1: { block: "worked_example",
      labels: [N, `${count(digits[0], 3)}, ${count(digits[1], 2)}`, `${count(digits[2], 1)}, ${count(digits[3], 0)}`],
      narration: `Let's find the value of the ${digit} in ${N}. Each digit sits in a place: ones, tens, hundreds, thousands. So ${N} is ${count(digits[0], 3)}, ${count(digits[1], 2)}, ${count(digits[2], 1)} and ${count(digits[3], 0)}.` },
    walkthrough2: { block: "worked_example",
      labels: [parts.join(" + "), `${digit} is in the ${PLACES[pos]} place`, `${digit} × ${10 ** pos} = ${value}`],
      narration: `Written out, ${N} = ${parts.join(" + ")}. The ${digit} is in the ${PLACES[pos]} place. So its value is ${digit} × ${10 ** pos} = ${value}.` },
    hook: { block: "misconception",
      labels: [`The ${digit} is worth ${digit}`, "Its place sets its value", `${count(digit, pos)} = ${value}`],
      narration: `A common mistake is to say the ${digit} is worth just ${digit}. A digit's value depends on its place. Here it means ${count(digit, pos)}, which is ${value}.` },
    closing: { block: "question_prompt",
      labels: [`What is ${q.problem}?`, "Find its place first"],
      narration: `Every digit's value depends on its place in the number. Now you try: what is ${q.problem}?` },
  };
}

/* ------------------------------------------------------------------ maths scenes the app writes itself */
// For number topics the small model can't be trusted with the method either (it wrote a "myth" that said the same
// thing as the fact, and stopped a worked example before the answer). These scenes come straight from the exact
// example, so every number and every step is right by construction.
/**
 * ex: the worked example; q: a second computed problem for the closing question.
 * Returns { walkthrough1, walkthrough2, hook, closing }, each { block, labels, narration }.
 */
export function mathsScenes(ex, q) {
  if (ex.kind === "placevalue") return placeValueScenes(ex, q);
  const { a, b, result, op, sym, mixed } = ex;
  const show = (x) => (mixed ? x.toString() : x.improper());
  const res = result.d !== 1 && result.n > result.d ? `${result.improper()} = ${result}` : result.improper();
  const sc = {};
  // "So the answer is 12/6, which simplifies to 2." / "... 35/4, or 8 3/4 as a mixed number."
  const finish = (raw) => {
    const mixedForm = result.d !== 1 && result.n > result.d ? `, or ${result} as a mixed number` : "";
    return raw === result.improper() ? `So the answer is ${raw}${mixedForm}.` : `So we get ${raw}, which simplifies to ${result.improper()}${mixedForm}.`;
  };

  // walkthrough1: set the problem up
  if (mixed) {
    sc.walkthrough1 = { block: "worked_example", labels: [ex.problem, `${show(a)} = ${a.improper()}`, `${show(b)} = ${b.improper()}`],
      narration: `Let's work out ${ex.problem}. First, turn each mixed number into an improper fraction: ${show(a)} = ${a.improper()} and ${show(b)} = ${b.improper()}.` };
  } else if (op === "/") {
    sc.walkthrough1 = { block: "worked_example", labels: [ex.problem, `Flip ${b.improper()} to ${b.d}/${b.n}`, `${a.improper()} × ${b.d}/${b.n}`],
      narration: `Let's work out ${ex.problem}. To divide, flip the second fraction upside down: ${b.improper()} becomes ${b.d}/${b.n}. Now it is a multiplication: ${a.improper()} × ${b.d}/${b.n}.` };
  } else if (op === "+" || op === "-") {
    const L = (a.d * b.d) / gcd(a.d, b.d);
    sc.walkthrough1 = { block: "worked_example", labels: [ex.problem, `Same bottom: ${L}`, `${a.n * (L / a.d)}/${L} ${sym} ${b.n * (L / b.d)}/${L}`],
      narration: `Let's work out ${ex.problem}. The bottom numbers must match first, so we use ${L}. That makes it ${a.n * (L / a.d)}/${L} ${sym} ${b.n * (L / b.d)}/${L}.` };
  } else {
    sc.walkthrough1 = { block: "worked_example", labels: [ex.problem, "Tops × tops", "Bottoms × bottoms"],
      narration: `Let's work out ${ex.problem}. To multiply fractions, you multiply the top numbers together. Then you multiply the bottom numbers together.` };
  }

  // walkthrough2: carry it through to the answer
  if (op === "*" || op === "/") {
    const [n1, d1, n2, d2] = op === "*" ? [a.n, a.d, b.n, b.d] : [a.n, a.d, b.d, b.n];
    sc.walkthrough2 = { block: "worked_example", labels: [`${n1} × ${n2} = ${n1 * n2}`, `${d1} × ${d2} = ${d1 * d2}`, `= ${res}`],
      narration: `Multiply the tops: ${n1} × ${n2} = ${n1 * n2}. Multiply the bottoms: ${d1} × ${d2} = ${d1 * d2}. ` +
        finish(`${n1 * n2}/${d1 * d2}`) };
  } else {
    const L = (a.d * b.d) / gcd(a.d, b.d), x = a.n * (L / a.d), y = b.n * (L / b.d), top = op === "+" ? x + y : x - y;
    sc.walkthrough2 = { block: "worked_example", labels: [`Tops: ${x} ${sym} ${y} = ${top}`, `Bottom stays ${L}`, `= ${res}`],
      narration: `Now ${op === "+" ? "add" : "subtract"} just the tops: ${x} ${sym} ${y} = ${top}. The bottom stays ${L}. ` + finish(`${top}/${L}`) };
  }

  // hook: the classic mistake for this kind of sum, shown with the real numbers
  if (mixed && op === "*") {
    const wa = Math.trunc(a.n / a.d), wb = Math.trunc(b.n / b.d), fa = new Q(a.n % a.d, a.d), fb = new Q(b.n % b.d, b.d);
    const wrong = new Q(wa * wb, 1).add(fa.mul(fb));
    sc.hook = { block: "misconception", labels: ["Multiply wholes and parts apart", "Make improper fractions first", `${wrong} is not ${result}`],
      narration: `A common mistake is to multiply the whole numbers and the fractions separately. That gives ${wa} × ${wb} = ${wa * wb} and ${fa} × ${fb} = ${fa.mul(fb)}, so ${wrong}, which is wrong. Always make improper fractions first, and you get ${result}.` };
  } else if (op === "*") {
    sc.hook = { block: "misconception", labels: ["Multiplying always makes bigger", "Here the answer gets smaller", "A part of a part"],
      narration: `Many people think multiplying always makes a number bigger. But ${result.improper()} is smaller than both ${a.improper()} and ${b.improper()}. That's because you are taking a part of a part.` };
  } else if (op === "/") {
    sc.hook = { block: "misconception", labels: ["Flip the first fraction", "Flip only the second", "It's the one you divide by"],
      narration: `A common mistake is flipping the wrong fraction. Only the second fraction gets flipped, because it's the one you divide by. Then you multiply as normal.` };
  } else {
    sc.hook = { block: "misconception", labels: [`${op === "+" ? "Add" : "Subtract"} the bottoms too`, `${op === "+" ? "Add" : "Subtract"} only the tops`, "Bottoms show the part size"],
      narration: `A common mistake is to ${op === "+" ? "add" : "subtract"} the bottom numbers too. Only the tops change, once the bottoms match. The bottom number tells you the size of each part, and that stays the same.` };
  }

  // closing: the key idea, then a new problem to try (answer not given away)
  const key = {
    "*": mixed ? "To multiply mixed numbers, turn them into improper fractions, then multiply the tops and the bottoms." : "To multiply fractions, multiply the tops, then multiply the bottoms.",
    "/": "To divide fractions, flip the second one and multiply.",
    "+": "To add fractions, make the bottoms match, then add the tops.",
    "-": "To subtract fractions, make the bottoms match, then subtract the tops.",
  }[op];
  sc.closing = { block: "question_prompt", labels: [`What is ${q.problem}?`, mixed ? "Improper fractions first" : op === "/" ? "Flip, then multiply" : op === "*" ? "Tops, then bottoms" : "Match the bottoms"],
    narration: `${key} Now you try: what is ${q.problem}?` };
  return sc;
}

/* ------------------------------------------------------------------ saying maths out loud */
const DEN = { 2: ["half", "halves"], 3: ["third", "thirds"], 4: ["quarter", "quarters"], 5: ["fifth", "fifths"], 6: ["sixth", "sixths"],
  7: ["seventh", "sevenths"], 8: ["eighth", "eighths"], 9: ["ninth", "ninths"], 10: ["tenth", "tenths"], 12: ["twelfth", "twelfths"] };
const fracWords = (n, d) => (DEN[d] ? `${n === 1 ? "one" : n} ${DEN[d][n === 1 ? 0 : 1]}` : `${n} over ${d}`);

/** Text for the narrator: "1 1/2 × 3/4 = 9/8" -> "1 and a half times 3 quarters equals 9 eighths". Captions keep the symbols. */
export function speakable(text) {
  return String(text)
    .replace(/\b(\d+)\s+(\d+)\/(\d+)\b/g, (_, w, n, d) => (+n === 1 && +d === 2 ? `${w} and a half` : `${w} and ${fracWords(+n, +d)}`))
    .replace(/\b(\d+)\/(\d+)\b/g, (_, n, d) => fracWords(+n, +d))
    .replace(/\s*×\s*/g, " times ").replace(/\s*÷\s*/g, " divided by ")
    .replace(/\s+[−–]\s+/g, " minus ").replace(/\s+\+\s+/g, " plus ").replace(/\s*=\s*/g, " equals ");
}
