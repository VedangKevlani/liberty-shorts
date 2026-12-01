// Accounts: sign in, ask for a teacher account, "trouble signing in?", Profile, the teachers' Requests page and the
// site owner's admin page. Students never have accounts. The database rules are in supabase/setup.sql; this file
// only draws pages and calls the store.
//
// Roles: pending (asked for an account, waiting for approval: can do nothing extra), teacher, super (the site owner),
// removed. Teachers and the site owner see the Requests page; only the site owner sees the admin page.
import { cleanLine } from "./safety.js";
import { nameProblem } from "./shelf.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "never");
function ago(iso) {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 14) return `${Math.round(s / 86400)} days ago`;
  return day(iso);
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const n = (x) => Number(x || 0).toLocaleString();

export const ROLE_NAME = { pending: "Waiting for approval", teacher: "Teacher", super: "Site owner", removed: "No access", robot: "Video shrinker (robot)" };
const TEACHER_CAN = [
  "See and manage video requests from students (the Requests page)",
  "Make videos in the studio, on a laptop or desktop computer",
  "Put videos on shelves, add subjects and make new shelves",
  "See which PEP topics still need a video (the PEP topics page)",
];
const PERMS = {
  pending: ["Watch videos and ask for them, like everyone", "Nothing else yet: the site owner has to approve your account first"],
  teacher: TEACHER_CAN,
  super: [...TEACHER_CAN, "Approve teacher accounts and remove access", "Give someone a temporary password",
    "See how each class and each teacher uses the site: requests, views and downloads (the Admin page)", "Get an email alert when something needs you"],
  removed: ["Watch videos and ask for them, like everyone", "Your teacher access was removed. Ask the site owner if this is a mistake."],
};
/** Ten letters and digits that can't be mixed up (no 0/O, 1/l/I). */
const tempPassword = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");

export class Account {
  /** opts: studio (on the studio page), handheld, canMake (this page can make videos now), onChange() after sign-in
   *  or sign-out, onMake(request) to make a requested video here. */
  constructor(store, opts) {
    Object.assign(this, { store, ...opts });
    this.profile = null;
    this.reqView = { status: "open", mine: false, q: "" };
    this.bindPassword();
  }
  get signedIn() { return !!this.profile && !this.profile.local; }
  get role() { return this.profile ? this.profile.role : null; }
  get isTeacher() { return this.role === "teacher" || this.role === "super"; }
  get isSuper() { return this.role === "super"; }
  get displayName() { const p = this.profile || {}; return p.name || (p.email || "").split("@")[0] || "Teacher"; }

  async load() {
    try { this.profile = await this.store.me(); } catch { this.profile = null; }
    return this.profile;
  }

  /** Draw one account page into #accountView. page: signin | signup | help | profile | requests | admin */
  show(page) {
    const root = $("accountView");
    const draw = { signin: this.signInPage, signup: this.signUpPage, help: this.helpPage, profile: this.profilePage,
      requests: this.requestsPage, admin: this.adminPage }[page];
    return draw.call(this, root);
  }

  shelvesHref() { return this.studio ? "../" : "#/shelf/pep"; }
  go(hash) { if (location.hash === hash) this.show(hash.slice(2)); else location.hash = hash; }
  /** Where a person lands after signing in. */
  home() { return !this.isTeacher ? "#/profile" : this.studio && !this.handheld ? "#/make" : "#/requests"; }

  /* ================================================================ sign in */
  signInPage(root) {
    root.innerHTML = `<div class="signin">
      <h1 class="shelf-title">Teacher sign-in</h1>
      <p class="shelf-sub">${this.studio ? "The studio is where teachers make videos for the shelves." : "For teachers: see video requests and look after the shelves."}</p>
      <form id="signinForm" class="signin-card" novalidate>
        <label class="field-label" for="siEmail">Email</label>
        <input id="siEmail" class="inp" type="email" autocomplete="username" required>
        <label class="field-label" for="siPass">Password</label>
        <input id="siPass" class="inp" type="password" autocomplete="current-password" required>
        <p class="form-err" id="siErr" role="alert"></p>
        <button type="submit" class="btn primary wide" id="siGo">Sign in</button>
      </form>
      <p class="acct-links"><a href="#/signup">Ask for a teacher account</a><a href="#/help">Trouble signing in?</a></p>
      <p class="dl-note">Students: no sign-in needed. <a href="${this.shelvesHref()}">Go to the shelves</a>.</p>
    </div>`;
    $("siEmail").focus();
    $("signinForm").onsubmit = async (e) => {
      e.preventDefault();
      const email = $("siEmail").value.trim(), pass = $("siPass").value;
      $("siErr").textContent = "";
      if (!email || !pass) { $("siErr").textContent = "Type your email and password."; return; }
      $("siGo").disabled = true; $("siGo").textContent = "Signing in…";
      try {
        this.profile = await this.store.signIn(email, pass);
        if (!this.profile) throw new Error("That didn't work. Try again.");
        this.onChange();
        this.go(this.home());
      } catch (err) {
        $("siErr").innerHTML = `${esc(err.message)} <a href="#/help">Trouble signing in?</a>`;
        $("siGo").disabled = false; $("siGo").textContent = "Sign in";
      }
    };
  }

