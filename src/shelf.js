// Shelves: watch the videos that have been made, ask for ones that aren't there yet, and (on computers that can
// make videos) add subjects, make requested videos and put new videos on a shelf.
// Works on every device: nothing here touches the graphics chip.
import { PAGE, fileUrl, cleanQuery, lessonOf } from "./store.js";
import { QuickCheck, checkQuestions, checkResult } from "./check.js";
import { ReadAlong } from "./readalong.js";
import { checkText, cleanLine } from "./safety.js";
import { isHandheld } from "./device.js";
import { STUDIO } from "./paths.js";
import { openWorksheet, hasWorksheet } from "./worksheet.js";

/* ------------------------------------------------------------------ which class (students have no accounts)
   Nothing about the student is collected: no name, no grade. A student picks their class teacher once; this browser
   remembers it for requests and for counting views and downloads by class. Only signed-in teachers see it. */
const CLASS = "ls-class";
export const myClass = () => { try { return JSON.parse(localStorage.getItem(CLASS) || "null"); } catch { return null; } };
const saveClass = (w) => { try { localStorage.setItem(CLASS, JSON.stringify(w)); } catch {} };
/** A person's name as typed (a teacher's own, or a class teacher's): letters, spaces, hyphens, apostrophes and dots
 *  only, and passes the safety rules. "" if fine, else why not. */
export function nameProblem(n, what = "your name") {
  if (n.length < 2) return `Type ${what}.`;
  if (!/^\p{L}[\p{L}\p{M} .'’-]{1,59}$/u.test(n)) return `Type just ${what}, using letters.`;
  if (!checkText(n, "request").ok) return `Type ${what} the way it's written on the classroom door.`;
  return "";
}
/** The class-teacher field (prefix p keeps the two forms' ids apart). */
const whoHTML = (p) => `<div class="who-teacher"><label class="field-label" for="${p}Teacher">Your class teacher</label>
    <select id="${p}Teacher" class="inp"></select>
    <input id="${p}TeacherOther" class="inp" maxlength="60" placeholder="Your class teacher's name (not your own name)" aria-label="Your class teacher's name" hidden>
  </div>`;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/* ------------------------------------------------------------------ views: once per device every 6 hours
   Opening the same video again (after a refresh, or to rewatch the end) isn't a new view: the browser still has the
   file, so it costs no download either. Counting it would inflate the admin numbers and the free-limit estimate of
   this month's downloads (supabase/setup.sql, usage_status). Only the video ids and times are kept, in this browser. */
const VIEWED = "ls-viewed", VIEW_AGAIN_MS = 6 * 3600 * 1000;
function newView(videoId) {
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem(VIEWED) || "{}"); } catch {}
  const now = Date.now();
  for (const [id, at] of Object.entries(seen)) if (now - at > VIEW_AGAIN_MS) delete seen[id];
  if (seen[videoId]) return false;
  seen[videoId] = now;
  try { localStorage.setItem(VIEWED, JSON.stringify(seen)); } catch {}
  return true;
}
/** Grades a video can be marked for (primary school). */
export const GRADES = [1, 2, 3, 4, 5, 6];
const mins = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");
// one colour per subject heading, cycling through the design lab's pair colours
const TINTS = ["a", "b", "c", "d", "e"];

export class Shelves {
  /** store: from openStore(); creator: may this device make videos; suggest(subjectName) -> topic ideas;
   *  onMake(topic, {shelf_id, subject_id, request_id}) opens the maker with the topic filled in.
   *  onEdit(lessonFile, video) opens the maker with a shelf video's lesson filled back in (studio only). */
  constructor(store, { creator, suggest = () => [], onMake = () => {}, onEdit = null, notice = "" }) {
    Object.assign(this, { store, creator, suggest, onMake, onEdit, notice });
    this.cache = { shelves: null };
    this.signedIn = false;   // set by main.js: a signed-in teacher is counted by their account, never asked who they are
    this.userId = null;      // set by main.js: the signed-in account, so its own videos get a Remove button
    this.isSuper = false;    // set by main.js: the site owner may rename any shelf or subject
    $("fWho").innerHTML = whoHTML("f");
    $("whoFields").innerHTML = whoHTML("w");
    this.check = new QuickCheck($("quickCheck"), { onWatchAgain: () => this.showVideo(), onDone: () => $("watchDlg").close(),
      onHelped: (videoId, yes) => this.store.feedback(videoId, yes) });
    // captions on by default; the transcript too, except on phones (it would push the video off a small screen)
    this.read = new ReadAlong($("watchVideo"), $("readAlong"), { captions: $("watchCaptions"), transcript: $("watchRead") },
      { captions: true, transcript: !isHandheld() });
    this.bindDialogs();
  }

