// Quick check: up to three questions straight after a shelf video, built from the video's own lesson file
// (src/lessonfile.js). Recalling the idea straight away is what makes it stick.
//   1. Match the words: each key word to its meaning.
//   2. Maths topics: a fresh sum of the same kind, worked out exactly by the app (src/maths.js), with the worked
//      steps if the answer isn't right. Other topics: put the lesson's steps in order.
//   3. The lesson's own closing question. A number answer is typed and marked exactly; any other answer is shown
//      after the child has had a think, and they say whether they got it.
// No AI, works on phones. Results stay in this browser (the last score per video, for a badge on its card); nothing
// is sent anywhere. The last screen asks "Did this video help you?": only that yes or no is sent, with the video
// (supabase/setup.sql, feedback), and this browser remembers the answer so it's asked once per video.
import { workedExample, readNumber } from "./maths.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
/** A shuffled order of 0..n-1 that isn't already the right order (when n > 1). */
const mixed = (n) => { const idx = [...Array(n).keys()]; let o = shuffle(idx); for (let k = 0; k < 10 && n > 1 && o.every((x, i) => x === i); k++) o = shuffle(idx); return o; };
const TINTS = ["a", "c", "d"];

/* ------------------------------------------------------------------ results, in this browser only */
const RESULTS = "ls-checks";
const allResults = () => { try { return JSON.parse(localStorage.getItem(RESULTS) || "{}"); } catch { return {}; } };
/** The last quick check for a video on this device: {got, of, at} or null. */
export const checkResult = (videoId) => allResults()[videoId] || null;
function saveResult(videoId, got, of) {
  const all = allResults();
  all[videoId] = { got, of, at: Date.now() };
  // keep the 300 most recent
  const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 300);
  try { localStorage.setItem(RESULTS, JSON.stringify(Object.fromEntries(keep))); } catch {}
}

/** "Did this help?": this device's answer for each video (true / false), so it's asked once. */
const HELPED = "ls-helped";
const allHelped = () => { try { return JSON.parse(localStorage.getItem(HELPED) || "{}"); } catch { return {}; } };
function saveHelped(videoId, yes) {
  const all = allHelped();
  all[videoId] = yes;
  const keep = Object.entries(all).slice(-300);
  try { localStorage.setItem(HELPED, JSON.stringify(Object.fromEntries(keep))); } catch {}
}

/* ------------------------------------------------------------------ the questions */
/** The questions for a lesson file (empty when it has nothing to ask about). */
export function checkQuestions(rec) {
  if (!rec) return [];
  const qs = [];
  const words = (rec.words || []).filter((w) => w.word && w.meaning).slice(0, 3);
  if (words.length >= 2) qs.push({ kind: "match", words, meanings: mixed(words.length), options: shuffle([...words.keys()]) });

  let sum = rec.topic ? workedExample(rec.topic) : null;
  // a different sum from the one the video asked at the end
  for (let k = 0; sum && k < 10 && rec.question.includes(sum.problem); k++) sum = workedExample(rec.topic);
  const steps = (rec.steps || []).filter(Boolean);
  if (sum) qs.push({ kind: "sum", ex: sum });
  else if (steps.length >= 3 && steps.length <= 5) qs.push({ kind: "order", steps, shown: mixed(steps.length) });

  if (rec.question) qs.push({ kind: "ask", question: rec.question, answer: rec.answer, key: rec.key, value: readNumber(rec.answer) });
  return qs;
}

/* ------------------------------------------------------------------ the panel */
export class QuickCheck {
  /** root: the element to draw in. onWatchAgain(): show the video again. onDone(): close.
   *  onHelped(videoId, yes): the answer to "Did this video help you?". */
  constructor(root, { onWatchAgain = () => {}, onDone = () => {}, onHelped = () => {} } = {}) {
    Object.assign(this, { root, onWatchAgain, onDone, onHelped });
    root.addEventListener("click", (e) => this.click(e));
    root.addEventListener("submit", (e) => { e.preventDefault(); this.act("check"); });
  }