  /* ================================================================ ask for a teacher account */
  signUpPage(root) {
    root.innerHTML = `<div class="signin">
      <h1 class="shelf-title">Ask for a teacher account</h1>
      <p class="shelf-sub">The site owner gets your request and approves it. You can sign in straight away, but you can
        only see requests and make videos once you're approved.</p>
      <form id="signupForm" class="signin-card" novalidate autocomplete="off">
        <label class="field-label" for="suName">Your name, as students know you</label>
        <input id="suName" class="inp" maxlength="60" placeholder="For example: Ms. Campbell" autocomplete="name">
        <label class="field-label" for="suClasses">Classes you teach</label>
        <input id="suClasses" class="inp" maxlength="120" placeholder="For example: Grade 5B, Grade 6 science">
        <label class="field-label" for="suEmail">Email</label>
        <input id="suEmail" class="inp" type="email" autocomplete="username">
        <label class="field-label" for="suPass">Password <span class="opt">(at least 8 characters)</span></label>
        <input id="suPass" class="inp" type="password" autocomplete="new-password">
        <label class="field-label" for="suAgain">Password again</label>
        <input id="suAgain" class="inp" type="password" autocomplete="new-password">
        <p class="form-err" id="suErr" role="alert"></p>
        <button type="submit" class="btn primary wide" id="suGo">Send my request</button>
      </form>
      <p class="acct-links"><a href="#/signin">I already have an account</a><a href="#/help">Trouble signing in?</a></p>
    </div>`;
    $("suName").focus();
    $("signupForm").onsubmit = async (e) => {
      e.preventDefault();
      const name = cleanLine($("suName").value, 60), classes = cleanLine($("suClasses").value, 120), email = $("suEmail").value.trim();
      const pass = $("suPass").value, again = $("suAgain").value, err = $("suErr");
      err.textContent = "";
      const bad = nameProblem(name) || (!classes && "Type the classes you teach.") || (!EMAIL.test(email) && "Type your email address.")
        || (pass.length < 8 && "The password needs at least 8 characters.") || (pass !== again && "The two passwords don't match.");
      if (bad) { err.textContent = bad; return; }
      $("suGo").disabled = true; $("suGo").textContent = "Sending…";
      try {
        const r = await this.store.signUp({ email, password: pass, name, classes });
        if (r && r.confirm) {
          root.querySelector(".signin").innerHTML = `<h1 class="shelf-title">Check your email</h1>
            <p class="shelf-sub">We sent a link to ${esc(email)}. Open it to finish, then wait for the site owner to approve you.</p>`;
          return;
        }
        this.profile = r; this.onChange(); this.go("#/profile");
      } catch (e2) {
        const m = String(e2.message || "");
        err.textContent = /already|registered|exists/i.test(m) ? "There's already an account with that email. Sign in, or use Trouble signing in."
          : /not allowed|disabled/i.test(m) ? "New accounts are switched off at the moment. Use Trouble signing in to tell the site owner."
          : /password/i.test(m) ? m : m || "That didn't work. Try again.";
        $("suGo").disabled = false; $("suGo").textContent = "Send my request";
      }
    };
  }