  /* ------------------------------------------------------------------ class teacher */
  async teachers() { return (this.cache.teachers ||= await this.store.classTeachers()); }
  /** Fill one form's field from what this browser remembers. */
  async fillWho(p) {
    const w = myClass() || {}, list = await this.teachers(), sel = $(`${p}Teacher`), other = $(`${p}TeacherOther`);
    sel.innerHTML = `<option value="">Pick your teacher…</option>${list.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("")}
      <option value="other">My teacher isn't on the list</option>`;
    const known = w.teacher_id && list.some((t) => t.id === w.teacher_id);
    sel.value = known ? w.teacher_id : w.teacher ? "other" : "";
    sel.hidden = !list.length;                        // no teachers listed yet: just type the name
    other.value = known ? "" : w.teacher || "";
    other.hidden = list.length && sel.value !== "other";
    sel.onchange = () => { other.hidden = sel.value !== "other"; if (!other.hidden) other.focus(); };
  }
  /** Read one form's field: {who: {teacher, teacher_id}} or {error, field}. */
  readWho(p) {
    const sel = $(`${p}Teacher`);
    const listed = !sel.hidden && sel.value && sel.value !== "other";
    if (!listed && !sel.hidden && !sel.value) return { error: "Pick your class teacher.", field: `${p}Teacher` };
    const teacher = listed ? sel.selectedOptions[0].textContent : cleanLine($(`${p}TeacherOther`).value, 60);
    const bad = !listed && nameProblem(teacher, "your class teacher's name");
    if (bad) return { error: bad, field: `${p}TeacherOther` };
    return { who: { teacher, teacher_id: listed ? sel.value : null } };
  }
  /** Before the first video on this device: which class? (Skip is fine.) Resolves when the box closes. */
  askWho() {
    const d = $("whoDlg");
    $("whoErr").textContent = "";
    this.fillWho("w").catch(() => {});
    d.showModal();
    return new Promise((ok) => d.addEventListener("close", ok, { once: true }));
  }
  /** What a view or download is counted under: the class (if picked) and phone or computer. */
  who() { return { ...(myClass() || {}), device: isHandheld() ? "phone" : "computer" }; }
  showWatchingAs() {
    const w = myClass();
    $("watchAs").hidden = this.signedIn;
    $("watchAsText").textContent = w ? `Class: ${w.teacher}.` : "";
    $("watchAsBtn").textContent = w ? "Change" : "Pick your class";
  }

  async shelves(force) { if (force || !this.cache.shelves) this.cache.shelves = await this.store.shelves(); return this.cache.shelves; }

  /* ------------------------------------------------------------------ list of shelves */
  async showList() {
    const root = $("shelfView");
    root.innerHTML = `<p class="loading">Loading the shelves…</p>`;
    try {
      const list = await this.shelves(true);
      root.innerHTML = `
        <div class="shelf-head">
          <div><h1 class="shelf-title">Shelves</h1>
          <p class="shelf-sub">Short video lessons, sorted into shelves. Pick one to start watching.</p></div>
          ${this.creator ? `<button type="button" class="btn ghost" id="newShelf">New shelf</button>` : ""}
        </div>
        ${this.localNote()}
        <ul class="shelf-cards">${list.map((s, i) => `
          <li><a class="shelf-card tint-${TINTS[i % TINTS.length]}" href="#/shelf/${encodeURIComponent(s.id)}">
            <span class="shelf-card-name">${esc(s.name)}</span>
            <span class="shelf-card-desc">${esc(s.description || "")}</span></a></li>`).join("")}</ul>`;
      if (this.creator) $("newShelf").onclick = () => this.openForm("shelf");
    } catch (e) { this.showError(root, e); }
  }

