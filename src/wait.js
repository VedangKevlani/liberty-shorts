// Waiting room: what a student does while the lesson is written and voiced (1-3 minutes on a laptop).
// Activities are picked for the topic: quick sums for maths, word games for everything, and two built from the
// lesson's own teaching notes once they exist (match each word to its meaning, and the lesson's question).
// All plain DOM: almost no CPU/GPU, which the lesson writer and the voice need. Nothing is stored anywhere.
import { obj, Defs } from "../../design-lab/src/art/objects.js";
import { triviaFor } from "./trivia.js";
import { placeValueExample } from "./maths.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));

const MATH = /\b(place value|digit|fraction|numerator|denominator|multipl|times|divid|division|add|addition|subtract|minus|number|equation|decimal|percent|algebra|geometry|angle|area|perimeter|sum|maths?|arithmetic|integer|ratio|graph|shape|triangle|square|prime|factor)/i;
const STOP = new Set("the a an and or of to in on is are how why what when where which who does do did can with for from into about make makes made work works it its this that these those".split(" "));

const MESSAGES = {
  notes: ["Great topic! Reading up on it now.", "Finding the most important ideas for you.", "Checking the facts so your video gets it right."],
  script: ["Writing your lesson, scene by scene.", "Choosing pictures that explain it best.", "Keeping it short and easy to follow."],
  voice: ["Recording the narrator's voice.", "Adding the voice to every scene.", "Nearly there. Your video is almost ready!"],
};

const KINDS = ["hopper", "press", "gearbox", "pot", "oven", "jar", "stall", "tower", "house", "bridge", "server", "laptop",
  "cell", "leaf", "sprout", "plant", "tree", "droplet", "cloud", "signpost", "mailbox", "scale", "crate", "bowl"];
const ACCENTS = ["#0A6AA6", "#A84F00", "#2E8A63", "#7A4FB0", "#B8466A", "#1F8A96", "#8A6A12", "#C2552E"];
function art(kind, i) {
  const defs = new Defs(`mg${i}`);
  const o = obj(kind, { defs, seed: 11 + i, salt: kind, accent: ACCENTS[i % ACCENTS.length], s: 1 });
  const w = o.w || 120, h = o.h || 140, pad = 14;
  return `<svg viewBox="${-w / 2 - pad} ${-h - pad} ${w + pad * 2} ${h + pad * 2}" aria-hidden="true">${defs.toString()}${o.svg}</svg>`;
}

// what the lesson writer is doing right now (planner steps), shown once the time estimate has run out
const STEPS = { check: "checking your topic is right for school", notes: "reading up on your topic", write: "writing your lesson",
  factcheck: "checking every fact", fix: "fixing a part that wasn't quite right", voice: "recording the voice" };
const STALL_S = 120;   // no progress at all for this long: the graphics chip has probably stopped

const fmtTime = (s) => (s >= 90 ? `about ${Math.round(s / 60)} minutes` : s >= 50 ? "about a minute" : s >= 20 ? `about ${Math.round(s / 10) * 10} seconds` : "a few seconds");

/* ------------------------------------------------------------------ fractions for the sums game */
function parseNum(s) {
  s = s.trim().replace(/\s+/g, " ");
  let m;
  if ((m = s.match(/^(-?\d+) (\d+)\/(\d+)$/))) return +m[1] + (+m[2] / +m[3]) * (m[1].startsWith("-") ? -1 : 1);
  if ((m = s.match(/^(-?\d+)\/(\d+)$/))) return +m[1] / +m[2];
  if (/^-?\d+(\.\d+)?$/.test(s)) return +s;
  return NaN;
}
function fracStr(n, d) {
  const g = gcd(n, d); n /= g; d /= g;
  if (d === 1) return String(n);
  return n > d ? `${Math.floor(n / d)} ${n % d}/${d}` : `${n}/${d}`;
}

export class WaitingRoom {
  constructor() {
    this.guess = "";
    this.notes = null;
    $("watch").addEventListener("click", () => this.onWatch && this.onWatch());
    $("acts").addEventListener("click", (e) => { const b = e.target.closest("button[data-act]"); if (b) this.show(b.dataset.act); });
    setInterval(() => this.tickETA(), 1000);
  }