  /* ================================================================ trouble signing in */
  helpPage(root) {
    const p = this.profile || {};
    root.innerHTML = `<div class="signin">
      <h1 class="shelf-title">Trouble signing in?</h1>
      <p class="shelf-sub">Tell the site owner what's wrong. They'll get in touch, usually with a temporary password.</p>
      <form id="helpForm" class="signin-card" novalidate autocomplete="off">
        <label class="field-label" for="hName">Your name</label>
        <input id="hName" class="inp" maxlength="60" value="${esc(p.name || "")}">
        <label class="field-label" for="hEmail">The email you use (or want to use) to sign in</label>
        <input id="hEmail" class="inp" type="email" value="${esc(p.email || "")}">
        <fieldset class="help-opts"><legend class="field-label">What's wrong?</legend>
          <label><input type="radio" name="hProblem" value="forgot" checked> I forgot my password</label>
          <label><input type="radio" name="hProblem" value="waiting"> My account is still waiting for approval</label>
          <label><input type="radio" name="hProblem" value="other"> Something else</label>
        </fieldset>
        <label class="field-label" for="hDetails">Anything else? <span class="opt">(optional)</span></label>
        <textarea id="hDetails" class="inp area" rows="3" maxlength="500"></textarea>
        <p class="form-err" id="hErr" role="alert"></p>
        <button type="submit" class="btn primary wide" id="hGo">Send</button>
      </form>
      <p class="acct-links"><a href="#/signin">Back to sign-in</a></p>
    </div>`;
    $("hName").focus();
    $("helpForm").onsubmit = async (e) => {
      e.preventDefault();
      const name = cleanLine($("hName").value, 60), email = $("hEmail").value.trim(), err = $("hErr");
      const bad = nameProblem(name) || (!EMAIL.test(email) && "Type your email address.");
      if (bad) { err.textContent = bad; return; }
      $("hGo").disabled = true;
      try {
        await this.store.help({ name, email, problem: document.querySelector("input[name=hProblem]:checked").value,
          details: cleanLine($("hDetails").value, 500) });
        $("helpForm").outerHTML = `<p class="ok-line signin-card" role="status">Sent. The site owner has been told and will get back to you.</p>`;
      } catch (e2) { err.textContent = e2.message || "That didn't send. Try again."; $("hGo").disabled = false; }
    };
  }

  /* ================================================================ profile */
  profilePage(root) {
    const p = this.profile || {}, role = p.role || "pending";
    root.innerHTML = `<div class="profile">
      <div class="profile-head">
        <span class="avatar big" aria-hidden="true">${esc(this.displayName[0] || "?")}</span>
        <div><h1 class="shelf-title">${esc(this.displayName)}</h1>
          <p class="shelf-sub">${esc(p.email || "")} <span class="role-badge role-${esc(role)}">${esc(ROLE_NAME[role] || role)}</span></p></div>
      </div>
      ${role === "pending" ? `<p class="local-note">Your account is waiting for the site owner to approve it. You'll be able to see requests and make videos once it's approved. Taking a while? <a href="#/help">Tell the site owner</a>.</p>` : ""}
      <div class="profile-grid">
        <section class="card">
          <h2 class="card-title">Your account</h2>
          <dl class="facts">
            <dt>Created</dt><dd>${day(p.created_at)}</dd>
            ${p.approved_at ? `<dt>Approved</dt><dd>${day(p.approved_at)}</dd>` : ""}
            <dt>Last sign-in</dt><dd>${ago(p.last_sign_in_at)}</dd>
            <dt>Classes</dt><dd>${esc(p.classes || "not given")}</dd>
          </dl>
          <div class="card-actions">
            <button type="button" class="btn primary small" id="changePw">Change password</button>
            <button type="button" class="btn ghost small" id="editMe">Edit name and classes</button>
            <button type="button" class="btn ghost small" id="logOut2">Log out</button>
          </div>
          <form id="meForm" class="me-form" hidden novalidate>
            <label class="field-label" for="meName">Name</label><input id="meName" class="inp" maxlength="60" value="${esc(p.name || "")}">
            <label class="field-label" for="meClasses">Classes you teach</label><input id="meClasses" class="inp" maxlength="120" value="${esc(p.classes || "")}">
            <p class="form-err" id="meErr" role="alert"></p>
            <div class="dlg-actions"><button type="button" class="btn ghost" id="meCancel">Cancel</button><button type="submit" class="btn primary">Save</button></div>
          </form>
        </section>
        <section class="card">
          <h2 class="card-title">What you can do</h2>
          <ul class="perms">${(PERMS[role] || PERMS.pending).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        </section>
      </div>
    </div>`;
    $("changePw").onclick = () => this.openPassword();
    $("logOut2").onclick = () => $("signOut").click();
    $("editMe").onclick = () => { $("meForm").hidden = false; $("meName").focus(); };
    $("meCancel").onclick = () => { $("meForm").hidden = true; };
    $("meForm").onsubmit = async (e) => {
      e.preventDefault();
      const name = cleanLine($("meName").value, 60), bad = nameProblem(name);
      if (bad) { $("meErr").textContent = bad; return; }
      try { this.profile = await this.store.updateProfile(name, cleanLine($("meClasses").value, 120)); this.onChange(); this.profilePage(root); }
      catch (err) { $("meErr").textContent = err.message; }
    };
  }

