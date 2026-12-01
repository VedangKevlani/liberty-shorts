// Shrink shelf videos (run by .github/workflows/shrink.yml; needs ffmpeg and ffprobe).
//
// For each video the database hasn't marked as shrunk: download it, re-encode it with x264 (settings below), check
// the new file (same length, picture and sound present, actually smaller), upload it under a new name, switch the
// video to it, and only then delete the old copy. If any step fails, the video keeps its current file.
//
// Settings: H.264 High profile, CRF 22, slowest preset, tuned for animation, a keyframe every 10 s, AAC 64 kbit/s
// mono, moov atom first (starts playing before it has fully downloaded). On the shelf's lessons this measured about
// 60% smaller with SSIM 0.985 against the original, which looks the same. Plays on every phone, tablet and computer.
//
// Environment: SHELF_ROBOT_EMAIL, SHELF_ROBOT_PASSWORD (the robot account, see README), and optionally
// CHECK_ONLY=1 (print how many are waiting, for the workflow), KEEP_OLD=1 (don't delete old copies).
import { readFileSync, writeFileSync, statSync, mkdirSync, rmSync, appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cfg = JSON.parse(readFileSync(new URL("../public/shelf-config.json", import.meta.url), "utf8"));
const URL_ = cfg.supabaseUrl.replace(/\/$/, ""), KEY = cfg.supabaseAnonKey, BUCKET = "shelf";
const X264 = ["-c:v", "libx264", "-preset", "veryslow", "-tune", "animation", "-crf", "22", "-profile:v", "high", "-level", "4.0",
  "-pix_fmt", "yuv420p", "-g", "300", "-c:a", "aac", "-b:a", "64k", "-ac", "1", "-movflags", "+faststart"];

let token = null;
const H = (extra = {}) => ({ apikey: KEY, Authorization: `Bearer ${token || KEY}`, ...extra });
async function call(path, init = {}) {
  const r = await fetch(`${URL_}${path}`, init);
  const text = await r.text();
  if (!r.ok) throw new Error(`${init.method || "GET"} ${path.split("?")[0]}: ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const rpc = (name, body = {}) => call(`/rest/v1/rpc/${name}`, { method: "POST", headers: H({ "Content-Type": "application/json" }), body: JSON.stringify(body) });

/** Delete shelf files, and say which really went: Storage answers with the files it deleted, and quietly skips any
 *  it isn't allowed to see or delete. */
async function remove(paths) {
  if (!paths.length) return 0;
  const gone = await call(`/storage/v1/object/${BUCKET}`, { method: "DELETE", headers: H({ "Content-Type": "application/json" }),
    body: JSON.stringify({ prefixes: paths }) }).catch((e) => { console.log(`  couldn't delete (${e.message})`); return []; });
  const n = Array.isArray(gone) ? gone.length : 0;
  if (n < paths.length) console.log(`::warning::${paths.length - n} file(s) weren't deleted (is the newest supabase/setup.sql run?)`);
  return n;
}

/** Tidy-up: delete shelf files no video uses (originals of shrunk videos, files left by Remove), once they are over
 *  6 hours old, so a teacher's upload that is still being saved is never touched. */
const TIDY_AFTER_H = 6;
async function tidy() {
  let used;
  try { used = new Set((await rpc("shelf_files_in_use")).map((r) => r.path)); }
  catch (e) { console.log(`tidy-up skipped: ${e.message.slice(0, 120)}`); return; }
  const old = [];
  for (const folder of ["videos", "thumbs", "lessons"]) {
    const files = await call(`/storage/v1/object/list/${BUCKET}`, { method: "POST", headers: H({ "Content-Type": "application/json" }),
      body: JSON.stringify({ prefix: folder, limit: 1000, offset: 0 }) });
    for (const f of files || []) {
      const path = `${folder}/${f.name}`, age = (Date.now() - new Date(f.created_at || f.updated_at || 0)) / 36e5;
      // only videos, thumbnails and lesson files (not the dashboard's ".emptyFolderPlaceholder" or anything else)
      const ours = /^videos\/[a-z0-9-]+\.mp4$|^thumbs\/[a-z0-9-]+\.jpg$|^lessons\/[a-z0-9-]+\.json$/.test(path);
      if (f.id && ours && !used.has(path) && age > TIDY_AFTER_H) old.push(path);
    }
  }
  if (!old.length) { console.log("tidy-up: nothing to delete"); return; }
  const n = await remove(old);
  console.log(`tidy-up: deleted ${n} unused file(s)`);
}

/** Seconds of video, and whether there is a picture and a sound track. */
function probe(file) {
  const out = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", file]).toString());
  const kinds = (out.streams || []).map((s) => s.codec_type);
  return { seconds: Number(out.format && out.format.duration) || 0, video: kinds.includes("video"), audio: kinds.includes("audio") };
}

async function main() {
  const { SHELF_ROBOT_EMAIL: email, SHELF_ROBOT_PASSWORD: password } = process.env;
  if (!email || !password) {
    // not set up yet: a quiet skip (a failure every 30 minutes would email the owner each time)
    console.log("::notice::Video shrinking isn't set up yet: add the SHELF_ROBOT_EMAIL and SHELF_ROBOT_PASSWORD secrets (README, Smaller videos).");
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "waiting=0\n");
    return;
  }
  const auth = await call("/auth/v1/token?grant_type=password", { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }) });
  token = auth.access_token;
  if (!(await rpc("is_robot"))) throw new Error("The robot account isn't set as the robot (README, Smaller videos, step 2).");

  const list = await rpc("videos_to_shrink");
  console.log(`${list.length} video(s) to shrink`);
  if (process.env.CHECK_ONLY) {
    await tidy();   // cheap, needs no ffmpeg: runs every time
    // free limits: emails the site owner (once a month each) when storage, downloads or the database get close
    try {
      const u = await rpc("usage_check"), mb = (b) => Math.round(b / 1048576);
      console.log(`free limits: storage ${mb(u.storage)}/${mb(u.storage_limit)} MB, downloads this month ~${mb(u.egress)}/${mb(u.egress_limit)} MB, database ${mb(u.db)}/${mb(u.db_limit)} MB`);
    } catch (e) { console.log(`free limits not checked: ${e.message.slice(0, 120)}`); }
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `waiting=${list.length}\n`);
    return;
  }
  const dir = join(tmpdir(), "shrink"); mkdirSync(dir, { recursive: true });
  let saved = 0, done = 0;
  for (const v of list) {
    const src = join(dir, "in.mp4"), out = join(dir, "out.mp4");
    try {
      const r = await fetch(`${URL_}/storage/v1/object/public/${BUCKET}/${v.file}`);
      if (!r.ok) throw new Error(`download ${r.status}`);
      writeFileSync(src, Buffer.from(await r.arrayBuffer()));
      const before = probe(src), oldBytes = statSync(src).size;
      execFileSync("ffmpeg", ["-v", "error", "-y", "-i", src, ...X264, out], { stdio: "inherit" });
      const after = probe(out), newBytes = statSync(out).size;
      // the new file must be complete and really smaller, or nothing changes
      if (!after.video || after.audio !== before.audio || Math.abs(after.seconds - before.seconds) > 0.25) {
        throw new Error(`the new file doesn't match (length ${after.seconds.toFixed(2)} s vs ${before.seconds.toFixed(2)} s)`);
      }
      if (newBytes > oldBytes * 0.9) {
        await rpc("mark_video_optimized", { vid: v.id });
        console.log(`${v.file}: already small (${(oldBytes / 1e6).toFixed(1)} MB), left as it is`);
        continue;
      }
      // a fresh name each time (a run that stopped halfway may have left a file under an earlier one)
      const base = v.file.replace(/^videos\//, "").replace(/\.mp4$/, "").replace(/-s[a-z0-9]{4}$/, "");
      const target = `videos/${base}-s${Math.random().toString(36).slice(2, 6).padEnd(4, "0")}.mp4`;
      await call(`/storage/v1/object/${BUCKET}/${target}`, { method: "POST", body: readFileSync(out),
        headers: H({ "Content-Type": "video/mp4", "x-upsert": "false", "cache-control": "31536000" }) });
      const old = await rpc("swap_video_file", { vid: v.id, new_file: target, new_bytes: newBytes });
      if (old && old !== target && !process.env.KEEP_OLD) await remove([old]);
      saved += oldBytes - newBytes; done++;
      console.log(`${v.file} -> ${target}: ${(oldBytes / 1e6).toFixed(1)} MB -> ${(newBytes / 1e6).toFixed(1)} MB`);
    } catch (e) {
      console.log(`${v.file}: skipped, nothing changed (${e.message})`);
      process.exitCode = 1;   // the run shows as failed, so GitHub emails the owner
    } finally {
      rmSync(src, { force: true }); rmSync(out, { force: true });
    }
  }
  console.log(`shrunk ${done} video(s), saved ${(saved / 1e6).toFixed(1)} MB`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