  /* ------------------------------------------------------------------ one shelf: subjects as headings */
  async showShelf(id) {
    const root = $("shelfView");
    root.innerHTML = `<p class="loading">Loading the shelf…</p>`;
    try {
      const shelf = (await this.shelves()).find((s) => s.id === id) || (await this.shelves(true)).find((s) => s.id === id);
      if (!shelf) { root.innerHTML = `<p class="loading">That shelf isn't here any more. <a href="#/shelves">See all shelves</a></p>`; return; }
      // requests are private to teachers now (the Requests page), so the shelf doesn't list them
      const subjects = await this.store.subjects(id), requests = [];
      // search, subject filter and sort are kept while you stay on the same shelf
      if (!this.view || this.view.shelf !== id) this.view = { shelf: id, q: "", subject: null, sort: "new", grade: null };
      this.shelf = shelf; this.subjects = subjects; this.requests = requests;
      // grade chips only when some video on this shelf has a grade
      // and, for a signed-in teacher, the views and "Did this help?" answers of their own videos
      const [grades, stats] = await Promise.all([subjects.length ? this.store.shelfGrades(id) : [],
        this.userId ? this.store.myVideoStats() : []]);
      this.stats = new Map(stats.map((r) => [r.video_id, r]));
      if (this.view.grade && !grades.includes(this.view.grade)) this.view.grade = null;
      root.innerHTML = `
        <nav class="crumbs" aria-label="Breadcrumb"><a href="#/shelves">Shelves</a><span aria-hidden="true">/</span><span>${esc(shelf.name)}</span></nav>
        <div class="shelf-head">
          <div><h1 class="shelf-title">${esc(shelf.name)} shelf</h1>
          <p class="shelf-sub">${esc(shelf.description || "")}</p></div>
          ${this.mayEdit(shelf) ? `<button type="button" class="btn ghost" id="editShelf">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17.2V20h2.8l8.3-8.3-2.8-2.8L4 17.2zM19.7 7.6a1 1 0 0 0 0-1.4l-1.9-1.9a1 1 0 0 0-1.4 0l-1.5 1.5 2.8 2.8 2-1z"/></svg>Edit shelf</button>` : ""}
          <button type="button" class="btn primary" id="askVideo">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>Ask for a video</button>
        </div>
        ${this.localNote()}
        ${subjects.length ? "" : `<p class="empty">No subjects yet.${this.creator ? " Add the first one below." : ""}</p>`}
        ${subjects.length ? `<div class="shelf-tools" role="search">
          <div class="search-box">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4a6 6 0 1 0 3.7 10.7l4.3 4.3 1.4-1.4-4.3-4.3A6 6 0 0 0 10 4zm0 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8z"/></svg>
            <label class="sr" for="shelfQ">Search this shelf</label>
            <input id="shelfQ" type="search" maxlength="60" placeholder="Search this shelf" value="${esc(this.view.q)}" autocomplete="off">
          </div>
          <label class="sort-box"><span>Sort</span>
            <select id="shelfSort">
              <option value="new" ${this.view.sort === "new" ? "selected" : ""}>Newest first</option>
              <option value="old" ${this.view.sort === "old" ? "selected" : ""}>Oldest first</option>
              <option value="az" ${this.view.sort === "az" ? "selected" : ""}>A to Z</option>
            </select></label>
        </div>
        <div class="jump" role="group" aria-label="Show one subject">
          <button type="button" class="chip all" data-filter="" aria-pressed="${!this.view.subject}">All subjects</button>
          ${subjects.map((s, i) => `<button type="button" class="chip tint-${TINTS[i % TINTS.length]}" data-filter="${s.id}" aria-pressed="${this.view.subject === s.id}">${esc(s.name)}</button>`).join("")}
        </div>
        ${grades.length ? `<div class="jump grades" role="group" aria-label="Show one grade">
          <span class="jump-label">Grade</span>
          <button type="button" class="chip all" data-grade="" aria-pressed="${!this.view.grade}">All grades</button>
          ${grades.map((g) => `<button type="button" class="chip grade" data-grade="${g}" aria-pressed="${this.view.grade === g}">Grade ${g}</button>`).join("")}
        </div>` : ""}
        <p class="shelf-status" id="shelfStatus" aria-live="polite"></p>` : ""}
        <div id="subjects"></div>
        ${this.creator ? `<button type="button" class="btn ghost add-subject" id="addSubject">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>Add a subject</button>` : ""}`;
      $("askVideo").onclick = () => this.openForm("request");
      if ($("editShelf")) $("editShelf").onclick = () => this.openForm("editShelf");
      if (this.creator) $("addSubject").onclick = () => this.openForm("subject");
      if (subjects.length) {
        let wait;
        $("shelfQ").addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(() => { this.view.q = $("shelfQ").value; this.renderSubjects(); }, 300); });
        $("shelfSort").addEventListener("change", () => { this.view.sort = $("shelfSort").value; this.renderSubjects(); });
        root.querySelectorAll("[data-filter]").forEach((b) => b.addEventListener("click", () => {
          this.view.subject = b.dataset.filter || null;
          root.querySelectorAll("[data-filter]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
          this.renderSubjects();
        }));
        root.querySelectorAll("[data-grade]").forEach((b) => b.addEventListener("click", () => {
          this.view.grade = b.dataset.grade ? +b.dataset.grade : null;
          root.querySelectorAll("[data-grade]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
          this.renderSubjects();
        }));
      }
      await this.renderSubjects();
    } catch (e) { this.showError(root, e); }
  }

  /** The subject sections for the current search, subject filter and sort. */
  async renderSubjects() {
    const gen = (this.gen = (this.gen || 0) + 1);   // a newer search replaces an older one still loading
    const box = $("subjects"), q = cleanQuery(this.view.q), grade = this.view.grade;
    const shown = this.subjects.map((s, i) => [s, i]).filter(([s]) => !this.view.subject || s.id === this.view.subject);
    box.innerHTML = shown.map(([s, i]) => this.subjectHTML(s, i)).join("");
    const status = $("shelfStatus");
    if (status) status.textContent = q ? `Looking for “${q}”…` : "";
    await Promise.all(shown.map(([s]) => this.loadMore(s.id, gen)));
    if (gen !== this.gen || (!q && !grade)) return;
    // while searching or showing one grade, a subject with no matching videos or requests is hidden
    let any = false;
    for (const [s] of shown) {
      const sec = $(`sub-${s.id}`), n = +sec.querySelector(".vids").dataset.n, asked = sec.querySelector(".asked");
      sec.hidden = !n && !asked; any ||= !sec.hidden;
    }
    const which = `${grade ? `Grade ${grade} ` : ""}videos${q ? ` that match “${q}”` : ""}`;
    if (status) status.textContent = any ? `${which[0].toUpperCase()}${which.slice(1)}.` : "";
    if (!any) box.innerHTML = q ? `<div class="no-match"><p>No ${esc(which)} yet.</p>
      <button type="button" class="btn primary" data-askq="${esc(q)}">Ask for a video about “${esc(q)}”</button></div>`
      : `<div class="no-match"><p>No Grade ${grade} videos ${this.view.subject ? "in this subject " : ""}yet.</p></div>`;
  }

  subjectHTML(s, i) {
    return `<section class="subject tint-${TINTS[i % TINTS.length]}" id="sub-${s.id}" aria-labelledby="h-${s.id}">
      <div class="subject-head">
        <h2 id="h-${s.id}">${esc(s.name)}</h2>
        ${this.mayEdit(s, this.shelf) ? `<button type="button" class="link-btn rename" data-rename="${s.id}" aria-label="Rename ${esc(s.name)}">Rename</button>` : ""}
        <button type="button" class="btn ghost small" data-ask="${s.id}">Ask for a ${esc(s.name)} video</button>
      </div>
      <ul class="vids" data-sub="${s.id}" data-n="0" aria-live="polite"></ul>
      <button type="button" class="btn ghost more" data-more="${s.id}" hidden>Load more</button>
      ${this.requestsHTML(s)}
    </section>`;
  }

  requestsHTML(s) {
    const q = cleanQuery(this.view && this.view.q).toLowerCase();
    // requests are private to teachers now (the Requests page), so the shelf never lists them
    const rs = this.requests.filter((r) => r.subject_id === s.id && (!q || r.topic.toLowerCase().includes(q)));
    if (!rs.length) return "";
    return `<div class="asked"><h3>Asked for, not made yet</h3><ul>${rs.map((r) => `
      <li><span class="asked-topic">${esc(r.topic)}</span></li>`).join("")}</ul></div>`;
  }

  /** The next 3 videos of a subject (the first call shows the first 3). */
  async loadMore(subjectId, gen = this.gen) {
    const ul = document.querySelector(`.vids[data-sub="${subjectId}"]`), more = document.querySelector(`[data-more="${subjectId}"]`);
    if (!ul) return;
    more.disabled = true; more.textContent = "Loading…";
    const n = +ul.dataset.n, view = this.view || {};
    try {
      const { items, more: hasMore } = await this.store.videos(subjectId, n, { q: view.q, sort: view.sort, grade: view.grade });
      if (gen !== this.gen) return;   // the search changed while this was loading
      for (const v of items) ul.appendChild(await this.card(v));
      ul.dataset.n = n + items.length;
      if (!n && !items.length) ul.innerHTML = cleanQuery(view.q) || view.grade
        ? `<li class="none">No ${view.grade ? `Grade ${view.grade} ` : ""}${esc(this.subjects.find((x) => x.id === subjectId)?.name || "")} videos ${cleanQuery(view.q) ? "match " : ""}yet.</li>`
        : `<li class="none">No videos here yet. Ask for one!</li>`;
      more.hidden = !hasMore;
      if (n && items[0]) ul.children[n].querySelector("button").focus({ preventScroll: true });
    } catch (e) { more.hidden = false; more.textContent = "Try again"; more.disabled = false; return; }
    more.disabled = false; more.textContent = "Load more";
  }

  async card(v) {
    const li = document.createElement("li");
    const thumb = await fileUrl(this.store, v.thumb);
    li.innerHTML = `<button type="button" class="vid" aria-label="Watch ${esc(v.title)}">
      <span class="thumb">${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy" crossorigin="anonymous">` : ""}
        <span class="play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></span>
        ${v.seconds ? `<span class="len">${mins(v.seconds)}</span>` : ""}${this.badgeHTML(v)}</span>
      <span class="vid-title">${esc(v.title)}${v.grade ? ` <span class="vid-grade">Grade ${v.grade}</span>` : ""}</span></button>
      ${this.statsHTML(v)}
      ${this.mayRemove(v) || this.mayGrade(v) ? `<div class="vid-tools">
        ${this.mayGrade(v) ? `<label class="vid-grade-pick"><span class="sr">Grade for ${esc(v.title)}</span>
          <select aria-label="Grade for ${esc(v.title)}"><option value="">Grade…</option>${GRADES.map((g) => `<option value="${g}" ${v.grade === g ? "selected" : ""}>Grade ${g}</option>`).join("")}</select></label>` : ""}
        ${this.creator && this.onEdit && v.lesson ? `<button type="button" class="vid-edit" aria-label="Edit ${esc(v.title)} and make it again">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17.2V20h2.8l8.3-8.3-2.8-2.8L4 17.2zM19.7 7.6a1 1 0 0 0 0-1.4l-1.9-1.9a1 1 0 0 0-1.4 0l-1.5 1.5 2.8 2.8 2-1z"/></svg>Edit</button>` : ""}
        ${this.mayRemove(v) ? `<button type="button" class="vid-remove" aria-label="Remove ${esc(v.title)} from the shelf">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l1 2h4v2H4V5h4l1-2zm-3 6h12l-1 12H7L6 9zm4 2v8h2v-8h-2zm4 0v8h2v-8h-2z"/></svg>Remove</button>` : ""}</div>` : ""}`;
    li.firstElementChild.onclick = () => this.watch(v, li);
    const rm = li.querySelector(".vid-remove");
    if (rm) rm.onclick = () => this.remove(v, li, rm);
    const ed = li.querySelector(".vid-edit");
    if (ed) ed.onclick = () => this.edit(v, ed);
    const gr = li.querySelector(".vid-grade-pick select");
    if (gr) gr.onchange = () => this.setGrade(v, li, gr);
    return li;
  }

  /** Under a teacher's own video (any video, for the site owner): its views, and what students said at the end of the
   *  quick check. Only they see it. */
  statsHTML(v) {
    const r = this.stats && this.stats.get(v.id);
    if (!r || !this.mayGrade(v)) return "";
    const n = (x) => Number(x || 0).toLocaleString(), said = +r.helped + +r.not_helped;
    return `<p class="vid-stats" title="Only you see this">${n(r.views)} ${+r.views === 1 ? "view" : "views"} · ${said
      ? `<span class="yes">${n(r.helped)} said it helped</span>, <span class="no">${n(r.not_helped)} not really</span>`
      : "no “Did this help?” answers yet"}</p>`;
  }

  /** "★ 2/3" on a card: this device's last quick check for the video (stored nowhere else). */
  badgeHTML(v) {
    const r = checkResult(v.id);
    return r ? `<span class="qc-badge ${r.got === r.of ? "all" : ""}" title="Your last quick check">★ ${r.got}/${r.of}</span>` : "";
  }

  /** Studio: open a shelf video's lesson in the maker, to fix it and make it again. */
  async edit(v, btn) {
    btn.disabled = true;
    const rec = await lessonOf(this.store, v);
    btn.disabled = false;
    if (!rec || !rec.form) { alert("This video's lesson couldn't be opened. Check the internet connection and try again."); return; }
    this.onEdit(rec, v);
  }

  /** Only the teacher who added a video may remove it (the database checks this too). */
  mayRemove(v) { return this.store.mode === "local" || (!!this.userId && v.created_by === this.userId); }
  /** Its grade: the teacher who added it, or the site owner (the database checks this too). */
  mayGrade(v) { return this.mayRemove(v) || (!!this.userId && this.isSuper); }
  async setGrade(v, li, sel) {
    const was = v.grade ?? null, g = sel.value ? +sel.value : null;
    sel.disabled = true;
    try {
      await this.store.setVideoGrade(v.id, g);
      v.grade = g;
      const title = li.querySelector(".vid-title");
      title.querySelector(".vid-grade")?.remove();
      if (g) title.insertAdjacentHTML("beforeend", ` <span class="vid-grade">Grade ${g}</span>`);
    } catch (e) { sel.value = was ?? ""; alert(e.message || "The grade couldn't be saved. Try again."); }
    finally { sel.disabled = false; }
  }
  async remove(v, li, btn) {
    if (!confirm(`Remove “${v.title}” from the shelf? Nobody will be able to watch it any more. This can't be undone.`)) return;
    btn.disabled = true; btn.lastChild.textContent = "Removing…";
    // then redraw the shelf: an emptied subject says "No videos here yet", and the next video moves up into the gap
    try { await this.store.removeVideo(v.id); li.remove(); await this.renderSubjects(); }
    catch (e) { btn.disabled = false; btn.lastChild.textContent = "Remove"; alert(e.message || "It couldn't be removed. Try again."); }
  }

  /* ------------------------------------------------------------------ saving a video to the device
     A plain link to a video on another site opens it in the browser's player (on phones, a mini player) instead of
     saving it: browsers ignore "download" on other sites' links. So:
     - iPhone and iPad: the share sheet, whose "Save Video" puts it in Photos. The file is fetched on the first tap;
       if fetching took too long for the share sheet to be allowed, the button asks for one more tap.
     - everything else: the storage's own download link (?download=name), which the browser saves as a file. */
  setupSave(v, src) {
    const a = $("watchDl"), label = $("watchDlLabel");
    const name = `${v.title.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "lesson"}.mp4`;
    const shared = this.store.mode === "shared";
    a.href = shared ? `${src}${src.includes("?") ? "&" : "?"}download=${encodeURIComponent(name)}` : src;
    a.download = name;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    const sheet = ios && typeof navigator.canShare === "function";
    label.textContent = sheet ? "Save video" : "Download";
    let file = null, counted = false;
    const count = () => { if (!counted) { counted = true; this.store.track("download", v.id, this.who()); } };
    a.onclick = async (e) => {
      if (!sheet) { count(); return; }   // the link downloads it
      e.preventDefault();
      if (a.dataset.busy) return;
      try {
        if (!file) {
          a.dataset.busy = "1"; label.textContent = "Getting it ready…";
          const blob = await (await fetch(src)).blob();
          file = new File([blob], name, { type: "video/mp4" });
          delete a.dataset.busy;
        }
        if (!navigator.canShare({ files: [file] })) { label.textContent = "Download"; location.href = a.href; count(); return; }
        await navigator.share({ files: [file], title: v.title });
        count(); label.textContent = "Save video";
      } catch (err) {
        delete a.dataset.busy;
        if (err && err.name === "AbortError") { label.textContent = "Save video"; return; }        // closed the share sheet
        if (err && err.name === "NotAllowedError" && file) { label.textContent = "Tap again to save"; return; }   // took too long
        label.textContent = "Download"; location.href = a.href; count();                          // anything else: plain download
      }
    };
  }

  /* ------------------------------------------------------------------ a link to one video (#/watch/<id>)
     Opens the video's shelf with the video playing, so a teacher can post one video to a class chat. */
  async openVideo(id) {
    let v = null;
    try { v = await this.store.video(id); } catch { /* shown below as not found */ }
    await this.showShelf(v ? v.shelf_id : "pep");
    if (!v) {
      $("shelfView").insertAdjacentHTML("afterbegin", `<p class="local-note">That video isn't on the shelf any more. Here's the PEP shelf instead.</p>`);
      history.replaceState(null, "", "#/shelf/pep");
      return;
    }
    this.watch(v);
  }
  /** The address of a video's link: always the main site (never the studio), so anyone can open it. */
  linkTo(v) { return new URL(`${STUDIO ? "../" : "./"}#/watch/${v.id}`, location.href).href; }
  setupLink(v) {
    const b = $("watchLink"), label = $("watchLinkLabel"), url = this.linkTo(v);
    const phoneShare = isHandheld() && typeof navigator.share === "function";
    label.textContent = phoneShare ? "Share link" : "Copy link";
    b.onclick = async () => {
      try {
        if (phoneShare) { await navigator.share({ title: v.title, url }); return; }
        await navigator.clipboard.writeText(url);
        label.textContent = "Link copied!";
        setTimeout(() => { label.textContent = "Copy link"; }, 2500);
      } catch (e) {
        if (e && e.name === "AbortError") return;   // closed the share sheet
        prompt("Copy this link to the video:", url);
      }
    };
  }

  /* ------------------------------------------------------------------ watching */
  async watch(v, li = null) {
    // the first video on this device: ask which class (once; Skip is remembered until the tab closes)
    if (!this.signedIn && !myClass() && !sessionStorage.getItem("ls-who-skip") && this.store.mode === "shared") await this.askWho();
    const d = $("watchDlg"), src = await fileUrl(this.store, v.file);
    $("watchTitle").textContent = v.title;
    const vid = $("watchVideo");
    vid.src = src; vid.poster = await fileUrl(this.store, v.thumb);
    this.watching = { v, li, rec: null };
    this.closeCheck();
    this.read.clear();
    $("watchSheet").hidden = true;
    // the quick check and read-along need the video's lesson file (a video without one just plays)
    lessonOf(this.store, v).then((rec) => {
      if (!this.watching || this.watching.v !== v) return;
      this.watching.rec = rec;
      this.read.load(rec);
      if ($("quickCheck").hidden) $("watchCheck").hidden = !checkQuestions(rec).length;
      $("watchSheet").hidden = !hasWorksheet(rec);
    });
    this.setupSave(v, src);
    this.setupLink(v);
    this.showWatchingAs();
    d.showModal();
    if (newView(v.id)) this.store.track("view", v.id, this.who());
    vid.play().catch(() => {});
  }

  /** The quick check takes the video's place (when the video ends, or on the Quick check button). */
  openCheck() {
    const w = this.watching;
    if (!w || !w.rec || !this.check.open(w.rec, w.v.id)) return;
    const vid = $("watchVideo");
    vid.pause();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (vid.webkitDisplayingFullscreen) try { vid.webkitExitFullscreen(); } catch {}   // iPhone's own video player
    vid.hidden = true; $("quickCheck").hidden = false; $("watchCheck").hidden = true;
    this.read.pause(true);
  }
  closeCheck() {
    $("quickCheck").hidden = true; $("quickCheck").innerHTML = ""; $("watchVideo").hidden = false; $("watchCheck").hidden = true;
    if (this.read) this.read.pause(false);
  }
  /** "Watch again": back to the video, from the start. */
  showVideo() {
    const vid = $("watchVideo"), w = this.watching;
    this.closeCheck();
    $("watchCheck").hidden = !(w && checkQuestions(w.rec).length);
    vid.currentTime = 0; vid.play().catch(() => {});
  }

  /** May the signed-in teacher rename this shelf (or this subject of `shelf`)? The database checks it too. */
  mayEdit(row, shelf = null) {
    if (this.store.mode === "local") return true;
    if (!this.userId) return false;
    return this.isSuper || row.created_by === this.userId || (!!shelf && shelf.created_by === this.userId);
  }

  /* ------------------------------------------------------------------ forms: request, subject, shelf, renaming */
  openForm(kind, subjectId, text = "") {
    const d = $("formDlg"), f = $("shelfForm");
    f.dataset.kind = kind;
    $("formErr").textContent = ""; $("formOk").hidden = true; f.hidden = false;
    const subSel = $("fSubject"), list = $("fIdeas");
    $("fSubjectRow").hidden = kind !== "request";
    $("fWho").hidden = kind !== "request";
    $("fDescRow").hidden = kind !== "shelf" && kind !== "editShelf";
    $("fDesc").value = "";
    $("fText").value = text;
    f.dataset.target = subjectId || "";
    if (kind === "request") {
      $("formTitle").textContent = `Ask for a video on the ${this.shelf.name} shelf`;
      $("fTextLabel").textContent = "What should the video teach?";
      $("fText").placeholder = "For example: how to find the mean";
      $("fNote").textContent = "Just the topic and your class teacher. Please don't type your own name or anything about you.";
      this.fillWho("f").catch(() => {});
      subSel.innerHTML = this.subjects.map((s) => `<option value="${s.id}" ${s.id === subjectId ? "selected" : ""}>${esc(s.name)}</option>`).join("");
      const ideas = () => {
        const sub = this.subjects.find((s) => s.id === subSel.value);
        list.innerHTML = (sub ? this.suggest(sub.name) : []).map((t) => `<option value="${esc(t)}">`).join("");
      };
      subSel.onchange = ideas; ideas();
      $("fSubmit").textContent = "Send request";
    } else if (kind === "subject") {
      $("formTitle").textContent = `Add a subject to the ${this.shelf.name} shelf`;
      $("fTextLabel").textContent = "Subject name";
      $("fText").placeholder = "For example: Music";
      $("fNote").textContent = "It appears as a heading on the shelf.";
      list.innerHTML = "";
      $("fSubmit").textContent = "Add subject";
    } else if (kind === "editShelf") {
      $("formTitle").textContent = "Edit this shelf";
      $("fTextLabel").textContent = "Shelf name";
      $("fText").value = this.shelf.name; $("fDesc").value = this.shelf.description || "";
      $("fNote").textContent = "Videos, subjects and requests stay where they are.";
      list.innerHTML = "";
      $("fSubmit").textContent = "Save";
    } else if (kind === "editSubject") {
      const sub = this.subjects.find((x) => x.id === subjectId) || {};
      $("formTitle").textContent = "Rename this subject";
      $("fTextLabel").textContent = "Subject name";
      $("fText").value = sub.name || "";
      $("fNote").textContent = "Its videos and requests stay with it.";
      list.innerHTML = "";
      $("fSubmit").textContent = "Save";
    } else {
      $("formTitle").textContent = "Make a new shelf";
      $("fTextLabel").textContent = "Shelf name";
      $("fText").placeholder = "For example: Grade 4 revision";
      $("fNote").textContent = "Add subjects to it after you make it.";
      list.innerHTML = "";
      $("fSubmit").textContent = "Make shelf";
    }
    d.showModal();
    $("fText").focus();
  }

  async submitForm() {
    const f = $("shelfForm"), kind = f.dataset.kind, err = $("formErr");
    const text = cleanLine($("fText").value, kind === "request" ? 80 : 60);
    const desc = cleanLine($("fDesc").value, 200);
    err.textContent = "";
    if (text.length < 3) { err.textContent = kind === "request" ? "Type a topic first." : "Type a name first."; return; }
    for (const [t, k] of [[text, kind === "request" ? "request" : "name"], [desc, "name"]]) {
      const c = checkText(t, k);
      if (!c.ok) { err.textContent = c.reason; return; }
    }
    let who = null;
    if (kind === "request") {
      const w = this.readWho("f");
      if (w.error) { err.textContent = w.error; $(w.field).focus(); return; }
      who = w.who;
    }
    $("fSubmit").disabled = true;
    try {
      if (kind === "request") {
        await this.store.createRequest({ shelf_id: this.shelf.id, subject_id: $("fSubject").value, topic: text,
          class_teacher: who.teacher, class_teacher_id: who.teacher_id });
        saveClass(who);
        f.hidden = true; $("formOk").hidden = false;
        $("formOkText").textContent = `Thanks! Your teachers can see your request for “${text}”. When the video is made, it will appear on the shelf.`;
      } else if (kind === "editShelf") {
        await this.store.renameShelf(this.shelf.id, text, desc);
        this.cache.shelves = null;
        $("formDlg").close(); this.showShelf(this.shelf.id);
      } else if (kind === "editSubject") {
        const id = f.dataset.target;
        if (this.subjects.some((s) => s.id !== id && s.name.toLowerCase() === text.toLowerCase())) { err.textContent = "That subject is already on this shelf."; return; }
        await this.store.renameSubject(id, text);
        $("formDlg").close(); this.showShelf(this.shelf.id);
      } else if (kind === "subject") {
        if (this.subjects.some((s) => s.name.toLowerCase() === text.toLowerCase())) { err.textContent = "That subject is already on this shelf."; return; }
        await this.store.createSubject(this.shelf.id, text);
        $("formDlg").close(); this.showShelf(this.shelf.id);
      } else {
        const s = await this.store.createShelf({ name: text, description: desc });
        this.cache.shelves = null;
        $("formDlg").close(); location.hash = `#/shelf/${encodeURIComponent(s.id)}`;
      }
    } catch (e) { err.textContent = e.message || "That didn't work. Try again."; }
    finally { $("fSubmit").disabled = false; }
  }

  bindDialogs() {
    $("shelfForm").addEventListener("submit", (e) => { e.preventDefault(); this.submitForm(); });
    document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));
    $("watchDlg").addEventListener("close", () => {
      const v = $("watchVideo"); v.pause(); v.removeAttribute("src"); v.load();
      // a quick check just done: its score shows on the card
      const w = this.watching;
      if (w && w.li) { const thumb = w.li.querySelector(".thumb"); thumb.querySelector(".qc-badge")?.remove(); thumb.insertAdjacentHTML("beforeend", this.badgeHTML(w.v)); }
      // a video opened from its link: closing it leaves the address on its shelf (a refresh doesn't reopen it)
      if (/^#\/watch\//.test(location.hash) && w) history.replaceState(null, "", `#/shelf/${encodeURIComponent(w.v.shelf_id)}`);
      this.watching = null; this.closeCheck(); this.read.clear();
    });
    $("watchVideo").addEventListener("ended", () => this.openCheck());
    $("watchCheck").addEventListener("click", () => this.openCheck());
    // the worksheet opens in a new tab, ready to print (src/worksheet.js)
    $("watchSheet").addEventListener("click", () => { const w = this.watching; if (w && w.rec) openWorksheet(w.rec, w.v); });
    // click outside a dialog's box closes it
    document.querySelectorAll("dialog").forEach((d) => d.addEventListener("click", (e) => { if (e.target === d) d.close(); }));
    $("shelfView").addEventListener("click", async (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.more) this.loadMore(b.dataset.more);
      else if (b.dataset.ask) this.openForm("request", b.dataset.ask);
      else if (b.dataset.rename) this.openForm("editSubject", b.dataset.rename);
      else if (b.dataset.askq) this.openForm("request", this.view.subject || undefined, b.dataset.askq);
    });
    // which class: Save remembers it on this device; Skip asks again next time the tab is opened
    $("whoForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const w = this.readWho("w");
      if (w.error) { $("whoErr").textContent = w.error; $(w.field).focus(); return; }
      saveClass(w.who); $("whoDlg").close(); this.showWatchingAs();
    });
    $("whoSkip").addEventListener("click", () => { sessionStorage.setItem("ls-who-skip", "1"); $("whoDlg").close(); });
    $("watchAsBtn").addEventListener("click", () => this.askWho());
  }