  /** Start (or restart) the check for a lesson. Returns false if there's nothing to ask. */
  open(rec, videoId) {
    this.rec = rec; this.videoId = videoId;
    this.qs = checkQuestions(rec);
    if (!this.qs.length) return false;
    this.i = 0; this.got = 0;
    this.draw();
    return true;
  }
  get q() { return this.qs[this.i]; }

  draw() {
    const done = this.i >= this.qs.length, n = this.qs.length;
    const dots = this.qs.map((q, k) => `<span class="qc-dot ${k < this.i ? (q.right ? "right" : "wrong") : k === this.i ? "now" : ""}"></span>`).join("");
    this.root.innerHTML = done ? this.resultsHTML() : `
      <div class="qc-card tint-${TINTS[this.i % TINTS.length]}">
        <div class="qc-top"><span class="qc-kicker">Quick check · ${this.i + 1} of ${n}</span><span class="qc-dots" aria-hidden="true">${dots}</span></div>
        ${this[`${this.q.kind}HTML`](this.q)}
        <p class="qc-feedback" id="qcFeedback" aria-live="polite"></p>
        <div class="qc-actions"></div>
      </div>`;
    if (!done) this.actions();
    const focus = this.root.querySelector("input, button");
    if (focus) focus.focus({ preventScroll: true });
  }

  /** The buttons under the question, for where it's up to. */
  actions() {
    const q = this.q, box = this.root.querySelector(".qc-actions");
    const last = this.i === this.qs.length - 1;
    if (q.answered) {
      box.innerHTML = `<button type="button" class="btn primary" data-act="next">${last ? "See how I did" : "Next question"}</button>`;
    } else if (q.kind === "ask" && !q.value) {
      box.innerHTML = q.revealed
        ? `<button type="button" class="btn primary" data-act="yes">Yes, I got it</button><button type="button" class="btn ghost" data-act="no">Not yet</button>`
        : `<button type="button" class="btn primary" data-act="reveal">Show the answer</button>`;
    } else if (q.kind === "match") {
      box.innerHTML = `<button type="button" class="btn primary" data-act="check" ${Object.keys(q.pick || {}).length === q.words.length ? "" : "disabled"}>Check</button>`;
    } else if (q.kind === "order") {
      box.innerHTML = `<button type="button" class="btn ghost" data-act="clear" ${(q.seq || []).length ? "" : "disabled"}>Start again</button>
        <button type="button" class="btn primary" data-act="check" ${(q.seq || []).length === q.steps.length ? "" : "disabled"}>Check</button>`;
    } else box.innerHTML = "";   // typed answers: the form's own Check button
  }

  /* ---------------------------------------------------------------- 1. match the words */
  matchHTML(q) {
    const pick = q.pick || {};
    return `<h3 class="qc-q">Match each word to what it means.</h3>
      <ol class="qc-match">${q.meanings.map((m) => {
        const mark = q.answered ? (pick[m] === m ? "right" : "wrong") : "";
        return `<li class="${mark}"><p class="qc-meaning">${esc(q.words[m].meaning)}</p>
          <div class="qc-opts" role="group" aria-label="${esc(q.words[m].meaning)}">${q.options.map((w) => `
            <button type="button" class="qc-opt ${q.answered && w === m ? "is-right" : ""}" data-m="${m}" data-w="${w}" aria-pressed="${pick[m] === w}"
              ${q.answered ? "disabled" : ""}>${esc(q.words[w].word)}</button>`).join("")}</div>
          ${mark === "wrong" ? `<p class="qc-fix">It's <b>${esc(q.words[m].word)}</b>.</p>` : ""}</li>`;
      }).join("")}</ol>`;
  }

  /* ---------------------------------------------------------------- 2a. put the steps in order */
  orderHTML(q) {
    const seq = q.seq || [];
    if (q.answered) {
      return `<h3 class="qc-q">Put the steps in order.</h3>
        <ol class="qc-order done">${q.steps.map((s, k) => `<li class="${seq[k] === k ? "right" : "wrong"}"><span class="qc-num">${k + 1}</span><span>${esc(s)}</span></li>`).join("")}</ol>`;
    }
    return `<h3 class="qc-q">Put the steps in order.</h3><p class="qc-hint">Tap the first step, then the next, and so on.</p>
      <ul class="qc-order">${q.shown.map((s) => {
        const at = seq.indexOf(s);
        return `<li><button type="button" class="qc-step" data-s="${s}" aria-pressed="${at >= 0}">
          <span class="qc-num">${at >= 0 ? at + 1 : ""}</span><span>${esc(q.steps[s])}</span></button></li>`;
      }).join("")}</ul>`;
  }

