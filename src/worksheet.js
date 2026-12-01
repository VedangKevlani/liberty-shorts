// A printable worksheet for a shelf video, built from its lesson file (src/lessonfile.js): no AI, works on every device.
// It opens in a new tab with a Print button. Page 1 is for the student; page 2 is the answers, for the teacher.
//   1. Match the key words to their meanings.
//   2. Maths topics: four fresh sums, worked out exactly by the app (src/maths.js). Other topics: number the
//      lesson's steps in order.
//   3. Fill the gap in the big idea.
//   4. The lesson's own closing question.
//   5. One thing you learned, in your own words.
// Nothing is sent anywhere; the sheet is made in this browser.
import { workedExample } from "./maths.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
/** A shuffled order of 0..n-1 that isn't the starting order (when n > 1). */
const mixed = (n) => { const idx = [...Array(n).keys()]; let o = shuffle(idx); for (let k = 0; k < 10 && n > 1 && o.every((x, i) => x === i); k++) o = shuffle(idx); return o; };
const LETTERS = "ABCDEFGH";

/** Is there enough in this lesson file for a worksheet? */
export function hasWorksheet(rec) {
  if (!rec) return false;
  const words = (rec.words || []).filter((w) => w.word && w.meaning).length;
  return words >= 2 || !!rec.question || (rec.steps || []).filter(Boolean).length >= 3;
}