  localNote() {
    if (this.notice) return `<p class="local-note">${esc(this.notice)}</p>`;
    return this.store.mode === "local"
      ? `<p class="local-note">These shelves are only on this computer for now. When the shared shelf is switched on, everyone will see the same videos.</p>` : "";
  }
  showError(root, e) { root.innerHTML = `<p class="loading">${esc(e.message || "The shelf couldn't load.")} <a href="${esc(location.hash || "#/shelves")}" onclick="location.reload()">Try again</a></p>`; }
}

/* ================================================================== "Add to a shelf" on the maker page */
/** A still picture for the shelf card: the frame at `at` seconds of the MP4, as a JPEG. */
export function thumbnail(blob, at = 1.6) {
  return new Promise((ok) => {
    const v = document.createElement("video"), url = URL.createObjectURL(blob);
    const done = (b) => { URL.revokeObjectURL(url); ok(b); };
    v.muted = true; v.preload = "auto"; v.src = url;
    v.onloadeddata = () => { v.currentTime = Math.min(at, (v.duration || at) / 2); };
    v.onseeked = () => {
      const c = document.createElement("canvas"); c.width = 640; c.height = 360;
      c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
      c.toBlob((b) => done(b), "image/jpeg", 0.82);
    };
    v.onerror = () => done(null);
    setTimeout(() => done(null), 15000);
  });
}

