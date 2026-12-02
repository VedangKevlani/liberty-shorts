// "Upload a video" in the studio: put an MP4 the teacher already has (an older download, a video made elsewhere) on a
// shelf, without making it here. It goes through the same publish as a made video (store.publish): the free-storage
// check, the thumbnail, the shrink job (made about 60% smaller within half an hour), Remove, the backup.
// It has no lesson file, so it gets no quick check, read-along, worksheet or Edit. Only its title and topic can be
// checked by the safety rules; the teacher confirms the video itself suits ages 8 to 12.
import { thumbnail, GRADES } from "./shelf.js";
import { checkText, cleanLine } from "./safety.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MAX_BYTES = 52428800, MAX_SECONDS = 600;   // the shelf's limits (supabase/setup.sql): 50 MB, 10 minutes

/** Length and whether the browser can show its picture: {seconds, picture} or null if it can't be read at all. */
function videoInfo(file) {
  return new Promise((ok) => {
    const v = document.createElement("video"), url = URL.createObjectURL(file);
    const done = (x) => { URL.revokeObjectURL(url); ok(x); };
    v.preload = "metadata"; v.muted = true;
    v.onloadedmetadata = () => done({ seconds: v.duration, picture: v.videoWidth > 0 });
    v.onerror = () => done(null);
    v.src = url;
    setTimeout(() => done(null), 15000);
  });
}

export class UploadDialog {
  /** gradeFor(topic): a PEP topic's grade, or null. */
  constructor(store, { gradeFor = () => null } = {}) {
    this.store = store; this.gradeFor = gradeFor; this.ctx = {};
    $("upGrade").innerHTML = `<option value="">No grade</option>${GRADES.map((g) => `<option value="${g}">Grade ${g}</option>`).join("")}`;
    $("upShelf").onchange = () => this.fillSubjects();
    $("upFile").onchange = () => this.picked();
    $("upTopic").oninput = () => { const g = this.gradeFor($("upTopic").value); if (g && !$("upGrade").value) $("upGrade").value = String(g); };
    $("upForm").onsubmit = (e) => { e.preventDefault(); this.send(); };
    $("upLink").onclick = () => $("upDlg").close();
  }

  /** ctx: {topic, shelf_id, subject_id, request_id} when it's for a request or a PEP topic (the studio's forShelf). */
  async open(ctx = {}) {
    this.ctx = ctx; this.info = null;
    $("upForm").reset(); $("upForm").hidden = false; $("upDone").hidden = true;
    $("upErr").textContent = ""; $("upFileNote").textContent = "MP4 only, up to 50 MB and 10 minutes.";
    $("upTopic").value = ctx.topic || ""; $("upTitle").value = ctx.topic || "";
    $("upGrade").value = String(this.gradeFor(ctx.topic) || "");
    $("upDlg").showModal();
    try {
      const shelves = await this.store.shelves();
      $("upShelf").innerHTML = shelves.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("");
      $("upShelf").value = ctx.shelf_id && shelves.some((s) => s.id === ctx.shelf_id) ? ctx.shelf_id : (shelves.find((s) => s.id === "pep") || shelves[0] || {}).id || "";
      await this.fillSubjects();
    } catch (e) { $("upErr").textContent = e.message || "The shelves couldn't load. Check the internet connection."; }
  }

  async fillSubjects() {
    const subs = await this.store.subjects($("upShelf").value);
    $("upSubject").innerHTML = subs.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
    if (this.ctx.subject_id && subs.some((s) => s.id === this.ctx.subject_id)) $("upSubject").value = this.ctx.subject_id;
  }

  /** A file was chosen: check it, and fill in the title from its name if the title is empty. */
  async picked() {
    const f = $("upFile").files[0], note = $("upFileNote");
    this.info = null; $("upErr").textContent = "";
    if (!f) return;
    if (f.type !== "video/mp4" && !/\.mp4$/i.test(f.name)) { note.textContent = "That isn't an MP4 video. Pick a .mp4 file."; return; }
    if (f.size > MAX_BYTES) { note.textContent = `That file is ${(f.size / 1048576).toFixed(0)} MB; the shelf takes up to 50 MB. Make it shorter or smaller first.`; return; }
    note.textContent = "Reading the video…";
    const info = await videoInfo(f);
    if (!info || !info.picture || !(info.seconds > 0)) { note.textContent = "This browser can't play that video, so students' browsers may not either. Try another MP4 (H.264)."; return; }
    if (info.seconds > MAX_SECONDS) { note.textContent = `That video is ${Math.round(info.seconds / 60)} minutes long; the shelf takes up to 10 minutes.`; return; }
    this.info = info;
    note.textContent = `${Math.floor(info.seconds / 60)}:${String(Math.round(info.seconds % 60)).padStart(2, "0")} long, ${(f.size / 1048576).toFixed(1)} MB. Ready to add.`;
    if (!$("upTitle").value.trim()) $("upTitle").value = f.name.replace(/\.mp4$/i, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  }

  async send() {
    const err = $("upErr"), f = $("upFile").files[0];
    err.textContent = "";
    const title = cleanLine($("upTitle").value, 80), topic = cleanLine($("upTopic").value, 120) || title;
    if (!f || !this.info) { err.textContent = f ? $("upFileNote").textContent : "Choose the video file first."; return; }
    if (title.length < 2) { err.textContent = "Give the video a title."; $("upTitle").focus(); return; }
    for (const [t, kind] of [[title, "name"], [topic, "topic"]]) {
      const c = checkText(t, kind);
      if (!c.ok) { err.textContent = c.reason; return; }
    }
    if (!$("upSubject").value) { err.textContent = "Pick a subject (add one to the shelf first if it has none)."; return; }
    if (!$("upOk").checked) { err.textContent = "Tick the box to confirm the video suits ages 8 to 12 and you may share it."; return; }
    const go = $("upGo");
    go.disabled = true;
    try {
      const blob = f.type === "video/mp4" ? f : new Blob([f], { type: "video/mp4" });
      go.textContent = "Making the thumbnail…";
      const thumb = await thumbnail(blob, Math.min(3, this.info.seconds / 3));
      const shelf_id = $("upShelf").value;
      await this.store.publish({ shelf_id, subject_id: $("upSubject").value, title, topic, blob, thumb, lesson: null,
        grade: $("upGrade").value ? +$("upGrade").value : null, seconds: Math.max(1, this.info.seconds),
        request_id: this.ctx.shelf_id === shelf_id ? this.ctx.request_id || null : null },
        (step) => { go.textContent = step; });
      $("upForm").hidden = true; $("upDone").hidden = false;
      $("upLink").href = `#/shelf/${encodeURIComponent(shelf_id)}`;
      $("upLink").textContent = `See it on the ${$("upShelf").selectedOptions[0].textContent} shelf`;
    } catch (e) { err.textContent = e.message || "It couldn't be added. Try again."; }
    finally { go.disabled = false; go.textContent = "Add to shelf"; }
  }
}