  /* ---------------------------------------------------------------- 2b. a fresh sum (maths) */
  sumHTML(q) {
    const ask = q.ex.kind === "placevalue" ? `What is ${q.ex.problem}?` : `Work it out: ${q.ex.problem} = ?`;
    return `<h3 class="qc-q">Try one yourself.</h3><p class="qc-sum">${esc(ask)}</p>${this.typedHTML(q, q.ex.kind === "placevalue" ? "For example: 300" : "For example: 3/4 or 2 1/4")}
      ${q.answered && !q.right ? `<div class="qc-steps"><p><b>Here's how:</b></p><ol>${q.ex.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol></div>` : ""}`;
  }

  /* ---------------------------------------------------------------- 3. the lesson's own question */
  askHTML(q) {
    const idea = q.key ? `<p class="qc-idea"><b>Big idea:</b> ${esc(q.key)}</p>` : "";
    if (q.value) {
      return `<h3 class="qc-q">${esc(q.question)}</h3>${this.typedHTML(q, "Type your answer")}${q.answered ? idea : ""}`;
    }
    return `<h3 class="qc-q">${esc(q.question)}</h3>
      ${q.revealed || q.answered
        ? `<div class="qc-reveal">${q.answer ? `<p><b>Answer:</b> ${esc(q.answer)}</p>` : ""}${idea}</div>${q.answered ? "" : `<p class="qc-hint">Did you get it?</p>`}`
        : `<p class="qc-hint">Think of your answer. You can say it out loud. Then tap Show the answer.</p>`}`;
  }

  /** A box for a number answer, with its own Check button. */
  typedHTML(q, placeholder) {
    return `<form class="qc-typed" novalidate>
      <label class="sr" for="qcIn">Your answer</label>
      <input id="qcIn" class="inp" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(placeholder)}"
        value="${esc(q.typed || "")}" ${q.answered ? "disabled" : ""}>
      ${q.answered ? "" : `<button type="submit" class="btn primary">Check</button>`}</form>`;
  }

  /* ---------------------------------------------------------------- the end */
  resultsHTML() {
    const n = this.qs.length, got = this.got;
    const say = got === n ? "Brilliant! You got them all." : got * 2 >= n ? "Good work! Watch again to get the rest." : "Good try. Watch it again, then have another go.";
    return `<div class="qc-card qc-end tint-c">
      <p class="qc-kicker">Quick check</p>
      <p class="qc-stars" aria-hidden="true">${this.qs.map((q, k) => `<span class="${q.right ? "on" : ""}" style="--k:${k}">★</span>`).join("")}</p>
      <h3 class="qc-score">You got ${got} of ${n}</h3>
      <p class="qc-say">${say}</p>
      ${this.helpedHTML()}
      <div class="qc-actions">
        <button type="button" class="btn ghost" data-act="watch">Watch again</button>
        <button type="button" class="btn ghost" data-act="again">Try new questions</button>
        <button type="button" class="btn primary" data-act="done">Done</button>
      </div></div>`;
  }

  /** "Did this video help you?", or thanks once it's answered on this device. */
  helpedHTML() {
    const said = allHelped()[this.videoId];
    if (said !== undefined) return `<p class="qc-helped done" role="status">${said ? "Thanks! You said this video helped." : "Thanks for telling us. It helps us make the videos better."}</p>`;
    return `<div class="qc-helped" role="group" aria-labelledby="qcHelpedQ">
      <p id="qcHelpedQ">Did this video help you?</p>
      <button type="button" class="qc-help-btn yes" data-helped="1"><span aria-hidden="true">👍</span> Yes, it helped</button>
      <button type="button" class="qc-help-btn no" data-helped="0"><span aria-hidden="true">👎</span> Not really</button>
    </div>`;
  }