export class PublishPanel {
  /** gradeFor(topic): the grade of a PEP topic with this name, or null (public/pep.json). */
  constructor(store, { gradeFor = () => null } = {}) {
    this.store = store; this.video = null; this.ctx = {}; this.gradeFor = gradeFor;
    $("pubGrade").innerHTML = `<option value="">No grade</option>${GRADES.map((g) => `<option value="${g}">Grade ${g}</option>`).join("")}`;
    $("pubShelf").onchange = () => this.fillSubjects();
    $("pubGo").onclick = () => this.publish();
  }

  /** A new lesson started: remember where it was asked for (if it came from a request), or which shelf video it
   *  remakes (ctx.replaces and ctx.replacesTitle, from "Edit" on the shelf). */
  reset(ctx = {}) {
    this.ctx = ctx; this.video = null; $("publish").hidden = true; $("pubDone").hidden = true; $("pubForm").hidden = false; $("pubErr").textContent = "";
    $("pubReplaceRow").hidden = !ctx.replaces; $("pubReplace").checked = true;
    $("pubReplaceText").textContent = ctx.replaces ? `Take the old “${ctx.replacesTitle || "video"}” off the shelf` : "";
  }

  /** The MP4 is ready: offer to put it on a shelf. lesson = the planned lesson (all its text is safety-checked);
   *  record = the lesson file saved beside it (src/lessonfile.js). */
  async ready(video, lesson, record = null) {
    this.video = video; this.lesson = lesson; this.record = record;
    $("pubTitle").value = lesson.outline.title || lesson.topic;
    // an edited video keeps its grade; otherwise a PEP topic's own grade
    $("pubGrade").value = String(this.ctx.grade || this.gradeFor(lesson.topic) || "");
    try {
      const shelves = await this.store.shelves();
      $("pubShelf").innerHTML = shelves.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("");
      $("pubShelf").value = this.ctx.shelf_id && shelves.some((s) => s.id === this.ctx.shelf_id) ? this.ctx.shelf_id : (shelves.find((s) => s.id === "pep") || shelves[0] || {}).id;
      await this.fillSubjects();
      $("publish").hidden = false;
    } catch { /* shelf unreachable: the download still works */ }
  }

