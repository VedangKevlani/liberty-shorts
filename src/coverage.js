// PEP topics (#/pep, teachers): every topic in public/pep.json, by subject and grade, marked as on the shelf (a video
// on the PEP shelf matches it), asked for (an open student request matches it) or to make. "Make it" opens the
// studio with the topic, subject and any matching request filled in. A to-do list for filling the PEP shelf.
// Matching is by words, not exact titles, so a video called "Adding and subtracting fractions!" still counts.
// A topic on the shelf has a Worksheet button (src/worksheet.js), from its newest video's lesson file.
import { lessonOf } from "./store.js";
import { openWorksheet, worksheetTab } from "./worksheet.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TINTS = ["a", "b", "c", "d", "e"];
const STOP = new Set("a an and are as at be by can do does for from how i in into is it its my of on or our the their them this to we what when where which who why with you your".split(" "));

/** The words that carry a title's meaning: lower case, no accents or punctuation, no small words, no plural s. */
function words(s) {
  return new Set(String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ")
    .split(" ").filter((w) => w && !STOP.has(w)).map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)));
}
/** How alike two titles are, 0 to 1 (shared words over all words, counted from both sides). */
function alike(a, b) {
  if (!a.size || !b.size) return 0;
  let both = 0;
  a.forEach((w) => { if (b.has(w)) both++; });
  return (2 * both) / (a.size + b.size);
}
const MATCH = 0.6;

/** Put each video and each open request with the one PEP topic it matches best (within its subject), if any.
 *  texts(item): the item's titles to try (a video's topic and its title). */
function match(topics, items, texts) {
  const byTopic = new Map(topics.map((t) => [t, []]));
  for (const it of items) {
    const ws = texts(it).filter(Boolean).map(words);
    let best = null, score = MATCH - 1e-9;
    for (const t of topics) {
      if (t.subjectId && it.subject_id && t.subjectId !== it.subject_id) continue;
      const s = Math.max(0, ...ws.map((w) => alike(t.words, w)));
      if (s > score) { best = t; score = s; }
    }
    if (best) byTopic.get(best).push(it);
  }
  return byTopic;
}

export class Coverage {
  /** pep: public/pep.json. canMake(): this page can make videos now. onMake({topic, shelf_id, subject_id, request_id}). */
  constructor(store, { pep, canMake = () => false, studio = false, handheld = false, onMake = () => {} }) {
    Object.assign(this, { store, pep, canMake, studio, handheld, onMake });
    this.view = { show: "all", grade: 0 };
  }

  async show(root) {
    root.innerHTML = `<p class="loading">Loading the PEP topics…</p>`;
    try {
      const [subjects, videos, requests] = await Promise.all([
        this.store.subjects("pep"), this.store.shelfVideos("pep"),
        this.store.teacherRequests().catch(() => [])]);
      const subjectId = (name) => (subjects.find((s) => s.name.toLowerCase() === name.toLowerCase()) || {}).id || null;
      this.subjects = (this.pep.subjects || []).filter((s) => s.pep && s.topics.length).map((s) => ({
        name: s.name, id: subjectId(s.name),
        topics: s.topics.map((t) => ({ ...t, subjectId: subjectId(s.name), words: words(t.title) })),
      }));
      const all = this.subjects.flatMap((s) => s.topics);
      const vids = match(all, videos, (v) => [v.topic, v.title]);
      const asks = match(all, requests.filter((r) => r.shelf_id === "pep" && r.status === "open"), (r) => [r.topic]);
      all.forEach((t) => {
        t.videos = vids.get(t); t.requests = asks.get(t);
        t.state = t.videos.length ? "done" : t.requests.length ? "asked" : "todo";
      });
      this.root = root;
      this.draw();
    } catch (e) { root.innerHTML = `<p class="loading">${esc(e.message || "The PEP topics couldn't load.")}</p>`; }
  }