  open(topic, onWatch) {
    this.topic = topic; this.onWatch = onWatch; this.notes = null;
    this.isMath = MATH.test(topic);
    this.guess = ""; this.phase = "notes"; this.msgI = 0; this.eta = null; this.step = "check"; this.aliveAt = performance.now();
    $("wait").hidden = false; $("ready").hidden = true; $("eta").hidden = false;
    this.setProgress(0.02);
    this.setMessage();
    this.renderTabs();
    this.show(this.isMath ? "sums" : "pairs");
  }

  close() { $("wait").hidden = true; }

  /* ------------------------------------------------------------ status: progress, ETA, encouragement */
  setProgress(f) { if (f != null) $("waitBar").style.width = `${Math.round(Math.max(0.02, Math.min(1, f)) * 100)}%`; }

  setPhase(phase) { if (phase !== this.phase) { this.phase = phase; this.msgI = 0; this.setMessage(); } }

  setMessage() {
    const list = MESSAGES[this.phase] || MESSAGES.notes;
    $("waitMsg").textContent = list[this.msgI % list.length];
  }

  /** Work happened (a token was written or a sentence voiced). step: see STEPS. */
  alive(step) { if (step) this.step = step; this.aliveAt = performance.now(); }

  /** Seconds until the video can be watched (re-estimated by the app as work progresses). */
  setETA(seconds) { this.eta = Math.max(3, seconds); this.etaAt = performance.now(); this.tickETA(); }

  tickETA() {
    if ($("wait").hidden || this.eta == null || !$("ready").hidden) return;
    const left = this.eta - (performance.now() - this.etaAt) / 1000;
    const idle = (performance.now() - this.aliveAt) / 1000;
    $("eta").classList.toggle("late", idle > STALL_S);
    if (idle > STALL_S) $("eta").textContent = `Nothing has changed for ${Math.round(idle / 60)} minutes, so the computer may have stopped working on it. Close other tabs, reload the page and try again.`;
    else if (left > 4) $("eta").textContent = `Ready to watch in ${fmtTime(left)}`;
    else $("eta").textContent = `Taking a little longer than usual. Still working: ${STEPS[this.step] || "nearly done"}…`;
    // a new encouraging line every 8 s
    if (!this._msgAt || performance.now() - this._msgAt > 8000) { this._msgAt = performance.now(); this.msgI++; this.setMessage(); }
  }

  ready() {
    this.setProgress(1);
    $("eta").hidden = true;
    $("waitMsg").textContent = "Your video is ready! The last parts finish while you watch.";
    $("ready").hidden = false;
  }

  /** The lesson's teaching notes have arrived: unlock the activities built from them. */
  setNotes(notes) {
    this.notes = notes;
    this.renderTabs(true);
    if (this.current === "scramble") this.show("scramble");   // more words now
  }

  /* ------------------------------------------------------------ activities */
  activities() {
    const n = this.notes;
    return [
      this.isMath && { id: "sums", name: "Quick sums" },
      { id: "trivia", name: "Trivia", fresh: !!n },
      { id: "pairs", name: "Match the pairs" },
      { id: "scramble", name: "Unscramble" },
      { id: "guess", name: "Make a guess" },
      n && n.words.length >= 2 && { id: "words", name: "Word match", fresh: true },
      n && n.question && { id: "quiz", name: "Brain teaser", fresh: true },
    ].filter(Boolean);
  }

  renderTabs(announce) {
    const list = this.activities();
    $("acts").innerHTML = list.map((a) => `<button type="button" role="tab" data-act="${a.id}" aria-selected="${a.id === this.current}">
      ${esc(a.name)}${a.fresh && announce ? '<span class="new">New</span>' : ""}</button>`).join("");
  }

  show(id) {
    this.current = id;
    document.querySelectorAll("#acts button").forEach((b) => b.setAttribute("aria-selected", b.dataset.act === id));
    const el = $("act");
    el.innerHTML = "";
    ({ trivia: () => this.trivia(el), sums: () => this.sums(el), pairs: () => this.pairs(el), scramble: () => this.scramble(el), guess: () => this.guessAct(el),
       words: () => this.wordMatch(el), quiz: () => this.quiz(el) })[id]();
  }