  /* ---------------------------------------------------------------- input */
  click(e) {
    const b = e.target.closest("button");
    if (!b || !this.root.contains(b) || b.disabled) return;
    const q = this.q;
    if (b.dataset.helped != null) {
      const yes = b.dataset.helped === "1";
      saveHelped(this.videoId, yes);
      this.onHelped(this.videoId, yes);
      b.closest(".qc-helped").outerHTML = this.helpedHTML();
      this.root.querySelector(".qc-helped")?.setAttribute("tabindex", "-1");
      this.root.querySelector(".qc-helped")?.focus({ preventScroll: true });
      return;
    }
    if (b.dataset.act) { if (b.type !== "submit") this.act(b.dataset.act); return; }
    if (b.dataset.w != null && q && !q.answered) {
      (q.pick ||= {})[b.dataset.m] = +b.dataset.w;
      b.parentElement.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      this.actions();
    } else if (b.dataset.s != null && q && !q.answered) {
      const s = +b.dataset.s, seq = (q.seq ||= []), at = seq.indexOf(s);
      if (at >= 0) seq.splice(at);   // tapping a numbered step takes it (and the ones after it) back
      else seq.push(s);
      this.redraw();
    }
  }

  /** Redraw the current question in place (keeps the dots and the card). */
  redraw() {
    const card = this.root.querySelector(".qc-card");
    const html = this[`${this.q.kind}HTML`](this.q);
    card.querySelectorAll(":scope > :not(.qc-top):not(.qc-feedback):not(.qc-actions)").forEach((el) => el.remove());
    card.querySelector(".qc-top").insertAdjacentHTML("afterend", html);
    this.actions();
  }

  mark(right, text) {
    const q = this.q;
    q.answered = true; q.right = right;
    if (right) this.got++;
    this.redraw();
    const fb = this.root.querySelector("#qcFeedback");
    fb.className = `qc-feedback ${right ? "right" : "wrong"}`;
    fb.textContent = text;
    this.root.querySelector("[data-act=next]")?.focus({ preventScroll: true });
  }

  act(what) {
    const q = this.q;
    if (what === "next") { this.i++; if (this.i >= this.qs.length) saveResult(this.videoId, this.got, this.qs.length); this.draw(); return; }
    if (what === "watch") { this.onWatchAgain(); return; }
    if (what === "done") { this.onDone(); return; }
    if (what === "again") { this.open(this.rec, this.videoId); return; }
    if (!q || q.answered) return;
    if (what === "clear") { q.seq = []; this.redraw(); return; }
    if (what === "reveal") { q.revealed = true; this.redraw(); return; }
    if (what === "yes") { this.mark(true, "Well done!"); return; }
    if (what === "no") { this.mark(false, "That's fine. Watch the end of the video again to see it."); return; }
    if (what !== "check") return;

    if (q.kind === "match") {
      const right = q.words.filter((_, m) => q.pick && q.pick[m] === m).length;
      this.mark(right === q.words.length, right === q.words.length ? "All right!" : `${right} of ${q.words.length} right. The right words are shown.`);
    } else if (q.kind === "order") {
      const right = q.seq.every((s, k) => s === k);
      this.mark(right, right ? "Right order!" : "Not quite. Here is the right order.");
    } else {
      // typed number: marked by its value, so 9/4, 2 1/4 and 18/8 are all right
      const input = this.root.querySelector("#qcIn"), typed = input.value.trim();
      const want = q.kind === "sum" ? readNumber(q.ex.answer) : q.value;
      const got = readNumber(typed);
      const fb = this.root.querySelector("#qcFeedback");
      if (!got) {
        fb.className = "qc-feedback wrong";
        fb.textContent = typed ? "Type a number, like 3/4, 2 1/4 or 300." : "Type your answer first.";
        input.focus();
        return;
      }
      q.typed = typed;
      const shown = q.kind === "sum" ? q.ex.answer : q.answer;
      const right = got.eq(want);
      const simplest = right && readNumber(shown) && got.toString() !== typed.replace(/\s+/g, " ") && got.improper() !== typed.replace(/\s/g, "");
      this.mark(right, right ? (simplest ? `Right! In its simplest form, that's ${shown}.` : "Right!") : `Not quite. The answer is ${shown}.`);
    }
  }
}