  draw() {
    const v = this.view, root = this.root, all = this.subjects.flatMap((s) => s.topics);
    const count = (list, st) => list.filter((t) => t.state === st).length;
    const pct = (k, of) => (of ? (100 * k) / of : 0);
    const bar = (list) => `<div class="cov-bar" role="img" aria-label="${count(list, "done")} on the shelf, ${count(list, "asked")} asked for, ${count(list, "todo")} to make">
      <span class="done" style="width:${pct(count(list, "done"), list.length)}%"></span><span class="asked" style="width:${pct(count(list, "asked"), list.length)}%"></span></div>`;
    const grades = [...new Set(all.map((t) => t.grade))].sort();
    const shows = (t) => (v.show === "all" || t.state === v.show) && (!v.grade || t.grade === v.grade);
    const make = this.canMake() ? "make" : !this.studio && !this.handheld ? "studio" : "";
    root.innerHTML = `
      <div class="shelf-head"><div><h1 class="shelf-title">PEP topics</h1>
        <p class="shelf-sub">Every PEP topic for grades 4 to 6, and whether the PEP shelf has a video for it yet.</p></div></div>
      <div class="cov-sum">
        <p><b>${count(all, "done")} of ${all.length}</b> topics have a video · <b>${count(all, "asked")}</b> asked for by students · <b>${count(all, "todo")}</b> to make</p>
        ${bar(all)}
        <p class="cov-key"><span class="pill done">On the shelf</span><span class="pill asked">Asked for</span><span class="pill todo">To make</span></p>
      </div>
      <div class="req-tools">
        <div class="seg small-seg" role="radiogroup" aria-label="Show">
          ${[["all", "All"], ["todo", `To make (${count(all, "todo")})`], ["asked", `Asked for (${count(all, "asked")})`], ["done", `On the shelf (${count(all, "done")})`]]
            .map(([k, t]) => `<label><input type="radio" name="covShow" value="${k}" ${v.show === k ? "checked" : ""}><span>${t}</span></label>`).join("")}
        </div>
        <div class="seg small-seg" role="radiogroup" aria-label="Grade">
          ${[[0, "All grades"], ...grades.map((g) => [g, `Grade ${g}`])]
            .map(([k, t]) => `<label><input type="radio" name="covGrade" value="${k}" ${v.grade === k ? "checked" : ""}><span>${t}</span></label>`).join("")}
        </div>
      </div>
      ${this.subjects.map((s, i) => {
        const list = s.topics.filter(shows);
        return `<section class="cov-subject tint-${TINTS[i % TINTS.length]}">
          <div class="cov-head"><h2>${esc(s.name)}</h2><span class="cov-count">${count(s.topics, "done")} / ${s.topics.length}</span>${bar(s.topics)}</div>
          ${list.length ? grades.filter((g) => list.some((t) => t.grade === g)).map((g) => `
            <h3 class="cov-grade">Grade ${g}</h3>
            <ul class="cov-list">${list.filter((t) => t.grade === g).map((t) => this.rowHTML(s, t, make)).join("")}</ul>`).join("")
          : `<p class="muted cov-none">Nothing here for this choice.</p>`}
        </section>`;
      }).join("")}
      <p class="dl-note">Topics come from public/pep.json. A video counts when its topic or title shares most of its words with the PEP topic, in the same subject.</p>`;
    root.querySelectorAll("input[name=covShow]").forEach((x) => x.onchange = () => { v.show = x.value; this.draw(); });
    root.querySelectorAll("input[name=covGrade]").forEach((x) => x.onchange = () => { v.grade = +x.value; this.draw(); });
    root.onclick = (e) => this.click(e);
  }

  rowHTML(s, t, make) {
    const n = t.requests.length;
    const what = t.state === "done"
      ? `<span class="pill done">On the shelf</span> <span class="cov-vids">${t.videos.map((x) => `“${esc(x.title)}”`).join(", ")}</span>`
      : t.state === "asked" ? `<span class="pill asked">Asked for${n > 1 ? ` ×${n}` : ""}</span>` : `<span class="pill todo">To make</span>`;
    const sheet = t.videos.find((x) => x.lesson);
    const sheetBtn = sheet ? `<button type="button" class="btn ghost small" data-sheet="${esc(sheet.id)}" title="A printable worksheet for “${esc(sheet.title)}”, with answers">Worksheet</button>` : "";
    const btn = t.state === "done" || !make ? sheetBtn
      : `<button type="button" class="btn ${t.state === "asked" ? "primary" : "ghost"} small" data-make="${esc(t.title)}" data-sub="${esc(s.name)}">${make === "make" ? "Make it" : "Make it in the studio"}</button>`;
    return `<li class="cov-row ${t.state}"><div class="cov-main"><p class="cov-topic">${esc(t.title)}</p><p class="cov-state">${what}</p></div>${btn}</li>`;
  }

  /** The worksheet for a topic's video: the tab opens now (straight after the click), the lesson file fills it. */
  async sheet(b) {
    const v = this.subjects.flatMap((s) => s.topics).flatMap((t) => t.videos).find((x) => x.id === b.dataset.sheet);
    if (!v) return;
    const win = worksheetTab();
    b.disabled = true;
    const rec = await lessonOf(this.store, v);
    b.disabled = false;
    if (rec) { openWorksheet(rec, v, win); return; }
    if (win) win.close();
    alert("This video's lesson couldn't be opened. Check the internet connection and try again.");
  }

  click(e) {
    const s0 = e.target.closest("button[data-sheet]");
    if (s0) { this.sheet(s0); return; }
    const b = e.target.closest("button[data-make]");
    if (!b) return;
    const s = this.subjects.find((x) => x.name === b.dataset.sub), t = s && s.topics.find((x) => x.title === b.dataset.make);
    if (!t) return;
    // the newest open request for it is fulfilled when the video goes on the shelf
    const req = t.requests.slice().sort((a, b2) => String(b2.created_at).localeCompare(String(a.created_at)))[0];
    const job = { topic: t.title, shelf_id: "pep", subject_id: s.id, request_id: req ? req.id : null };
    if (this.canMake()) { this.onMake(job); return; }
    // the studio is another page: it picks the job up from this tab's storage (as the Requests page does)
    sessionStorage.setItem("ls-make-request", JSON.stringify(job));
    location.href = "studio/#/make";
  }
}