  // Trivia: questions from the lesson's notes first, then a hand-checked bank for the topic's subject
  trivia(el) {
    const qs = triviaFor(this.topic, this.notes);
    let i = 0, score = 0, answered = 0;
    el.innerHTML = `<div class="mg-top"><h3 class="wait-h">Trivia</h3><span class="small">Score: <b id="trs">0</b> out of <b id="trn">0</b></span></div>
      <p class="tr-tag" id="trtag"></p><p class="quiz-q" id="trq"></p>
      <div class="tr-opts" id="tro"></div><p class="sum-fb" id="trfb" role="status"></p>
      <button type="button" class="btn primary small" id="trnext" hidden>Next question</button>`;
    const draw = () => {
      const q = qs[i % qs.length];
      const opts = shuffle(q.o.map((t, k) => ({ t, ok: k === 0 })));
      $("trtag").textContent = q.fromLesson ? "From your lesson" : "";
      $("trq").textContent = q.q;
      $("tro").innerHTML = opts.map((x) => `<button type="button" data-ok="${x.ok}">${esc(x.t)}</button>`).join("");
      $("trfb").textContent = ""; $("trfb").className = "sum-fb"; $("trnext").hidden = true;
      $("tro").onclick = (e) => {
        const b = e.target.closest("button");
        if (!b || !$("trnext").hidden) return;
        answered++; $("trn").textContent = String(answered);
        $("tro").querySelectorAll("button").forEach((x) => { x.disabled = true; if (x.dataset.ok === "true") x.classList.add("right"); });
        if (b.dataset.ok === "true") {
          score++; $("trs").textContent = String(score);
          $("trfb").textContent = ["Correct!", "Yes, well done!", "Spot on!"][score % 3] + (q.why ? " " + q.why : "");
          $("trfb").className = "sum-fb ok";
        } else {
          b.classList.add("wrong");
          $("trfb").textContent = `Good try! The answer is ${q.o[0]}.` + (q.why ? " " + q.why : "");
          $("trfb").className = "sum-fb no";
        }
        $("trnext").hidden = false; $("trnext").focus();
      };
    };
    $("trnext").onclick = () => { i++; draw(); };
    draw();
  }

  // Make a guess: shown back after the video
  guessAct(el) {
    const about = this.topic.replace(/[?.!]+$/, "").replace(/^(how|why|what|when|where)\b/i, (m) => m.toLowerCase());
    el.innerHTML = `<h3 class="wait-h">What do you already know about ${esc(about)}?</h3>
      <textarea id="guess" rows="3" maxlength="200" placeholder="Write what you think. It's fine to guess!">${esc(this.guess)}</textarea>
      <p class="small">After the video you'll see your guess again. Were you right?</p>`;
    $("guess").addEventListener("input", (e) => { this.guess = e.target.value.trim(); });
  }

