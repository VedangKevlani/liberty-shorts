// Weekly backup of the shelf (run by .github/workflows/backup.yml every Sunday; also by hand: node tools/backup.mjs).
//
// Copies everything a visitor can see: the shelves, subjects and videos (their rows), and every video, thumbnail and
// lesson file, into a folder with a restore.sql and a how-to. The workflow keeps that folder in a private GitHub
// repository and commits the changes each week.
// Only what's new is downloaded: shelf file names never change, so a file already in the folder is skipped. That
// keeps the weekly download (Supabase's monthly egress allowance) to the week's new videos, and git stores each file
// once, however many weeks it's backed up. Files no video uses any more leave the folder (the repository's history
// still has them).
// It reads with the public key only, so it copies nothing private: no accounts, emails, requests, view counts or
// hidden videos.
//
// Output folder (default "backup", which can already hold last week's backup):
//   shelf.json        every row, as read
//   restore.sql       puts the rows back (SQL Editor); safe to run twice
//   HOW-TO-RESTORE.txt
//   videos/ thumbs/ lessons/   the files, at the same paths as in the shelf's storage
//
// A file that can't be copied doesn't stop the rest. The workflow then fails after keeping what was copied, so GitHub
// emails the owner (a missing file usually means a broken video on the shelf).
import { readFileSync, writeFileSync, mkdirSync, appendFileSync, existsSync, statSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

const cfg = JSON.parse(readFileSync(new URL("../public/shelf-config.json", import.meta.url), "utf8"));
const URL_ = cfg.supabaseUrl.replace(/\/$/, ""), KEY = cfg.supabaseAnonKey, BUCKET = "shelf";
const OUT = process.argv[2] || "backup";
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };

/** Every row of a table a visitor can read, 1000 at a time (the database's page size). */
async function rows(table, order) {
  const all = [];
  for (let off = 0; ; off += 1000) {
    const r = await fetch(`${URL_}/rest/v1/${table}?select=*&order=${order}&limit=1000&offset=${off}`, { headers: H });
    if (!r.ok) throw new Error(`${table}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    const page = await r.json();
    all.push(...page);
    if (page.length < 1000) return all;
  }
}

/** Download one shelf file to OUT/<path>, unless the backup already has it. Returns the bytes downloaded (0 if it was
 *  already there), or throws. Shelf file names never change (a new or shrunk video gets a new name), so a file that's
 *  already in the backup is the same file. */
async function copy(path) {
  const to = join(OUT, path);
  if (existsSync(to) && statSync(to).size > 0) return 0;
  const r = await fetch(`${URL_}/storage/v1/object/public/${BUCKET}/${path}`);
  if (!r.ok) throw new Error(`${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length) throw new Error("empty file");
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, buf);
  return buf.length;
}

/** restore.sql: the rows as one JSON block, inserted with the database's own column types. Rows already there are
 *  left alone. A subject that already exists under the same name on the same shelf (a new project's PEP subjects,
 *  made by setup.sql with new ids) is used as it is, and its videos are moved onto it. A maker is kept if that
 *  account exists in the project; otherwise it becomes the site owner (who can then remove the video), as
 *  update-3.sql does for old videos. */
function restoreSQL(data) {
  const json = JSON.stringify({ shelves: data.shelves, subjects: data.subjects, videos: data.videos });
  let tag = "backup";
  while (json.includes(`$${tag}$`)) tag += "x";
  const maker = `'created_by', case when exists (select 1 from auth.users u where u.id::text = r ->> 'created_by') then r -> 'created_by'
           else to_jsonb((select id from profiles where role = 'super' order by created_at limit 1)) end`;
  return `-- Liberty Shorts: put the shelf back from the backup taken ${data.taken_at}.
-- ${data.shelves.length} shelves, ${data.subjects.length} subjects, ${data.videos.length} videos.
-- First: every supabase/*.sql file has been run on the project (setup, lock, accounts, update-2 onwards), and the
-- videos/, thumbs/ and lessons/ folders from this backup are uploaded into the "shelf" storage bucket.
-- Then: SQL Editor > New query > paste all of this > Run. Safe to run again: rows already there are left alone.

create temp table liberty_backup as select $${tag}$${json}$${tag}$::jsonb as j;

insert into shelves select (x).* from (
  select jsonb_populate_record(null::shelves, '{"hidden": false, "sort": 100}'::jsonb || r || jsonb_build_object(${maker})) as x
  from liberty_backup, jsonb_array_elements(j -> 'shelves') r) s
on conflict do nothing;

-- (a subject or video whose shelf or subject was hidden when the backup was taken isn't in it, so is skipped)
insert into subjects select (x).* from (
  select jsonb_populate_record(null::subjects, '{"hidden": false, "sort": 100}'::jsonb || r || jsonb_build_object(${maker})) as x
  from liberty_backup, jsonb_array_elements(j -> 'subjects') r
  where exists (select 1 from shelves sh where sh.id = r ->> 'shelf_id')) s
on conflict do nothing;

-- each subject in the backup, and the subject it is now (same shelf, same name)
create temp table liberty_subjects as
  select (r ->> 'id')::uuid as old_id, su.id as new_id
  from liberty_backup, jsonb_array_elements(j -> 'subjects') r
  join subjects su on su.shelf_id = r ->> 'shelf_id' and su.name = r ->> 'name';

insert into videos select (x).* from (
  select jsonb_populate_record(null::videos, '{"hidden": false, "optimized": false}'::jsonb || r || jsonb_build_object(${maker},
           'subject_id', (select new_id from liberty_subjects where old_id = (r ->> 'subject_id')::uuid))) as x
  from liberty_backup, jsonb_array_elements(j -> 'videos') r
  where exists (select 1 from liberty_subjects where old_id = (r ->> 'subject_id')::uuid)
    and exists (select 1 from shelves sh where sh.id = r ->> 'shelf_id')) s
on conflict do nothing;

drop table liberty_subjects;
drop table liberty_backup;
`;
}

const HOWTO = (data) => `Liberty Shorts shelf backup, last updated ${data.taken_at}
${data.shelves.length} shelves, ${data.subjects.length} subjects, ${data.videos.length} videos.
Updated every Sunday by the "Back up the shelf" job. Earlier weeks are in this repository's history (Commits).
To get it all: Code > Download ZIP.

What's here
  shelf.json      every shelf, subject and video row
  restore.sql     puts the rows back
  videos/ thumbs/ lessons/   the video files, thumbnails and lesson files

Not here (on purpose): teacher accounts, requests, view counts and hidden videos. Teachers ask for their accounts
again after a restore, and the site owner approves them.

To restore into a Supabase project (the same one, or a new one if the old one was lost):
  1. New project only: run every file in supabase/ in the SQL Editor, in the README's order, and make your own
     owner account again (README, "Accounts"). Put the new project's URL and key in public/shelf-config.json.
  2. Storage > shelf: upload the videos, thumbs and lessons folders (drag each folder in). Files already there can
     be skipped.
  3. SQL Editor > New query: paste restore.sql and Run.
  4. Open the site: the videos are back on their shelves.
`;

async function main() {
  const taken_at = new Date().toISOString();
  console.log(`Backing up ${URL_}`);
  const data = { taken_at, site: URL_,
    shelves: await rows("shelves", "created_at.asc"),
    subjects: await rows("subjects", "created_at.asc"),
    videos: await rows("videos", "created_at.asc") };
  console.log(`${data.shelves.length} shelves, ${data.subjects.length} subjects, ${data.videos.length} videos`);
  mkdirSync(OUT, { recursive: true });

  const problems = [], inUse = new Set();
  let files = 0, fresh = 0, bytes = 0;
  for (const v of data.videos) {
    for (const [what, path] of [["video", v.file], ["thumbnail", v.thumb], ["lesson", v.lesson]]) {
      if (!path) continue;
      inUse.add(path);
      try { const got = await copy(path); files++; if (got) { fresh++; bytes += got; } }
      catch (e) { problems.push(`"${v.title}": its ${what} (${path}) couldn't be copied (${e.message})`); }
    }
  }
  // files no video uses any more (removed videos, originals of shrunk ones) leave the folder; the backup repository's
  // history still has them
  let gone = 0;
  for (const folder of ["videos", "thumbs", "lessons"]) {
    const dir = join(OUT, folder);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!inUse.has(`${folder}/${name}`)) { rmSync(join(dir, name), { force: true }); gone++; }
    }
  }
  writeFileSync(join(OUT, "shelf.json"), JSON.stringify(data, null, 1));
  writeFileSync(join(OUT, "restore.sql"), restoreSQL(data));
  writeFileSync(join(OUT, "HOW-TO-RESTORE.txt"), HOWTO(data));

  const mb = (bytes / 1e6).toFixed(1);
  const line = `${files} file(s) backed up: ${fresh} new (${mb} MB downloaded), ${files - fresh} already there; ${gone} no longer used, taken out`;
  console.log(line);
  for (const p of problems) console.log(`::warning::${p}`);
  const day = taken_at.slice(0, 10);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `day=${day}\nproblems=${problems.length}\nsummary=${line}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Shelf backup, ${day}\n\n` +
      `| Shelves | Subjects | Videos | Files | New this week | Downloaded |\n|---|---|---|---|---|---|\n` +
      `| ${data.shelves.length} | ${data.subjects.length} | ${data.videos.length} | ${files} | ${fresh} | ${mb} MB |\n\n` +
      (problems.length ? `**${problems.length} file(s) couldn't be copied:**\n\n${problems.map((p) => `- ${p}`).join("\n")}\n` : "Every file is backed up.\n") +
      `\nIt's in the private backup repository. HOW-TO-RESTORE.txt there says how to put it back.\n`);
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