  async fillSubjects() {
    const subs = await this.store.subjects($("pubShelf").value);
    $("pubSubject").innerHTML = subs.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
    if (this.ctx.subject_id && subs.some((s) => s.id === this.ctx.subject_id)) $("pubSubject").value = this.ctx.subject_id;
    $("pubGo").disabled = !subs.length;
  }

  async publish() {
    const err = $("pubErr"), title = cleanLine($("pubTitle").value, 80);
    err.textContent = "";
    if (!this.video || !$("pubSubject").value) return;
    if (title.length < 2) { err.textContent = "Give the video a title."; return; }
    const c = checkText(title, "name");
    if (!c.ok) { err.textContent = c.reason; return; }
    $("pubGo").disabled = true;
    try {
      // the clean title-card picture made with the video; a frame of the MP4 only if that's missing
      const thumb = this.video.thumb || await thumbnail(this.video.blob);
      const shelf_id = $("pubShelf").value, subject_id = $("pubSubject").value;
      await this.store.publish({ shelf_id, subject_id, title, topic: this.lesson.topic, blob: this.video.blob, thumb,
        lesson: this.record ? { ...this.record, title } : null, grade: $("pubGrade").value ? +$("pubGrade").value : null,
        seconds: this.video.seconds, request_id: this.ctx.shelf_id === shelf_id ? this.ctx.request_id : null },
        (step) => { $("pubGo").textContent = step; });
      // an edited video replaces the old one (unless the teacher unticked it)
      let note = "It's on the shelf.";
      if (this.ctx.replaces && $("pubReplace").checked) {
        try { await this.store.removeVideo(this.ctx.replaces); note = "It's on the shelf, in place of the old one."; }
        catch (e) { note = `It's on the shelf. The old one couldn't be taken off (${e.message || "use Remove on the shelf"}).`; }
        this.ctx.replaces = null;
      }
      $("pubDoneText").textContent = note;
      $("pubForm").hidden = true; $("pubDone").hidden = false;
      $("pubLink").href = `#/shelf/${encodeURIComponent(shelf_id)}`;
      $("pubLink").textContent = `See it on the ${$("pubShelf").selectedOptions[0].textContent} shelf`;
    } catch (e) { err.textContent = e.message || "It couldn't be added. Try again."; }
    finally { $("pubGo").disabled = false; $("pubGo").textContent = "Add to shelf"; }
  }
}