  // Quick sums: maths topics. Fractions get fraction problems; otherwise times tables or adding.
  sums(el) {
    const t = this.topic.toLowerCase();
    const make = () => {
      if (/fraction|numerator|denominator|mixed|improper/.test(t)) {
        let [a, b, c, d] = [rnd(1, 5), rnd(2, 6), rnd(1, 5), rnd(2, 6)];
        if (a >= b) a = rnd(1, b - 1);   // proper fractions only: 4/4 is just 1, a poor practice sum
        if (c >= d) c = rnd(1, d - 1);
        return { q: `${a}/${b} × ${c}/${d}`, v: (a * c) / (b * d), show: fracStr(a * c, b * d), hint: "Multiply the tops, then multiply the bottoms." };
      }
      if (/place value|digit/.test(t)) {
        const ex = placeValueExample();
        return { q: `Value of the ${ex.digit} in ${ex.n.toLocaleString("en-GB")}`, v: ex.value, show: String(ex.value),
          hint: "Which place is it in: ones, tens, hundreds or thousands?" };
      }
      if (/divid|division/.test(t)) { const [x, y] = [rnd(2, 10), rnd(2, 10)]; return { q: `${x * y} ÷ ${x}`, v: y, show: String(y), hint: `Which number times ${x} makes ${x * y}?` }; }
      if (/multipl|times/.test(t)) { const [x, y] = [rnd(2, 12), rnd(2, 12)]; return { q: `${x} × ${y}`, v: x * y, show: String(x * y), hint: `Count up in ${x}s.` }; }
      const [x, y] = [rnd(10, 60), rnd(5, 39)];
      return Math.random() < 0.5 ? { q: `${x} + ${y}`, v: x + y, show: String(x + y), hint: "Add the tens, then the ones." }
                                  : { q: `${x + y} − ${y}`, v: x, show: String(x), hint: "Count back from the bigger number." };
    };
    let p = make(), right = 0, tries = 0;
    el.innerHTML = `<h3 class="wait-h">Quick sums</h3>
      <div class="sum"><span class="sum-q" id="sq"></span><span>=</span>
        <input id="sa" inputmode="text" autocomplete="off" aria-label="Your answer"><button type="button" class="btn primary small" id="sgo">Check</button></div>
      <p class="sum-fb" id="sfb" role="status"></p>
      <p class="small">Score: <b id="ssc">0</b> · <button type="button" class="link-btn" id="shint">Hint</button> · <button type="button" class="link-btn" id="sskip">New sum</button></p>`;
    const draw = () => { $("sq").textContent = p.q; $("sa").value = ""; $("sfb").textContent = ""; $("sfb").className = "sum-fb"; };
    const check = () => {
      const v = parseNum($("sa").value);
      if (isNaN(v)) { $("sfb").textContent = "Type a number, like 6 or 3/4 or 1 1/2."; return; }
      tries++;
      if (Math.abs(v - p.v) < 1e-9) {
        right++; $("ssc").textContent = String(right);
        $("sfb").textContent = ["Correct!", "Yes, well done!", "Spot on!", "Brilliant!"][right % 4] + (p.show.includes("/") ? ` (${p.q} = ${p.show})` : "");
        $("sfb").className = "sum-fb ok";
        setTimeout(() => { p = make(); draw(); $("sa").focus(); }, 1200);
      } else {
        $("sfb").textContent = `Not quite. ${p.hint}`; $("sfb").className = "sum-fb no";
      }
    };
    $("sgo").onclick = check;
    $("sa").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); check(); } });
    $("shint").onclick = () => { $("sfb").textContent = p.hint; $("sfb").className = "sum-fb"; };
    $("sskip").onclick = () => { $("sfb").textContent = `It was ${p.show}.`; setTimeout(() => { p = make(); draw(); }, 900); };
    draw();
  }

  // Unscramble: words from the topic, then the lesson's key words once the notes exist
  scramble(el) {
    const words = new Set((this.topic.match(/[A-Za-z]{4,}/g) || []).map((w) => w.toLowerCase()).filter((w) => !STOP.has(w)));
    for (const w of (this.notes && this.notes.words) || []) for (const x of w.word.match(/[A-Za-z]{4,}/g) || []) words.add(x.toLowerCase());
    const list = shuffle([...words]);
    if (!list.length) list.push("learning", "curious", "science");
    let i = 0, score = 0;
    el.innerHTML = `<h3 class="wait-h">Unscramble the word</h3>
      <p class="scr" id="scw" aria-live="polite"></p>
      <div class="sum"><input id="sca" autocomplete="off" aria-label="The word"><button type="button" class="btn primary small" id="scgo">Check</button></div>
      <p class="sum-fb" id="scfb" role="status"></p>
      <p class="small">Score: <b id="scsc">0</b> · <button type="button" class="link-btn" id="schint">Hint</button> · <button type="button" class="link-btn" id="scskip">Next word</button></p>`;
    const mix = (w) => { let m = w; for (let k = 0; k < 6 && m === w; k++) m = shuffle(w.split("")).join(""); return m; };
    const draw = () => { const w = list[i % list.length]; $("scw").textContent = mix(w).toUpperCase().split("").join(" "); $("sca").value = ""; $("scfb").textContent = ""; $("scfb").className = "sum-fb"; };
    const check = () => {
      const w = list[i % list.length];
      if ($("sca").value.trim().toLowerCase() === w) {
        score++; $("scsc").textContent = String(score);
        $("scfb").textContent = "You got it!"; $("scfb").className = "sum-fb ok";
        setTimeout(() => { i++; draw(); $("sca").focus(); }, 1000);
      } else { $("scfb").textContent = "Not yet. Keep trying!"; $("scfb").className = "sum-fb no"; }
    };
    $("scgo").onclick = check;
    $("sca").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); check(); } });
    $("schint").onclick = () => { const w = list[i % list.length]; $("scfb").textContent = `It starts with "${w[0].toUpperCase()}" and has ${w.length} letters.`; $("scfb").className = "sum-fb"; };
    $("scskip").onclick = () => { $("scfb").textContent = `It was "${list[i % list.length]}".`; setTimeout(() => { i++; draw(); }, 900); };
    draw();
  }

  // Word match: the lesson's key words and their meanings (from the teaching notes)
  wordMatch(el) {
    const pairs = this.notes.words.slice(0, 4);
    const left = shuffle(pairs.map((p, i) => ({ i, t: p.word }))), right = shuffle(pairs.map((p, i) => ({ i, t: p.meaning })));
    el.innerHTML = `<h3 class="wait-h">Match each word to what it means</h3>
      <p class="small">These are words from your lesson. Pick a word, then its meaning.</p>
      <div class="wm"><div class="wm-col" id="wmL">${left.map((x) => `<button type="button" data-i="${x.i}">${esc(x.t)}</button>`).join("")}</div>
        <div class="wm-col" id="wmR">${right.map((x) => `<button type="button" data-i="${x.i}">${esc(x.t)}</button>`).join("")}</div></div>
      <p class="sum-fb" id="wmfb" role="status"></p>`;
    let pick = null, done = 0;
    $("wmL").onclick = (e) => {
      const b = e.target.closest("button"); if (!b || b.classList.contains("got")) return;
      $("wmL").querySelectorAll("button").forEach((x) => x.classList.toggle("sel", x === b)); pick = b;
    };
    $("wmR").onclick = (e) => {
      const b = e.target.closest("button"); if (!b || !pick || b.classList.contains("got")) return;
      if (b.dataset.i === pick.dataset.i) {
        b.classList.add("got"); pick.classList.add("got"); pick.classList.remove("sel"); pick = null; done++;
        $("wmfb").textContent = done === pairs.length ? "All matched! You already know the key words." : "Yes, that's a match!"; $("wmfb").className = "sum-fb ok";
      } else { $("wmfb").textContent = "Not that one. Try another meaning."; $("wmfb").className = "sum-fb no"; }
    };
  }

  // Brain teaser: the lesson's own question, answered before watching
  quiz(el) {
    el.innerHTML = `<h3 class="wait-h">Brain teaser</h3>
      <p class="quiz-q">${esc(this.notes.question)}</p>
      <textarea id="qa" rows="2" maxlength="160" placeholder="Your answer"></textarea>
      <div class="quiz-row"><button type="button" class="btn ghost small" id="qshow">Show the answer</button></div>
      <p class="quiz-a" id="qans" hidden></p>`;
    $("qshow").onclick = () => {
      $("qans").hidden = false;
      $("qans").innerHTML = `<b>Answer:</b> ${esc(this.notes.answer || "Watch the video to find out!")}<br><span class="small">Did you get it? The video explains why.</span>`;
    };
  }

  // Match the pairs: the design lab's illustrations
  pairs(el) {
    el.innerHTML = `<div class="mg-top"><h3 class="wait-h">Match the pairs</h3><span class="small">Moves: <b id="mgMoves">0</b></span>
        <button type="button" class="btn ghost small" id="mgAgain">New game</button></div>
      <div class="mg-grid" id="mgGrid"></div><div class="mg-done" id="mgDone" hidden><b id="mgDoneText"></b></div>`;
    $("mgAgain").onclick = () => this.newGame();
    this.newGame();
  }

  newGame() {
    const kinds = shuffle(KINDS.slice()).slice(0, 8);
    const cards = shuffle([...kinds, ...kinds]);
    this.moves = 0; this.found = 0; this.open = []; this.lock = false;
    $("mgMoves").textContent = "0";
    $("mgDone").hidden = true;
    const grid = $("mgGrid");
    grid.innerHTML = cards.map((k, n) => `<button type="button" class="mg-card" data-k="${k}" aria-label="Hidden card ${n + 1}">
        <span class="mg-in"><span class="mg-back" aria-hidden="true"></span><span class="mg-face">${art(k, kinds.indexOf(k))}</span></span></button>`).join("");
    grid.onclick = (e) => this.flip(e.target.closest(".mg-card"));
  }

  flip(card) {
    if (!card || this.lock || card.classList.contains("up") || card.classList.contains("got")) return;
    card.classList.add("up");
    card.setAttribute("aria-label", card.dataset.k);
    this.open.push(card);
    if (this.open.length < 2) return;
    this.moves++;
    $("mgMoves").textContent = String(this.moves);
    const [a, b] = this.open;
    this.open = [];
    if (a.dataset.k === b.dataset.k) {
      a.classList.add("got"); b.classList.add("got");
      this.found++;
      if (this.found === 8) { $("mgDone").hidden = false; $("mgDoneText").textContent = `You found all 8 pairs in ${this.moves} moves!`; }
    } else {
      this.lock = true;
      setTimeout(() => {
        a.classList.remove("up"); b.classList.remove("up");
        a.setAttribute("aria-label", "Hidden card"); b.setAttribute("aria-label", "Hidden card");
        this.lock = false;
      }, 900);
    }
  }
}