/** The big idea with one important word blanked out: {text, word} (a key word if one is in it, else its longest word). */
function gap(key, words) {
  if (!key) return null;
  const tokens = key.split(/(\s+)/);
  const clean = (t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  const keyWords = words.map((w) => w.word.toLowerCase());
  let at = tokens.findIndex((t) => keyWords.includes(clean(t).toLowerCase()));
  if (at < 0) {
    let best = -1;
    tokens.forEach((t, i) => { const c = clean(t); if (c.length >= 5 && /^\p{L}+$/u.test(c) && (best < 0 || c.length > clean(tokens[best]).length)) best = i; });
    at = best;
  }
  if (at < 0) return null;
  const word = clean(tokens[at]), i = tokens[at].indexOf(word);
  const blank = `${esc(tokens[at].slice(0, i))}<span class="gap">${"&nbsp;".repeat(Math.max(10, word.length * 2))}</span>${esc(tokens[at].slice(i + word.length))}`;
  return { text: tokens.map((t, i) => (i === at ? blank : esc(t))).join(""), word };
}

/** Up to n different fresh sums for a maths topic, or [] for other topics. */
function sums(topic, avoid, n = 4) {
  const out = [], seen = new Set([avoid]);
  for (let k = 0; out.length < n && k < 40; k++) {
    const ex = workedExample(topic || "");
    if (!ex) return [];
    if (seen.has(ex.problem)) continue;
    seen.add(ex.problem); out.push(ex);
  }
  return out;
}

/** The worksheet as a whole HTML page. */
export function worksheetHTML(rec, title = rec.title) {
  const words = (rec.words || []).filter((w) => w.word && w.meaning).slice(0, 5);
  const steps = (rec.steps || []).filter(Boolean);
  const maths = sums(rec.topic, rec.question && rec.question.replace(/^What is |\?$/g, ""));
  const big = gap(rec.key, words);
  const parts = [], answers = [];
  let no = 0;
  const part = (tint, heading, body, answer) => {
    no++;
    parts.push(`<section class="part t${tint}"><h2><span class="n">${no}</span>${heading}</h2>${body}</section>`);
    if (answer) answers.push(`<li><b>${no}. ${heading}</b><div>${answer}</div></li>`);
  };

  if (words.length >= 2) {
    const order = mixed(words.length);   // order[k]: which word's meaning is shown as letter k
    part(1, "Key words", `<p class="how">Write the letter of the right meaning in each box.</p>
      <div class="match"><ol class="words">${words.map((w) => `<li><span class="box"></span><b>${esc(w.word)}</b></li>`).join("")}</ol>
      <ol class="meanings">${order.map((m, k) => `<li><b>${LETTERS[k]}</b> ${esc(words[m].meaning)}</li>`).join("")}</ol></div>`,
      `<p>${words.map((w, i) => `${esc(w.word)}: <b>${LETTERS[order.indexOf(i)]}</b>`).join(" · ")}</p>`);
  }
  if (maths.length) {
    const ask = (ex) => (ex.kind === "placevalue" ? `What is ${esc(ex.problem)}?` : `${esc(ex.problem)} =`);
    part(2, "Try these", `<p class="how">${maths[0].kind === "placevalue" ? "Find each value." : "Work out each one. Show your working, and give the answer in its simplest form."}</p>
      <ol class="sums">${maths.map((ex) => `<li><span class="q">${ask(ex)}</span><span class="line"></span></li>`).join("")}</ol>`,
      `<ol>${maths.map((ex) => `<li>${ask(ex)} <b>${esc(ex.answer)}</b>${ex.answerImproper && ex.answerImproper !== ex.answer ? ` (or ${esc(ex.answerImproper)})` : ""}</li>`).join("")}</ol>`);
  } else if (steps.length >= 3 && steps.length <= 6) {
    const order = mixed(steps.length);
    part(2, "Steps in order", `<p class="how">Number the steps 1, 2, 3… in the order they happen.</p>
      <ul class="steps">${order.map((s) => `<li><span class="box"></span>${esc(steps[s])}</li>`).join("")}</ul>`,
      `<ol>${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>`);
  }
  if (big) {
    part(3, "The big idea", `<p class="how">Fill the gap.</p><p class="big">${big.text}</p>`, `<p>${esc(big.word)}</p>`);
  }
  if (rec.question) {
    part(4, "Think about it", `<p class="big">${esc(rec.question)}</p><div class="lines"><span></span><span></span></div>`,
      rec.answer ? `<p>${esc(rec.answer)}</p>` : "");
  }
  part(5, "In your own words", `<p class="how">Write one thing you learned from the video.</p><div class="lines"><span></span><span></span><span></span></div>`);

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Worksheet: ${esc(title)}</title>
<style>
  @page { margin: 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px/1.45 "Atkinson Hyperlegible", Verdana, Arial, sans-serif; color: #17202a; background: #f2f3ef;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { max-width: 780px; margin: 0 auto; background: #fff; padding: 28px 34px 34px; }
  .bar { display: flex; gap: 12px; justify-content: center; padding: 14px; position: sticky; top: 0; background: #f2f3ef; }
  .bar button { font: inherit; font-weight: 700; padding: 10px 22px; border-radius: 999px; border: 0; background: #0a6aa6; color: #fff; cursor: pointer; }
  .bar button.ghost { background: #fff; color: #0a6aa6; box-shadow: inset 0 0 0 2px #0a6aa6; }
  header { display: flex; justify-content: space-between; align-items: flex-end; gap: 18px; border-bottom: 4px solid #0a6aa6; padding-bottom: 10px; }
  .kicker { margin: 0; font-size: 13px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #0a6aa6; }
  h1 { margin: 2px 0 0; font-size: 26px; line-height: 1.15; }
  .who { font-size: 14px; white-space: nowrap; }
  .who span { display: inline-block; width: 150px; border-bottom: 1.5px solid #17202a; margin-left: 4px; }
  .part { margin-top: 18px; padding: 12px 16px 14px; border-left: 8px solid var(--c); border-radius: 6px; background: var(--bg); break-inside: avoid; }
  .t1 { --c: #0a6aa6; --bg: #eef6fb; } .t2 { --c: #d9480f; --bg: #fff3ec; } .t3 { --c: #2b8a3e; --bg: #effaf1; }
  .t4 { --c: #7048e8; --bg: #f3f0ff; } .t5 { --c: #c2255c; --bg: #fff0f6; }
  h2 { margin: 0 0 6px; font-size: 19px; display: flex; align-items: center; gap: 10px; }
  .n { display: inline-grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--c); color: #fff; font-size: 15px; }
  .how { margin: 0 0 8px; color: #46525e; font-size: 14px; }
  .match { display: grid; grid-template-columns: 1fr 1.6fr; gap: 18px; }
  ol, ul { margin: 0; padding: 0; list-style: none; }
  .words li, .steps li { display: flex; align-items: center; gap: 10px; margin: 8px 0; }
  .meanings li { margin: 8px 0; }
  .meanings b { display: inline-block; min-width: 22px; color: var(--c); }
  .box { flex: none; width: 30px; height: 30px; border: 2px solid var(--c); border-radius: 6px; background: #fff; }
  .sums { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 24px; counter-reset: s; }
  .sums li { display: flex; align-items: flex-end; gap: 8px; font-size: 18px; counter-increment: s; }
  .sums li::before { content: counter(s) "."; color: var(--c); font-weight: 700; }
  .sums .line { flex: 1; border-bottom: 1.5px solid #17202a; height: 30px; }
  .big { margin: 4px 0; font-size: 18px; }
  .gap { display: inline-block; border-bottom: 1.5px solid #17202a; }
  .lines span { display: block; height: 34px; border-bottom: 1.5px solid #9aa5b1; }
  .answers { break-before: page; margin-top: 34px; }
  .answers h2 { font-size: 20px; border-bottom: 3px solid #17202a; padding-bottom: 6px; }
  .answers > ol > li { margin: 12px 0; }
  .answers ol ol { list-style: decimal; padding-left: 22px; }
  .answers p { margin: 4px 0; }
  footer { margin-top: 20px; font-size: 12px; color: #6b7682; }
  @media print { body { background: #fff; } .bar { display: none; } .sheet { padding: 0; max-width: none; } }
  @media (max-width: 560px) { .match, .sums { grid-template-columns: 1fr; } header { flex-direction: column; align-items: flex-start; } .sheet { padding: 20px; } }
</style></head><body>
<div class="bar"><button type="button" onclick="print()">Print</button><button type="button" class="ghost" onclick="document.querySelector('.answers').hidden = !document.querySelector('.answers').hidden; this.textContent = document.querySelector('.answers').hidden ? 'Show the answers' : 'Hide the answers'">Hide the answers</button></div>
<main class="sheet">
  <header><div><p class="kicker">Liberty Shorts · Worksheet</p><h1>${esc(title)}</h1></div>
    <div class="who">Date<span></span></div></header>
  ${parts.join("\n  ")}
  <footer>Watch the video “${esc(title)}” on the Liberty Shorts shelves, then try this sheet.</footer>
  <section class="answers"><h2>Answers (for the teacher)</h2><ol>${answers.join("")}</ol></section>
</main></body></html>`;
}

/** A new tab to put a worksheet in later, opened now: browsers only allow a new tab straight after a click, so a page
 *  that still has to fetch the lesson opens the tab first (with a "making it" note), then fills it. null if blocked. */
export function worksheetTab() {
  const w = window.open("", "_blank");
  if (w) w.document.write('<p style="font: 18px system-ui, sans-serif; padding: 24px">Making the worksheet…</p>');
  return w;
}

/** Open the worksheet in a new tab (or in `win`, from worksheetTab()); if pop-ups are blocked, save it as a file to
 *  open and print. */
export function openWorksheet(rec, video = {}, win = null) {
  const title = video.title || rec.title || rec.topic || "Lesson";
  const html = worksheetHTML(rec, title);
  const w = win || window.open("", "_blank");
  if (w) { w.document.open(); w.document.write(html); w.document.close(); return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  a.download = `${title.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "lesson"}-worksheet.html`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