  openPassword() {
    $("pwForm").reset(); $("pwUser").value = this.profile?.email || ""; $("pwErr").textContent = "";
    $("pwForm").hidden = false; $("pwOk").hidden = true;
    $("pwDlg").showModal(); $("pwCurrent").focus();
  }
  bindPassword() {
    // the current password is checked first; the new one needs 8+ characters and typing twice
    $("pwForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const cur = $("pwCurrent").value, next = $("pwNew").value, again = $("pwAgain").value;
      $("pwErr").textContent = "";
      if (!cur) { $("pwErr").textContent = "Type your current password."; return; }
      if (next.length < 8) { $("pwErr").textContent = "The new password needs at least 8 characters."; return; }
      if (next !== again) { $("pwErr").textContent = "The two new passwords don't match."; return; }
      if (next === cur) { $("pwErr").textContent = "The new password must be different from the current one."; return; }
      $("pwGo").disabled = true; $("pwGo").textContent = "Changing…";
      try { await this.store.changePassword(cur, next); $("pwForm").hidden = true; $("pwOk").hidden = false; }
      catch (err) { $("pwErr").textContent = err.message; }
      finally { $("pwGo").disabled = false; $("pwGo").textContent = "Change password"; }
    });
  }

  /* ================================================================ requests (teachers) */
  async requestsPage(root) {
    root.innerHTML = `<p class="loading">Loading requests…</p>`;
    try { this.requests = await this.store.teacherRequests(); }
    catch (e) { root.innerHTML = `<p class="loading">${esc(e.message)}</p>`; return; }
    const v = this.reqView, rs = this.requests;
    const count = (st) => rs.filter((r) => r.status === st).length;
    const mineOpen = rs.filter((r) => r.mine && r.status === "open").length;
    root.innerHTML = `
      <div class="shelf-head"><div><h1 class="shelf-title">Requests</h1>
        <p class="shelf-sub">Videos students have asked for. ${n(count("open"))} waiting${mineOpen ? `, ${n(mineOpen)} from your class` : ""}.</p></div></div>
      <div class="req-tools">
        <div class="seg small-seg" role="radiogroup" aria-label="Show">
          ${[["open", `Waiting (${count("open")})`], ["done", `Made (${count("done")})`], ["declined", `Declined (${count("declined")})`], ["all", "All"]]
            .map(([k, t]) => `<label><input type="radio" name="reqStatus" value="${k}" ${v.status === k ? "checked" : ""}><span>${t}</span></label>`).join("")}
        </div>
        <label class="check"><input type="checkbox" id="reqMine" ${v.mine ? "checked" : ""}> Only my class</label>
        <div class="search-box small"><label class="sr" for="reqQ">Search requests</label>
          <input id="reqQ" type="search" placeholder="Search topic or class" value="${esc(v.q)}" autocomplete="off"></div>
      </div>
      <ul class="req-list" id="reqList"></ul>`;
    root.querySelectorAll("input[name=reqStatus]").forEach((x) => x.onchange = () => { v.status = x.value; this.drawRequests(); });
    $("reqMine").onchange = () => { v.mine = $("reqMine").checked; this.drawRequests(); };
    $("reqQ").oninput = () => { v.q = $("reqQ").value; this.drawRequests(); };
    $("reqList").onclick = (e) => this.requestAction(e);
    this.drawRequests();
  }

  drawRequests() {
    const v = this.reqView, q = v.q.trim().toLowerCase();
    const rows = this.requests.filter((r) => (v.status === "all" || r.status === v.status) && (!v.mine || r.mine)
      && (!q || `${r.topic} ${r.class_teacher || ""}`.toLowerCase().includes(q)));
    // how many students asked for the same topic on the same shelf
    const same = {};
    this.requests.forEach((r) => { const k = `${r.shelf_id}|${r.topic.toLowerCase()}`; same[k] = (same[k] || 0) + 1; });
    const studioMake = this.canMake(), elsewhereMake = !this.studio && !this.handheld;
    $("reqList").innerHTML = rows.length ? rows.map((r) => {
      const others = same[`${r.shelf_id}|${r.topic.toLowerCase()}`] - 1;
      return `<li class="req ${r.status}" data-id="${esc(r.id)}">
        <div class="req-main">
          <p class="req-topic">${esc(r.topic)}${others > 0 ? ` <span class="req-same">+${others} more asked</span>` : ""}</p>
          <p class="req-where">${esc(r.subject || "")}${r.subject ? " · " : ""}${esc(r.shelf || "")} shelf · ${ago(r.created_at)}</p>
          <p class="req-who">${r.class_teacher ? `Class: <b>${esc(r.class_teacher)}</b>${r.mine ? ` <span class="role-badge role-teacher">Your class</span>` : ""}`
            : `<span class="muted">No class given</span>`}</p>
          ${r.status !== "open" ? `<p class="req-done">${r.status === "done" ? "Made" : "Declined"}${r.handled_by ? ` by ${esc(r.handled_by)}` : ""} · ${ago(r.handled_at)}</p>` : ""}
        </div>
        <div class="req-actions">
          ${r.status === "open" ? `
            ${studioMake ? `<button type="button" class="btn primary small" data-act="make">Make it</button>`
              : elsewhereMake ? `<button type="button" class="btn primary small" data-act="studio">Make it in the studio</button>` : ""}
            <button type="button" class="btn ghost small" data-act="done">Mark as made</button>
            <button type="button" class="btn ghost small" data-act="declined">Decline</button>`
            : `<button type="button" class="btn ghost small" data-act="open">Reopen</button>`}
          <button type="button" class="btn ghost small danger" data-act="delete" aria-label="Delete the request for ${esc(r.topic)}">Delete</button>
        </div></li>`;
    }).join("") : `<li class="none">Nothing here.</li>`;
  }

  async requestAction(e) {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    const r = this.requests.find((x) => x.id === b.closest("[data-id]").dataset.id), act = b.dataset.act;
    if (!r) return;
    if (act === "make") { this.onMake(r); return; }
    if (act === "studio") {
      // the studio is another page: it picks the request up from this tab's storage
      sessionStorage.setItem("ls-make-request", JSON.stringify({ topic: r.topic, shelf_id: r.shelf_id, subject_id: r.subject_id, request_id: r.id }));
      location.href = "studio/#/make";
      return;
    }
    if (act === "delete") {
      if (!confirm(`Delete the request for “${r.topic}”? It's removed for every teacher and can't be undone.`)) return;
      b.disabled = true;
      try { await this.store.deleteRequest(r.id); this.requests = this.requests.filter((x) => x.id !== r.id); this.requestsPage($("accountView")); }
      catch (err) { b.disabled = false; alert(err.message); }
      return;
    }
    b.disabled = true;
    try {
      await this.store.setRequestStatus(r.id, act);
      r.status = act; r.handled_at = act === "open" ? null : new Date().toISOString(); r.handled_by = act === "open" ? null : this.displayName;
      this.requestsPage($("accountView"));
    } catch (err) { b.disabled = false; alert(err.message); }
  }

  /* ================================================================ admin (site owner) */
  async adminPage(root) {
    root.innerHTML = `<p class="loading">Loading…</p>`;
    let d;
    let mail = null;
    let usage = null;
    try { [d, mail, usage] = await Promise.all([this.store.adminOverview(), this.store.adminEmailStatus().catch(() => null), this.store.adminUsage()]); this.admin = d; }
    catch (e) { root.innerHTML = `<p class="loading">${esc(e.message)}</p>`; return; }
    const t = d.totals, pending = d.teachers.filter((x) => x.role === "pending"), unseen = d.alerts.filter((a) => !a.seen).length;
    const tile = (label, value, note = "") => `<div class="tile"><span class="tile-v">${n(value)}</span><span class="tile-l">${label}</span>${note ? `<span class="tile-n">${note}</span>` : ""}</div>`;
    const classes = d.classes.filter((c) => c.class_teacher);
    const unknown = d.classes.find((c) => !c.class_teacher);
    root.innerHTML = `
      <div class="shelf-head"><div><h1 class="shelf-title">Admin</h1>
        <p class="shelf-sub">Everything on Liberty Shorts, for the site owner only.</p></div>
        <button type="button" class="btn ghost small" id="adminRefresh">Refresh</button></div>
      ${this.emailHTML(d, mail)}
      ${this.usageHTML(usage)}

      <div class="tiles">
        ${tile("Views", t.views)}${tile("Downloads", t.downloads)}${t.answers != null ? tile("Said it helped", t.helped, `of ${n(t.answers)} who answered`) : ""}${tile("Requests waiting", t.open_requests, `${n(t.requests)} in all`)}
        ${tile("Videos", t.videos, `${n(t.shelves)} shelves`)}${tile("Classes", classes.length, "active")}${tile("Teachers", t.teachers, t.pending ? `${n(t.pending)} waiting` : "")}
      </div>

      <section class="card admin-sec">
        <h2 class="card-title">Needs you</h2>
        ${!pending.length && !d.help.length ? `<p class="muted">Nothing waiting.</p>` : ""}
        <ul class="todo">
          ${pending.map((p) => `<li data-uid="${esc(p.id)}"><div><b>${esc(p.name || p.email)}</b> asked for a teacher account
              <span class="muted">· ${esc(p.email)} · teaches ${esc(p.classes || "?")} · ${ago(p.created_at)}</span></div>
            <div class="todo-actions"><button type="button" class="btn primary small" data-role="teacher">Approve</button>
              <button type="button" class="btn ghost small" data-role="removed">Decline</button></div></li>`).join("")}
          ${d.help.map((h) => `<li data-help="${esc(h.id)}" data-email="${esc(h.email)}"><div><b>${esc(h.name)}</b> can't sign in:
              ${{ forgot: "forgot their password", waiting: "waiting for approval", other: "something else" }[h.problem]}
              <span class="muted">· ${esc(h.email)}${h.has_account ? "" : " (no account with this email)"} · ${ago(h.created_at)}</span>
              ${h.details ? `<p class="todo-detail">“${esc(h.details)}”</p>` : ""}<p class="temp-pw" hidden></p></div>
            <div class="todo-actions">${h.has_account ? `<button type="button" class="btn primary small" data-temp="1">Give a temporary password</button>` : ""}
              <button type="button" class="btn ghost small" data-resolve="1">Done</button></div></li>`).join("")}
        </ul>
      </section>

      <section class="card admin-sec">
        <div class="sec-head"><h2 class="card-title">Alerts ${unseen ? `<span class="badge">${unseen} new</span>` : ""}</h2>
          ${unseen ? `<button type="button" class="btn ghost small" id="alertsSeen">Mark all as read</button>` : ""}</div>
        <ul class="alerts">${d.alerts.length ? d.alerts.slice(0, 20).map((a) => `<li class="${a.seen ? "" : "new"}">
          <span class="alert-kind k-${esc(a.kind)}">${esc({ account: "Account", help: "Sign-in", shelf: "Shelf", request: "Request", usage: "Free limits" }[a.kind] || a.kind)}</span>
          <div><b>${esc(a.subject)}</b><span class="muted"> · ${ago(a.created_at)}${a.emailed ? " · emailed" : ""}</span>
          <p class="alert-body">${esc(a.body)}</p></div></li>`).join("") : `<li class="muted">No alerts yet.</li>`}</ul>
      </section>

      <section class="card admin-sec">
        <h2 class="card-title">Students, by class</h2>
        <p class="muted">Students don't sign in and no student is identified: this counts what was done under each class teacher they picked.</p>
        <div class="table-wrap"><table class="data"><thead><tr><th>Class teacher</th><th>Requests</th><th>Views</th><th>Downloads</th><th>On phones / tablets</th><th>Last active</th></tr></thead>
        <tbody>${classes.map((c) => `<tr><td><b>${esc(c.class_teacher)}</b></td><td>${n(c.requests)}</td><td>${n(c.views)}</td><td>${n(c.downloads)}</td><td>${n(c.on_phones)}</td><td>${ago(c.last_active)}</td></tr>`).join("")}
          ${unknown ? `<tr class="muted"><td>No class picked</td><td>${n(unknown.requests)}</td><td>${n(unknown.views)}</td><td>${n(unknown.downloads)}</td><td>${n(unknown.on_phones)}</td><td>${ago(unknown.last_active)}</td></tr>` : ""}
          ${!classes.length && !unknown ? `<tr><td colspan="6" class="muted">No activity yet.</td></tr>` : ""}</tbody></table></div>
      </section>

      <section class="card admin-sec">
        <h2 class="card-title">Teachers</h2>
        <div class="table-wrap"><table class="data"><thead><tr><th>Name</th><th>Role</th><th>Classes</th><th>Joined</th><th>Last sign-in</th>
          <th title="Shelves and subjects they made">Shelves / subjects</th><th>Videos made</th><th title="Requests they marked made, declined">Requests handled</th>
          <th title="Requests from students in their class">Class requests</th><th title="Views and downloads of the videos they made">Their videos: views / downloads</th>
          <th title="Videos they watched and downloaded while signed in">They watched / downloaded</th><th></th></tr></thead>
        <tbody>${d.teachers.map((p) => `<tr data-uid="${esc(p.id)}" data-email="${esc(p.email)}">
          <td><b>${esc(p.name || "–")}</b><br><span class="muted">${esc(p.email)}</span></td>
          <td><span class="role-badge role-${esc(p.role)}">${esc(ROLE_NAME[p.role] || p.role)}</span></td>
          <td>${esc(p.classes || "–")}</td><td>${day(p.created_at)}</td><td>${ago(p.last_sign_in_at)}</td>
          <td>${n(p.shelves)} / ${n(p.subjects)}</td><td>${n(p.videos)}</td><td>${n(p.handled)}</td><td>${n(p.class_requests)}</td>
          <td>${n(p.video_views)} / ${n(p.video_downloads)}</td><td>${n(p.own_views)} / ${n(p.own_downloads)}</td>
          <td class="row-actions">${p.role === "super" || p.role === "robot" ? "" : p.role === "teacher"
            ? `<button type="button" class="btn ghost small" data-role="removed">Remove access</button>`
            : `<button type="button" class="btn ghost small" data-role="teacher">${p.role === "pending" ? "Approve" : "Give access"}</button>`}
            ${p.role === "super" || p.role === "robot" ? "" : `<button type="button" class="btn ghost small" data-temp="1">Temporary password</button><p class="temp-pw" hidden></p>`}</td>
        </tr>`).join("")}</tbody></table></div>
      </section>

      <section class="card admin-sec">
        <h2 class="card-title">Videos</h2>
        <p class="muted">Views count each device once every 6 hours. "Did it help?" is the yes or no at the end of the quick check (nothing about who answered).</p>
        <div class="table-wrap"><table class="data"><thead><tr><th>Title</th><th>Shelf / subject</th><th>Grade</th><th>Made by</th><th>Added</th><th>Views</th><th>Downloads</th><th>Did it help? (yes / no)</th></tr></thead>
        <tbody>${d.videos.length ? d.videos.map((v) => `<tr><td><b>${esc(v.title)}</b></td><td>${esc(v.shelf)} / ${esc(v.subject)}</td><td>${v.grade ? n(v.grade) : "–"}</td>
          <td>${esc(v.made_by || "–")}</td><td>${day(v.created_at)}</td><td>${n(v.views)}</td><td>${n(v.downloads)}</td>
          <td>${v.helped != null ? `${n(v.helped)} / ${n(v.not_helped)}` : "–"}</td></tr>`).join("")
          : `<tr><td colspan="8" class="muted">No videos yet.</td></tr>`}</tbody></table></div>
      </section>`;
    $("adminRefresh").onclick = () => this.adminPage(root);
    if ($("testEmail")) $("testEmail").onclick = async () => {
      $("testEmail").disabled = true; $("testEmail").textContent = "Sending…";
      try { await this.store.adminTestEmail(); setTimeout(() => this.adminPage(root), 4000); }
      catch (e) { alert(e.message); $("testEmail").disabled = false; $("testEmail").textContent = "Send a test alert"; }
    };
    if ($("alertsSeen")) $("alertsSeen").onclick = async () => { await this.store.adminSeen().catch(() => {}); this.adminPage(root); this.onChange(); };
    root.onclick = (e) => this.adminAction(e, root);
  }

  /** Free limits: storage, this month's downloads and the database, as bars against Supabase's free plan. */
  usageHTML(u) {
    if (!u) return `<p class="local-note"><b>Free limits aren't watched yet.</b> Run supabase/setup.sql in the SQL Editor: it stops uploads before the free storage is full and emails you before downloads or the database reach their limits.</p>`;
    const mb = (b) => `${n(Math.round(b / 1048576))} MB`;
    const bar = (label, used, limit, note) => {
      const pct = Math.min(100, Math.round((used / limit) * 100));
      return `<div class="usage-row ${pct >= 85 ? "high" : pct >= 60 ? "mid" : ""}">
        <div class="usage-top"><b>${label}</b><span>${mb(used)} of ${mb(limit)} · ${pct}%</span></div>
        <div class="usage-bar" role="img" aria-label="${label}: ${pct}% of the free limit"><span style="width:${pct}%"></span></div>
        <p class="muted">${note}</p></div>`;
    };
    const left = u.avg_video ? Math.max(0, Math.floor((u.storage_limit - 62914560 - u.storage) / u.avg_video)) : null;
    return `<section class="card admin-sec usage">
      <h2 class="card-title">Free limits</h2>
      ${bar("Storage", u.storage, u.storage_limit, `Videos, thumbnails and lesson files. Uploads stop 60 MB short of the limit${left != null ? `; room for about ${n(left)} more videos` : ""}.`)}
      ${bar("Downloads this month", u.egress, u.egress_limit, `About ${n(u.views)} views and downloads since ${day(u.month_start)}, counted as if each video were watched in full (Supabase's real figure is lower; a device watching again within 6 hours isn't counted). You're emailed at 60% and 85%.`)}
      ${bar("Database", u.db, u.db_limit, "Shelves, videos, requests, accounts and view counts. You're emailed at 80%.")}
    </section>`;
  }

  /** Email alerts: on, or exactly what's missing, and what Resend answered to the last few emails. */
  emailHTML(d, mail) {
    if (!mail) {   // an older database: only the overall answer is known
      return d.email_ready ? "" : `<p class="local-note"><b>Email alerts are off.</b> Run supabase/setup.sql in the SQL Editor to see exactly what's missing.</p>`;
    }
    const missing = [];
    if (!mail.pg_net) missing.push("the pg_net extension (Database > Extensions > pg_net)");
    if (!mail.send_to) missing.push("your email address: <code>update alert_settings set send_to = 'you@example.com';</code>");
    if (!mail.key) missing.push(`your Resend API key in the Supabase Vault (${mail.secret_names ? `the Vault has: ${esc(mail.secret_names)}, but none of them holds a key starting with re_` : "the Vault is empty"}).
      In the SQL Editor run <code>select vault.create_secret('re_…your key…', 'resend_api_key');</code> with the key Resend showed you
      when you made it (the name you gave it in Resend doesn't matter)`);
    const replies = (mail.replies || []).map((r) => {
      const ok = r.status_code >= 200 && r.status_code < 300;
      return `<li class="${ok ? "ok" : "bad"}"><b>${ok ? "Sent" : r.status_code ? `Refused (${r.status_code})` : "No answer yet"}</b> · ${esc(r.subject)} · ${ago(r.at)}
        ${ok ? "" : `<span class="muted">${esc(r.reply)}</span>`}</li>`;
    }).join("");
    return `<section class="card admin-sec email-status ${missing.length ? "off" : "on"}">
      <div class="sec-head"><h2 class="card-title">Email alerts: ${missing.length ? "off" : "on"}</h2>
        ${missing.length ? "" : `<button type="button" class="btn ghost small" id="testEmail">Send a test alert</button>`}</div>
      ${missing.length ? `<p>Still missing:</p><ul>${missing.map((m) => `<li>${m}</li>`).join("")}</ul>` : ""}
      ${replies ? `<p class="muted">What Resend said to the last emails:</p><ul class="replies">${replies}</ul>` : ""}
    </section>`;
  }

  async adminAction(e, root) {
    const b = e.target.closest("button");
    if (!b || !root.contains(b)) return;
    const row = b.closest("[data-uid], [data-help]");
    if (!row) return;
    try {
      if (b.dataset.role) {
        const who = row.querySelector("b")?.textContent || "this person";
        if (b.dataset.role === "removed" && !confirm(`Remove ${who}'s teacher access? They can still sign in, but can't make or manage anything.`)) return;
        b.disabled = true;
        await this.store.adminSetRole(row.dataset.uid, b.dataset.role);
        this.adminPage(root);
      } else if (b.dataset.temp) {
        const email = row.dataset.email, pw = tempPassword();
        if (!confirm(`Give ${email} a new temporary password? Their old password stops working.`)) return;
        b.disabled = true;
        await this.store.adminSetPassword(email, pw);
        const out = row.querySelector(".temp-pw");
        out.hidden = false;
        out.innerHTML = `Temporary password: <code>${esc(pw)}</code>. Tell them in person or by message; they should change it on their Profile page.`;
        b.remove();
      } else if (b.dataset.resolve) {
        b.disabled = true;
        await this.store.adminResolveHelp(row.dataset.help);
        row.remove();
      }
    } catch (err) { b.disabled = false; alert(err.message); }
  }

  /** For the header: how many things on the admin page need the site owner. */
  async adminCount() {
    try { const d = await this.store.adminOverview(); return d.totals.pending + d.help.length + d.alerts.filter((a) => !a.seen).length; }
    catch { return 0; }
  }
}
