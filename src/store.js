// Shelf storage. One interface, two back ends:
//   SharedStore: a free Supabase project (database + file storage), so every device sees the same shelves, videos
//                and requests. Set it up with supabase/setup.sql and fill in public/shelf-config.json.
//   LocalStore:  IndexedDB in this browser only. Used until shelf-config.json is filled in, so the shelf still works
//                for one computer (and for testing).
// Rows: shelves {id, name, description, sort} · subjects {id, shelf_id, name, sort}
//       videos {id, shelf_id, subject_id, title, topic, file, thumb, lesson, grade, seconds, bytes, created_at}
//                lesson: the lesson as text beside the video (src/lessonfile.js), or null for older videos
//                grade: the school grade it's for (the shelf's grade filter), or null
//       requests {id, shelf_id, subject_id, topic, class_teacher, status, created_at}: private to
//                teachers (supabase/setup.sql). Anyone can send one; only signed-in teachers can read them.
// Hidden rows (the teacher's "remove" switch in the Supabase table editor) never reach the page.

import { asset } from "./paths.js";
import { readLesson } from "./lessonfile.js";

export const PAGE = 3;

// Search, filter and sort for a shelf's videos. sort: "new" (newest first, the default) | "old" | "az" (title A to Z).
// q matches the title or the topic, ignoring case. Characters with a meaning in database filters are dropped.
export const cleanQuery = (q) => String(q || "").replace(/[,()*%\\"'.:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
const ORDER = { new: "created_at.desc", old: "created_at.asc", az: "title.asc" };   // videos shown per subject, and per "Load more"

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
export const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "shelf";
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/* ================================================================== shared (Supabase) */
const SESSION = "ls-teacher-session";
const DENIED = "Only teachers who are signed in can do this. Sign in again.";
const UPDATE = "The site owner should run supabase/setup.sql again in the Supabase SQL Editor.";

class SharedStore {
  constructor({ supabaseUrl, supabaseAnonKey, bucket = "shelf" }) {
    this.url = supabaseUrl.replace(/\/$/, ""); this.key = supabaseAnonKey; this.bucket = bucket;
    this.mode = "shared";
    this.loadSession();
  }
  // signed-in teachers send their own token, so the database knows who they are; everyone else sends the public key
  headers(extra = {}) { return { apikey: this.key, Authorization: `Bearer ${this.session ? this.session.access_token : this.key}`, ...extra }; }
  async rest(path, { method = "GET", body, prefer } = {}) {
    await this.fresh();
    const r = await fetch(`${this.url}/rest/v1/${path}`, {
      method, body: body && JSON.stringify(body),
      headers: this.headers({ ...(body ? { "Content-Type": "application/json" } : {}), ...(prefer ? { Prefer: prefer } : {}) }),
    });
    // a sign-in that has gone bad must never stop anyone reading the shelves: read again as a visitor
    if (r.status === 401 && this.session && method === "GET") {
      const again = await fetch(`${this.url}/rest/v1/${path}`, { headers: { apikey: this.key, Authorization: `Bearer ${this.key}` } });
      if (again.ok) return again.json();
    }
    if (r.status === 401 || r.status === 403) throw new Error(DENIED);
    if (!r.ok) {
      // a message from the database's own checks (raise exception '...') is written for people: show it
      const j = await r.json().catch(() => ({}));
      const fail = (m) => Object.assign(new Error(m), { code: j && j.code });
      if (j && j.code === "P0001" && j.message) throw fail(j.message);
      // a database function or column the page needs isn't there: the newest supabase/setup.sql hasn't been run yet
      if (j && j.code === "PGRST202") throw fail(`The database needs an update for this (${path.replace(/^rpc\//, "")} is missing). ${UPDATE}`);
      if (j && (j.code === "PGRST204" || j.code === "42703")) throw fail(`The database needs an update for this (a column is missing). ${UPDATE}`);
      throw fail(`The shelf didn't answer (${r.status}). Check the internet connection and try again.`);
    }
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  }
  rpc(name, body = {}) { return this.rest(`rpc/${name}`, { method: "POST", body }); }

  /* ---------------------------------------------------------------- teacher sign-in (Supabase Auth)
     Email and password. Teachers ask for an account on the site; the site owner approves it (supabase/setup.sql). */
  loadSession() { try { this.session = JSON.parse(localStorage.getItem(SESSION) || "null"); } catch { this.session = null; } }
  saveSession(s) { this.session = s; try { s ? localStorage.setItem(SESSION, JSON.stringify(s)) : localStorage.removeItem(SESSION); } catch {} }
  get email() { return (this.session && this.session.email) || ""; }
  async auth(path, body) {
    const r = await fetch(`${this.url}/auth/v1/${path}`, { method: "POST", headers: { apikey: this.key, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = String(j.error_description || j.msg || j.message || "");
      throw new Error(/invalid login|invalid grant|credentials/i.test(msg) ? "That email or password isn't right." : msg || `Sign-in didn't work (${r.status}).`);
    }
    return j;
  }
  keep(j) {
    this.saveSession({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in || 3600) * 1000,
      email: (j.user && j.user.email) || this.email });
  }
  /** Signs in; returns the account ({role: pending | teacher | super | removed, name, email, ...}). */
  async signIn(email, password) {
    this.keep(await this.auth("token?grant_type=password", { email: String(email).trim(), password }));
    return this.me(true);
  }
  /** Asks for a teacher account. It can sign in straight away but does nothing until the site owner approves it. */
  async signUp({ email, password, name, classes }) {
    const j = await this.auth("signup", { email: String(email).trim(), password, data: { name, classes } });
    if (!j.access_token) return { confirm: true };   // the project still asks new accounts to confirm their email
    this.keep(j);
    return this.me(true);
  }
  /** The signed-in account (cached), or null. */
  async me(force) {
    if (!this.session) return (this.profile = null);
    if (this.profile && !force) return this.profile;
    try { this.profile = await this.rpc("my_profile"); }
    catch (e) {
      if (e.message === DENIED) { this.saveSession(null); return (this.profile = null); }
      this.profile = { email: this.email, name: "", role: (await this.isTeacher()) ? "teacher" : "pending" };
    }
    return this.profile;
  }
  async updateProfile(name, classes) { await this.rpc("update_my_profile", { new_name: name, new_classes: classes }); return this.me(true); }
  /** A sign-in token lasts an hour: renew it shortly before it runs out (sign out if that fails). */
  async fresh() {
    const s = this.session;
    if (!s || s.expires_at - Date.now() > 60_000) return;
    try { this.keep(await this.auth("token?grant_type=refresh_token", { refresh_token: s.refresh_token })); } catch { this.saveSession(null); }
  }
  async isTeacher() {
    if (!this.session) return false;
    try { return (await this.rpc("is_teacher")) === true; } catch { return false; }
  }
  /**
   * A teacher swaps their password (the site owner sets the first one). The current password is checked first by
   * signing in with it again, which also gives a fresh token for the change.
   */
  async changePassword(current, next) {
    if (!this.session) throw new Error("Sign in first.");
    try { this.keep(await this.auth("token?grant_type=password", { email: this.email, password: current })); }
    catch { throw new Error("Your current password isn't right."); }
    const r = await fetch(`${this.url}/auth/v1/user`, {
      method: "PUT", headers: { apikey: this.key, Authorization: `Bearer ${this.session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ password: next }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      const msg = String(j.msg || j.message || j.error_description || "");
      throw new Error(/same|different/i.test(msg) ? "The new password must be different from the current one."
        : /weak|short|length|characters/i.test(msg) ? `That password is too weak. ${msg}` : msg || `The password couldn't be changed (${r.status}).`);
    }
  }

  async signOut() {
    const s = this.session;
    this.saveSession(null); this.profile = null;
    if (s) fetch(`${this.url}/auth/v1/logout`, { method: "POST", headers: { apikey: this.key, Authorization: `Bearer ${s.access_token}` } }).catch(() => {});
  }
  shelves() { return this.rest("shelves?select=id,name,description,sort,created_by&order=sort.asc,created_at.asc"); }
  renameShelf(id, name, description) { return this.rpc("rename_shelf", { sid: id, new_name: name, new_description: description || "" }); }
  renameSubject(id, name) { return this.rpc("rename_subject", { subid: id, new_name: name }); }
  async createShelf({ name, description }) {
    const [row] = await this.rest("shelves", { method: "POST", body: { id: `${slug(name)}-${uid().slice(0, 4)}`, name, description }, prefer: "return=representation" });
    return row;
  }
  subjects(shelfId) { return this.rest(`subjects?select=id,shelf_id,name,sort,created_by&shelf_id=eq.${encodeURIComponent(shelfId)}&order=sort.asc,created_at.asc`); }
  async createSubject(shelfId, name) {
    const [row] = await this.rest("subjects", { method: "POST", body: { shelf_id: shelfId, name }, prefer: "return=representation" });
    return row;
  }
  async videos(subjectId, offset = 0, { q = "", sort = "new", grade = null } = {}) {
    const term = cleanQuery(q);
    const find = term ? `&or=(title.ilike.${encodeURIComponent(`*${term}*`)},topic.ilike.${encodeURIComponent(`*${term}*`)})` : "";
    const g = grade ? `&grade=eq.${+grade}` : "";
    const rows = await this.rest(`videos?select=*&subject_id=eq.${subjectId}${find}${g}&order=${ORDER[sort] || ORDER.new}&limit=${PAGE + 1}&offset=${offset}`);
    return { items: rows.slice(0, PAGE), more: rows.length > PAGE };
  }
  /** The grades a shelf has videos for, lowest first ([] if none have a grade, or before the grade column exists). */
  async shelfGrades(shelfId) {
    try {
      const rows = await this.rest(`videos?select=grade&shelf_id=eq.${encodeURIComponent(shelfId)}&grade=not.is.null&limit=2000`);
      return [...new Set(rows.map((r) => r.grade))].sort((a, b) => a - b);
    } catch { return []; }
  }
  /** Every video on a shelf, in short (for the PEP topics page). */
  shelfVideos(shelfId) { return this.rest(`videos?select=id,title,topic,subject_id,lesson,created_at&shelf_id=eq.${encodeURIComponent(shelfId)}&order=created_at.desc&limit=2000`); }
  /** One video by its id (a shared link), or null if it isn't on a shelf (removed or hidden). */
  async video(id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const rows = await this.rest(`videos?select=*&id=eq.${id}`);
    return rows[0] || null;
  }
  /** Views and "Did this help?" answers for the signed-in teacher's own videos (every video for the site owner):
   *  [{video_id, views, helped, not_helped}]. [] for anyone else, or before the database has it. */
  myVideoStats() { return this.session ? this.rpc("my_video_stats").catch(() => []) : Promise.resolve([]); }
  /** The teacher who added a video (or the site owner) sets its grade; null for none. */
  setVideoGrade(id, grade) { return this.rpc("set_video_grade", { vid: id, new_grade: grade ? +grade : null }); }
  /** "Did this help?" after the quick check: only the video and the answer. Best effort. */
  feedback(video_id, helped) { return this.rest("feedback", { method: "POST", body: { video_id, helped: !!helped }, prefer: "return=minimal" }).catch(() => {}); }
  /** Ask for a video. Anyone can; the row can't be read back (only teachers read requests). */
  async createRequest({ shelf_id, subject_id, topic, class_teacher, class_teacher_id }) {
    const row = { id: uid(), shelf_id, subject_id, topic, class_teacher, class_teacher_id: class_teacher_id || null };
    await this.rest("requests", { method: "POST", body: row, prefer: "return=minimal" });
    return row;
  }
  /** Teachers a student can pick as their class teacher: [{id, name}]. */
  classTeachers() { return this.rpc("class_teachers").catch(() => []); }
  /** Every request, with its shelf, subject and who handled it (teachers only). */
  teacherRequests() { return this.rpc("teacher_requests"); }
  setRequestStatus(id, status) { return this.rpc("set_request_status", { rid: id, new_status: status }); }
  deleteRequest(id) { return this.rpc("delete_request", { rid: id }); }
  /** One view or download of a shelf video. Best effort: counting must never get in the way of watching. */
  track(kind, video_id, who = {}) {
    const body = { kind, video_id, device: who.device || null };
    // a signed-in teacher is counted by their account; a student only by the class teacher they picked (if any)
    if (!this.session && who.teacher) body.class_teacher = who.teacher;
    this.rest("events", { method: "POST", body, prefer: "return=minimal" }).catch(() => {});
  }
  /** "Trouble signing in?": goes to the site owner. */
  help({ email, name, problem, details }) {
    return this.rest("help_requests", { method: "POST", prefer: "return=minimal",
      body: { email: String(email).trim().toLowerCase(), name, problem, details: details || null } });
  }
  /* the site owner's admin page */
  adminOverview() { return this.rpc("admin_overview"); }
  adminSetRole(id, role) { return this.rpc("admin_set_role", { target: id, new_role: role }); }
  adminSetPassword(email, password) { return this.rpc("admin_set_password", { target_email: email, temp_password: password }); }
  adminResolveHelp(id) { return this.rpc("admin_resolve_help", { hid: id }); }
  adminSeen() { return this.rpc("admin_alerts_seen"); }
  adminEmailStatus() { return this.rpc("admin_email_status"); }
  adminTestEmail() { return this.rpc("admin_test_email"); }
  /** Storage, this month's estimated downloads and database size against the free limits (supabase/setup.sql);
   *  also emails the site owner if one is getting close. null if the database doesn't have it yet. */
  adminUsage() { return this.rpc("usage_check").catch(() => null); }
  /** A teacher removes a video they added: the row first (the database checks it's theirs), then its two files. */
  async removeVideo(id) {
    const f = await this.rpc("remove_video", { vid: id });
    const paths = [f && f.file, f && f.thumb, f && f.lesson].filter(Boolean);
    if (paths.length) {
      await this.fresh();
      // best effort: the video is already off the shelf even if a file stays behind
      await fetch(`${this.url}/storage/v1/object/${this.bucket}`, { method: "DELETE",
        headers: this.headers({ "Content-Type": "application/json" }), body: JSON.stringify({ prefixes: paths }) }).catch(() => {});
    }
  }
  async upload(path, blob, type) {
    await this.fresh();
    const r = await fetch(`${this.url}/storage/v1/object/${this.bucket}/${path}`, {
      method: "POST", body: blob, headers: this.headers({ "Content-Type": type, "x-upsert": "false", "cache-control": "31536000" }),
    });
    if (r.status === 401 || r.status === 403) throw new Error(DENIED);
    if (!r.ok) throw new Error(`The video couldn't be uploaded (${r.status}).`);
  }
  async publish({ shelf_id, subject_id, title, topic, blob, thumb, lesson, grade, seconds, request_id }, onStep = () => {}) {
    const id = uid(), base = `${slug(title)}-${id.slice(0, 8)}`;
    // the free plan's 1 GB of storage: uploads stop 60 MB short of it (supabase/setup.sql checks this too)
    const room = await this.rpc("shelf_room").catch(() => null);   // null: the database doesn't have the check yet
    if (room && room.used >= room.limit - room.margin) {
      const mb = (b) => Math.round(b / 1048576);
      throw new Error(`The shelf's free storage is full (${mb(room.used)} MB of ${mb(room.limit)} MB). Remove a video nobody needs, wait a few hours for its files to go, then add this one. Download it now so it isn't lost.`);
    }
    onStep("Uploading the video…");
    await this.upload(`videos/${base}.mp4`, blob, "video/mp4");
    if (thumb) await this.upload(`thumbs/${base}.jpg`, thumb, "image/jpeg");
    // the lesson file is a bonus: if it can't be saved, the video still goes on
    let lessonPath = null;
    if (lesson) {
      try {
        await this.upload(`lessons/${base}.json`, new Blob([JSON.stringify(lesson)], { type: "application/json" }), "application/json");
        lessonPath = `lessons/${base}.json`;
      } catch (e) { console.warn("lesson file not saved", e); }
    }
    onStep("Putting it on the shelf…");
    const body = { id, shelf_id, subject_id, title, topic, file: `videos/${base}.mp4`, thumb: thumb ? `thumbs/${base}.jpg` : null,
      ...(lessonPath ? { lesson: lessonPath } : {}), ...(grade ? { grade: +grade } : {}), seconds: Math.round(seconds), bytes: blob.size };
    let row;
    try { [row] = await this.rest("videos", { method: "POST", prefer: "return=representation", body }); }
    catch (e) {
      // the files are uploaded: a database without the grade column yet must not lose the video
      if (!body.grade || (e.code !== "PGRST204" && e.code !== "42703")) throw e;
      delete body.grade;
      [row] = await this.rest("videos", { method: "POST", prefer: "return=representation", body });
    }
    if (request_id) await this.rest("rpc/fulfil_request", { method: "POST", body: { rid: request_id, vid: id } }).catch(() => {});
    return row;
  }
  fileUrl(path) { return path ? `${this.url}/storage/v1/object/public/${this.bucket}/${path}` : ""; }
}

/* ================================================================== this browser only (IndexedDB) */
const TABLES = ["shelves", "subjects", "videos", "requests", "files"];
class LocalStore {
  constructor(seed) { this.mode = "local"; this.seed = seed; this.urls = new Map(); }
  // this browser only: no accounts, the person at the computer is the teacher
  get email() { return ""; }
  async signIn() { return this.me(); }
  async me() { return { name: "This computer", email: "", role: "teacher", local: true }; }
  async isTeacher() { return true; }
  async signOut() {}
  async signUp() { throw new Error("Accounts need the shared shelf (shelf-config.json)."); }
  async help() { throw new Error("This needs the shared shelf (shelf-config.json)."); }
  async classTeachers() { return []; }
  track() {}
  feedback() {}
  async removeVideo(id) {
    const v = (await this.all("videos")).find((x) => x.id === id);
    if (!v) return;
    await this.tx("videos", "readwrite", (s) => s.delete(id));
    for (const f of [v.file, v.thumb, v.lesson].filter(Boolean)) await this.tx("files", "readwrite", (s) => s.delete(f));
  }
  db() {
    return (this._db ||= new Promise((ok, no) => {
      const q = indexedDB.open("liberty-shelf", 1);
      q.onupgradeneeded = () => TABLES.forEach((t) => q.result.createObjectStore(t, { keyPath: "id" }));
      q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
    }).then(async (db) => { this.raw = db; await this.seedOnce(); return db; }));
  }
  async tx(table, mode, fn) {
    const db = this.raw || await this.db();
    return new Promise((ok, no) => {
      const t = db.transaction(table, mode), s = t.objectStore(table);
      const q = fn(s);
      t.oncomplete = () => ok(q && q.result); t.onerror = () => no(t.error);
    });
  }
  all(table) { return this.tx(table, "readonly", (s) => s.getAll()); }
  put(table, row) { return this.tx(table, "readwrite", (s) => s.put(row)).then(() => row); }
  async seedOnce() {
    const have = await this.tx("shelves", "readonly", (s) => s.count());
    if (have) return;
    for (const sh of this.seed) {
      await this.put("shelves", { id: sh.id, name: sh.name, description: sh.description, sort: sh.sort, created_at: new Date().toISOString() });
      for (const [i, name] of sh.subjects.entries()) await this.put("subjects", { id: uid(), shelf_id: sh.id, name, sort: (i + 1) * 10, created_at: new Date().toISOString() });
    }
  }
  byOrder(rows) { return rows.sort((a, b) => (a.sort ?? 100) - (b.sort ?? 100) || String(a.created_at).localeCompare(b.created_at)); }
  async shelves() { await this.db(); return this.byOrder(await this.all("shelves")); }
  async createShelf({ name, description }) { return this.put("shelves", { id: `${slug(name)}-${uid().slice(0, 4)}`, name, description, sort: 100, created_at: new Date().toISOString() }); }
  async subjects(shelfId) { await this.db(); return this.byOrder((await this.all("subjects")).filter((s) => s.shelf_id === shelfId)); }
  async renameShelf(id, name, description) {
    const sh = (await this.all("shelves")).find((x) => x.id === id);
    if (sh) await this.put("shelves", { ...sh, name, description });
  }
  async renameSubject(id, name) {
    const su = (await this.all("subjects")).find((x) => x.id === id);
    if (!su) return;
    if ((await this.subjects(su.shelf_id)).some((x) => x.id !== id && same(x.name, name))) throw new Error("That subject is already on this shelf.");
    await this.put("subjects", { ...su, name });
  }
  async createSubject(shelf_id, name) {
    if ((await this.subjects(shelf_id)).some((s) => same(s.name, name))) throw new Error("That subject is already on this shelf.");
    return this.put("subjects", { id: uid(), shelf_id, name, sort: 100, created_at: new Date().toISOString() });
  }
  async shelfGrades(shelfId) {
    await this.db();
    return [...new Set((await this.all("videos")).filter((v) => v.shelf_id === shelfId && v.grade).map((v) => v.grade))].sort((a, b) => a - b);
  }
  async shelfVideos(shelfId) { await this.db(); return (await this.all("videos")).filter((v) => v.shelf_id === shelfId); }
  async video(id) { await this.db(); return (await this.all("videos")).find((v) => v.id === id) || null; }
  async myVideoStats() { return []; }
  async setVideoGrade(id, grade) {
    const v = (await this.all("videos")).find((x) => x.id === id);
    if (v) await this.put("videos", { ...v, grade: grade ? +grade : null });
  }
  async videos(subjectId, offset = 0, { q = "", sort = "new", grade = null } = {}) {
    await this.db();
    const term = cleanQuery(q).toLowerCase();
    const by = { new: (a, b) => b.created_at.localeCompare(a.created_at), old: (a, b) => a.created_at.localeCompare(b.created_at),
      az: (a, b) => a.title.localeCompare(b.title, "en", { sensitivity: "base" }) }[sort] || ((a, b) => b.created_at.localeCompare(a.created_at));
    const rows = (await this.all("videos")).filter((v) => v.subject_id === subjectId && (!grade || v.grade === +grade) &&
      (!term || `${v.title} ${v.topic || ""}`.toLowerCase().includes(term))).sort(by);
    return { items: rows.slice(offset, offset + PAGE), more: rows.length > offset + PAGE };
  }
  async createRequest(req) {
    await this.db();
    return this.put("requests", { id: uid(), ...req, votes: 1, status: "open", video_id: null, created_at: new Date().toISOString() });
  }
  async teacherRequests() {
    await this.db();
    const [rs, shelves, subjects] = await Promise.all([this.all("requests"), this.all("shelves"), this.all("subjects")]);
    const name = (list, id) => (list.find((x) => x.id === id) || {}).name || "";
    return rs.map((r) => ({ ...r, shelf: name(shelves, r.shelf_id), subject: name(subjects, r.subject_id), mine: false }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  async deleteRequest(id) { await this.tx("requests", "readwrite", (s) => s.delete(id)); }
  async setRequestStatus(id, status) {
    const r = (await this.all("requests")).find((x) => x.id === id);
    if (r) await this.put("requests", { ...r, status, handled_at: status === "open" ? null : new Date().toISOString() });
  }
  async publish({ shelf_id, subject_id, title, topic, blob, thumb, lesson, grade, seconds, request_id }, onStep = () => {}) {
    const id = uid();
    onStep("Putting it on the shelf…");
    await this.put("files", { id: `v-${id}`, blob });
    if (thumb) await this.put("files", { id: `t-${id}`, blob: thumb });
    if (lesson) await this.put("files", { id: `l-${id}`, blob: new Blob([JSON.stringify(lesson)], { type: "application/json" }) });
    const row = await this.put("videos", { id, shelf_id, subject_id, title, topic, file: `v-${id}`, thumb: thumb ? `t-${id}` : null,
      lesson: lesson ? `l-${id}` : null, grade: grade ? +grade : null,
      seconds: Math.round(seconds), bytes: blob.size, created_at: new Date().toISOString() });
    if (request_id) {
      const r = (await this.all("requests")).find((x) => x.id === request_id);
      if (r) await this.put("requests", { ...r, status: "done", video_id: id });
    }
    return row;
  }
  /** Files live in IndexedDB: hand out object URLs (resolved async, cached). */
  async fileUrlAsync(path) {
    if (!path) return "";
    if (!this.urls.has(path)) {
      const f = (await this.all("files")).find((x) => x.id === path);
      this.urls.set(path, f ? URL.createObjectURL(f.blob) : "");
    }
    return this.urls.get(path);
  }
}

/** The store for this page: shared when shelf-config.json is filled in, else this browser only. */
export async function openStore(seed) {
  let cfg = {};
  try { cfg = await (await fetch(asset("shelf-config.json"), { cache: "no-store" })).json(); } catch { /* no config: local */ }
  if (cfg.supabaseUrl && cfg.supabaseAnonKey) return new SharedStore(cfg);
  return new LocalStore(seed);
}

/** A URL for a stored file (video or thumbnail), whichever store it lives in. */
export async function fileUrl(store, path) {
  return store.fileUrlAsync ? store.fileUrlAsync(path) : store.fileUrl(path);
}

/** A video's lesson file (src/lessonfile.js), or null: older videos have none, and a lesson that can't be read
 *  just means no quick check. Kept once read. */
const lessons = new Map();
export function lessonOf(store, v) {
  if (!v || !v.lesson) return Promise.resolve(null);
  if (!lessons.has(v.lesson)) {
    lessons.set(v.lesson, fileUrl(store, v.lesson)
      .then((url) => fetch(url))
      .then((r) => (r.ok ? r.json() : null))
      .then(readLesson)
      .catch(() => { lessons.delete(v.lesson); return null; }));
  }
  return lessons.get(v.lesson);
}
