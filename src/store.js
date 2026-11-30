// Shelf storage. One interface, two back ends:
//   SharedStore: a free Supabase project (database + file storage), so every device sees the same shelves, videos
//                and requests. Set it up with supabase/setup.sql and fill in public/shelf-config.json.
//   LocalStore:  IndexedDB in this browser only. Used until shelf-config.json is filled in, so the shelf still works
//                for one computer (and for testing).
// Rows: shelves {id, name, description, sort} · subjects {id, shelf_id, name, sort}
//       videos {id, shelf_id, subject_id, title, topic, file, thumb, seconds, bytes, created_at}
//       requests {id, shelf_id, subject_id, topic, votes, status, video_id, created_at}
// Hidden rows (the teacher's "remove" switch in the Supabase table editor) never reach the page.

import { asset } from "./paths.js";

export const PAGE = 3;

// Search, filter and sort for a shelf's videos. sort: "new" (newest first, the default) | "old" | "az" (title A to Z).
// q matches the title or the topic, ignoring case. Characters with a meaning in database filters are dropped.
export const cleanQuery = (q) => String(q || "").replace(/[,()*%\\"'.:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
const ORDER = { new: "created_at.desc", old: "created_at.asc", az: "title.asc" };   // videos shown per subject, and per "Load more"

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
export const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "shelf";
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/* ------------------------------------------------------------------ requests this browser has voted for */
const VOTED = "ls-voted";
export const voted = (id) => (JSON.parse(localStorage.getItem(VOTED) || "[]")).includes(id);
const markVoted = (id) => { const v = JSON.parse(localStorage.getItem(VOTED) || "[]"); if (!v.includes(id)) v.push(id); localStorage.setItem(VOTED, JSON.stringify(v.slice(-500))); };

/* ================================================================== shared (Supabase) */
const SESSION = "ls-teacher-session";
const DENIED = "Only teachers who are signed in can do this. Sign in again in the studio.";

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
    if (!r.ok) throw new Error(`The shelf didn't answer (${r.status}). Check the internet connection and try again.`);
    return r.status === 204 ? null : r.json();
  }

  /* ---------------------------------------------------------------- teacher sign-in (Supabase Auth)
     Email and password. The site owner makes each teacher's account in the Supabase dashboard and adds the email to
     the teachers list (supabase/lock.sql); nobody can sign themselves up into the list. */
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
  /** Signs in; returns true if the account is on the teachers list. */
  async signIn(email, password) {
    this.keep(await this.auth("token?grant_type=password", { email: String(email).trim(), password }));
    if (await this.isTeacher()) return true;
    await this.signOut();
    return false;
  }
  /** A sign-in token lasts an hour: renew it shortly before it runs out (sign out if that fails). */
  async fresh() {
    const s = this.session;
    if (!s || s.expires_at - Date.now() > 60_000) return;
    try { this.keep(await this.auth("token?grant_type=refresh_token", { refresh_token: s.refresh_token })); } catch { this.saveSession(null); }
  }
  async isTeacher() {
    if (!this.session) return false;
    try { return (await this.rest("rpc/is_teacher", { method: "POST", body: {} })) === true; } catch { return false; }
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
    this.saveSession(null);
    if (s) fetch(`${this.url}/auth/v1/logout`, { method: "POST", headers: { apikey: this.key, Authorization: `Bearer ${s.access_token}` } }).catch(() => {});
  }
  shelves() { return this.rest("shelves?select=id,name,description,sort&order=sort.asc,created_at.asc"); }
  async createShelf({ name, description }) {
    const [row] = await this.rest("shelves", { method: "POST", body: { id: `${slug(name)}-${uid().slice(0, 4)}`, name, description }, prefer: "return=representation" });
    return row;
  }
  subjects(shelfId) { return this.rest(`subjects?select=id,shelf_id,name,sort&shelf_id=eq.${encodeURIComponent(shelfId)}&order=sort.asc,created_at.asc`); }
  async createSubject(shelfId, name) {
    const [row] = await this.rest("subjects", { method: "POST", body: { shelf_id: shelfId, name }, prefer: "return=representation" });
    return row;
  }
  async videos(subjectId, offset = 0, { q = "", sort = "new" } = {}) {
    const term = cleanQuery(q);
    const find = term ? `&or=(title.ilike.${encodeURIComponent(`*${term}*`)},topic.ilike.${encodeURIComponent(`*${term}*`)})` : "";
    const rows = await this.rest(`videos?select=*&subject_id=eq.${subjectId}${find}&order=${ORDER[sort] || ORDER.new}&limit=${PAGE + 1}&offset=${offset}`);
    return { items: rows.slice(0, PAGE), more: rows.length > PAGE };
  }
  requests(shelfId) { return this.rest(`requests?select=*&shelf_id=eq.${encodeURIComponent(shelfId)}&status=eq.open&order=votes.desc,created_at.asc&limit=200`); }
  async createRequest({ shelf_id, subject_id, topic }) {
    const open = await this.requests(shelf_id);
    const dup = open.find((r) => r.subject_id === subject_id && same(r.topic, topic));
    if (dup) { await this.vote(dup.id); return { ...dup, votes: dup.votes + 1, existing: true }; }
    const [row] = await this.rest("requests", { method: "POST", body: { shelf_id, subject_id, topic }, prefer: "return=representation" });
    markVoted(row.id);
    return row;
  }
  async vote(id) { if (voted(id)) return; await this.rest("rpc/vote_request", { method: "POST", body: { rid: id } }); markVoted(id); }
  async upload(path, blob, type) {
    await this.fresh();
    const r = await fetch(`${this.url}/storage/v1/object/${this.bucket}/${path}`, {
      method: "POST", body: blob, headers: this.headers({ "Content-Type": type, "x-upsert": "false", "cache-control": "31536000" }),
    });
    if (r.status === 401 || r.status === 403) throw new Error(DENIED);
    if (!r.ok) throw new Error(`The video couldn't be uploaded (${r.status}).`);
  }
  async publish({ shelf_id, subject_id, title, topic, blob, thumb, seconds, request_id }, onStep = () => {}) {
    const id = uid(), base = `${slug(title)}-${id.slice(0, 8)}`;
    onStep("Uploading the video…");
    await this.upload(`videos/${base}.mp4`, blob, "video/mp4");
    if (thumb) await this.upload(`thumbs/${base}.jpg`, thumb, "image/jpeg");
    onStep("Putting it on the shelf…");
    const [row] = await this.rest("videos", { method: "POST", prefer: "return=representation", body: {
      id, shelf_id, subject_id, title, topic, file: `videos/${base}.mp4`, thumb: thumb ? `thumbs/${base}.jpg` : null,
      seconds: Math.round(seconds), bytes: blob.size } });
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
  async signIn() { return true; }
  async isTeacher() { return true; }
  async signOut() {}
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
  async createSubject(shelf_id, name) {
    if ((await this.subjects(shelf_id)).some((s) => same(s.name, name))) throw new Error("That subject is already on this shelf.");
    return this.put("subjects", { id: uid(), shelf_id, name, sort: 100, created_at: new Date().toISOString() });
  }
  async videos(subjectId, offset = 0, { q = "", sort = "new" } = {}) {
    await this.db();
    const term = cleanQuery(q).toLowerCase();
    const by = { new: (a, b) => b.created_at.localeCompare(a.created_at), old: (a, b) => a.created_at.localeCompare(b.created_at),
      az: (a, b) => a.title.localeCompare(b.title, "en", { sensitivity: "base" }) }[sort] || ((a, b) => b.created_at.localeCompare(a.created_at));
    const rows = (await this.all("videos")).filter((v) => v.subject_id === subjectId &&
      (!term || `${v.title} ${v.topic || ""}`.toLowerCase().includes(term))).sort(by);
    return { items: rows.slice(offset, offset + PAGE), more: rows.length > offset + PAGE };
  }
  async requests(shelfId) {
    await this.db();
    return (await this.all("requests")).filter((r) => r.shelf_id === shelfId && r.status === "open")
      .sort((a, b) => b.votes - a.votes || a.created_at.localeCompare(b.created_at));
  }
  async createRequest({ shelf_id, subject_id, topic }) {
    const dup = (await this.requests(shelf_id)).find((r) => r.subject_id === subject_id && same(r.topic, topic));
    if (dup) { await this.vote(dup.id); return { ...dup, existing: true }; }
    const row = await this.put("requests", { id: uid(), shelf_id, subject_id, topic, votes: 1, status: "open", video_id: null, created_at: new Date().toISOString() });
    markVoted(row.id);
    return row;
  }
  async vote(id) {
    if (voted(id)) return;
    const r = (await this.all("requests")).find((x) => x.id === id);
    if (r) await this.put("requests", { ...r, votes: r.votes + 1 });
    markVoted(id);
  }
  async publish({ shelf_id, subject_id, title, topic, blob, thumb, seconds, request_id }, onStep = () => {}) {
    const id = uid();
    onStep("Putting it on the shelf…");
    await this.put("files", { id: `v-${id}`, blob });
    if (thumb) await this.put("files", { id: `t-${id}`, blob: thumb });
    const row = await this.put("videos", { id, shelf_id, subject_id, title, topic, file: `v-${id}`, thumb: thumb ? `t-${id}` : null,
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
