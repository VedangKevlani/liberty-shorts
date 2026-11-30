// Shelf storage. One interface, two back ends:
//   SharedStore: a free Supabase project (database + file storage), so every device sees the same shelves, videos
//                and requests. Set it up with supabase/setup.sql and fill in public/shelf-config.json.
//   LocalStore:  IndexedDB in this browser only. Used until shelf-config.json is filled in, so the shelf still works
//                for one computer (and for testing).
// Rows: shelves {id, name, description, sort} · subjects {id, shelf_id, name, sort}
//       videos {id, shelf_id, subject_id, title, topic, file, thumb, seconds, bytes, created_at}
//       requests {id, shelf_id, subject_id, topic, votes, status, video_id, created_at}
// Hidden rows (the teacher's "remove" switch in the Supabase table editor) never reach the page.

export const PAGE = 3;   // videos shown per subject, and per "Load more"

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
export const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "shelf";
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/* ------------------------------------------------------------------ requests this browser has voted for */
const VOTED = "ls-voted";
export const voted = (id) => (JSON.parse(localStorage.getItem(VOTED) || "[]")).includes(id);
const markVoted = (id) => { const v = JSON.parse(localStorage.getItem(VOTED) || "[]"); if (!v.includes(id)) v.push(id); localStorage.setItem(VOTED, JSON.stringify(v.slice(-500))); };

/* ================================================================== shared (Supabase) */
class SharedStore {
  constructor({ supabaseUrl, supabaseAnonKey, bucket = "shelf" }) {
    this.url = supabaseUrl.replace(/\/$/, ""); this.key = supabaseAnonKey; this.bucket = bucket;
    this.mode = "shared";
  }
  headers(extra = {}) { return { apikey: this.key, Authorization: `Bearer ${this.key}`, ...extra }; }
  async rest(path, { method = "GET", body, prefer } = {}) {
    const r = await fetch(`${this.url}/rest/v1/${path}`, {
      method, body: body && JSON.stringify(body),
      headers: this.headers({ ...(body ? { "Content-Type": "application/json" } : {}), ...(prefer ? { Prefer: prefer } : {}) }),
    });
    if (!r.ok) throw new Error(`The shelf didn't answer (${r.status}). Check the internet connection and try again.`);
    return r.status === 204 ? null : r.json();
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
  async videos(subjectId, offset = 0) {
    const rows = await this.rest(`videos?select=*&subject_id=eq.${subjectId}&order=created_at.desc&limit=${PAGE + 1}&offset=${offset}`);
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
    const r = await fetch(`${this.url}/storage/v1/object/${this.bucket}/${path}`, {
      method: "POST", body: blob, headers: this.headers({ "Content-Type": type, "x-upsert": "false", "cache-control": "31536000" }),
    });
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
  async videos(subjectId, offset = 0) {
    await this.db();
    const rows = (await this.all("videos")).filter((v) => v.subject_id === subjectId).sort((a, b) => b.created_at.localeCompare(a.created_at));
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
  try { cfg = await (await fetch("shelf-config.json", { cache: "no-store" })).json(); } catch { /* no config: local */ }
  if (cfg.supabaseUrl && cfg.supabaseAnonKey) return new SharedStore(cfg);
  return new LocalStore(seed);
}

/** A URL for a stored file (video or thumbnail), whichever store it lives in. */
export async function fileUrl(store, path) {
  return store.fileUrlAsync ? store.fileUrlAsync(path) : store.fileUrl(path);
}
