# Liberty Shorts

One-minute narrated, animated video lessons for students aged 8 to 12, on shelves anyone can watch.

**Use it:** https://vedangkevlani.github.io/liberty-shorts/

Made by Vedang Kevlani, Computer Studies Teacher.

## How it works

Videos are made in the browser of the person making them. There is no server of our own and no account. Only videos added
to a shelf, and video requests, are stored online (in Supabase), with no personal information.

- **Lesson writer:** Qwen3 through [WebLLM](https://github.com/mlc-ai/web-llm) on WebGPU. Computers with built-in
  graphics use Qwen3-1.7B; computers with a separate graphics card or an Apple chip use Qwen3-4B.
- **Checks:** for fraction topics, the app works out the worked example, the common mistake and the closing question
  itself with exact arithmetic. Every calculation in a lesson is recomputed, the lesson is fact-checked, and if
  anything can't be confirmed, no video is made.
- **Voice:** Kokoro-82M through kokoro-js.
- **Video:** the animated scenes are drawn to a canvas and encoded to MP4 with WebCodecs and mp4-muxer.

The first visit downloads the models (about 1–2.4 GB). After that they stay in the browser. Installing the app from
the browser's address bar keeps them stored permanently.

**Needs:** a recent Chrome or Edge on a computer with WebGPU.

## Two pages

- **The shelves** (the main address): for everyone, on any device. Watch videos, ask for ones that aren't there
  yet, and press "Me too" on other people's requests. Nothing heavy runs here.
- **The studio** (a separate address, shared with teachers): where videos are made, on a laptop or desktop computer. It also
  has the teacher tools on the shelves: "Make it" for a request, add a subject, make a new shelf. It isn't linked
  from the main page, asks search engines not to list it, and needs a teacher sign-in. On a phone or tablet the
  studio shows the shelves only, because making a video crashes their browsers.

In the studio, a lesson can be written three ways: the app writes it (slowest), from your notes, or "I'll write
it" (a short form; no AI at all, about a minute from button to MP4).

## Shelves

Each subject on a shelf is a heading. Each subject shows 3 videos,
then 3 more each time someone presses "Load more".

**Safety.** Every topic, request, title, subject and shelf name goes through fixed safety rules (`src/safety.js`), and
requests may not contain names, phone numbers, emails, addresses or links. Before writing a lesson, the lesson writer
also checks that the topic suits a school lesson for ages 8 to 12. The fact-check reviews the finished lesson for
anything unsuitable, and then every word of it goes through the rules again. No accounts and no personal information
are stored.

**Switching on the shared shelf (once, free).** Until you do this, shelves are saved only in each browser.
1. Create a free project at supabase.com.
2. Open SQL Editor, paste `supabase/setup.sql`, and run it. This makes the tables, the security rules, the file
   storage, and the PEP shelf with its subjects.
3. Under Project Settings > API, copy the Project URL and the `anon` `public` key into `public/shelf-config.json`.
   The anon key is safe to publish: the security rules only let it read and add, never change or delete.
4. Rebuild and republish.

**Keeping it awake.** Supabase pauses free projects after 7 days without activity.
`.github/workflows/keepalive.yml` reads the shelf every 3 days. If a run fails, GitHub emails you; restore the
project from the Supabase dashboard.

**The teacher lock (once).** After `setup.sql`, run `supabase/lock.sql` the same way. From then on, only signed-in
teachers on the teachers list can add shelves, subjects and videos or upload files. Students can still watch, ask
for videos and vote. To add a teacher: in Authentication > Users, add a user with their email and a password and
tick "Auto Confirm User"; then in the SQL Editor run `insert into teachers (email) values ('their email, in lower
case');`. Also turn off "Allow new users to sign up" under Authentication > Sign In / Providers.
Give the teacher their starting password privately; they can change it in the studio (Change password, next to
Sign out). If one is forgotten, delete the user and add it again with a new password (the teachers list entry stays).
(Once `accounts.sql` is run, the steps below replace this.)

**Accounts, private requests and alerts (once, after lock.sql).** Run `supabase/accounts.sql` the same way. Then:

1. *Make your own account first*, before sign-ups are switched on: Authentication > Users > Add user, with your
   email, a password, and "Auto Confirm User" ticked.
2. Make it the site owner, in the SQL Editor: `update profiles set role = 'super', approved_at = now() where email = 'your email';`
3. Authentication > Sign In / Providers: turn **on** "Allow new users to sign up" and turn **off** "Confirm email".
   (Supabase's built-in mailer only sends to your own team, so a teacher would never get a confirmation email.
   Approval on the admin page is the check instead: confirm with the teacher that the email is theirs.)
4. Email alerts: make a free account at resend.com with your email, create an API key, then in the SQL Editor:
   `select vault.create_secret('re_your_key', 'resend_api_key');` and
   `update alert_settings set send_to = 'your email';`
   (Resend's free sender, onboarding@resend.dev, can only send to the address the Resend account is under.)

Then: teachers press "Teachers: sign in" (bottom of the page) > "Ask for a teacher account". You get an email, and
the request is on the admin page (`#/admin`, the Admin tab) to Approve or Decline. "Trouble signing in?" also emails
you; on the admin page you can give that teacher a temporary password, which they change on their Profile page.
You're also emailed when a teacher makes a shelf or marks a request made / declined / reopened (not for your own
changes). At most 20 emails an hour; everything is listed on the admin page anyway.

Students never have accounts and are never asked for their name. A request carries only the topic and the class
teacher they pick; views and downloads are counted per video and per class teacher. Requests are visible only to
signed-in teachers (the Requests tab). Teachers' display names are public in the class-teacher list; their emails
and classes are not.

If the site address changes (for example a renamed repository), update the link in alert emails:
`update alert_settings set site = 'https://…/';`

**Smaller videos (once, after update-4.sql).** Shelf videos are re-encoded with x264 by a GitHub job
(`.github/workflows/shrink.yml`, every 30 minutes): about 60% smaller, same look, plays everywhere. Teachers publish as
before; within half an hour the shelf switches to the smaller file, and the old copy is deleted only after the new one
is uploaded, checked (same length, picture and sound) and in use. The job signs in as a "robot" account that can only
do this. To switch it on:

1. Run `supabase/update-5.sql`, then `supabase/update-6.sql`, in the SQL Editor (update 5 also lets teachers rename
   their shelves and subjects; update 6 lets files be deleted, which Storage only allows for files the account can see).
2. Authentication > Users > Add user > Create new user: an email that isn't anyone's (for example
   `shelf-robot@example.com`), a long random password, "Auto Confirm User" ticked. Then in the SQL Editor:
   `update profiles set role = 'robot', approved_at = now() where email = 'shelf-robot@example.com';`
3. On GitHub, in the repository: Settings > Secrets and variables > Actions > New repository secret, twice:
   `SHELF_ROBOT_EMAIL` and `SHELF_ROBOT_PASSWORD`, with that email and password.
4. Actions > Shrink shelf videos > Run workflow. The first run shrinks every video already on the shelf (about a
   minute each); its log lists each file's old and new size. Every run also tidies up: shelf files no video uses
   (originals of shrunk videos, files left by Remove) are deleted once they are over 6 hours old. Tick "Keep the old
   copies" to skip deleting the originals straight away; the tidy-up then removes them after about 6 hours.

**Lesson files and the quick check (once, after update-6.sql).** Run `supabase/update-7.sql` in the SQL Editor. From
then on, each video added to a shelf gets a small lesson file beside it (`lessons/<name>.json`, a few KB): the key
words and meanings, the steps, the closing question and answer, every sentence with its time in the video, and the
form it was made from. It holds only the lesson's own words, never anything about students. With it:

- **Quick check.** When a shelf video ends (or on its "Quick check" button), up to three questions take the video's
  place: match the key words to their meanings; for fraction and place value topics a fresh sum worked out exactly by
  the app (with the worked steps if the answer isn't right), otherwise put the lesson's steps in order; and the
  lesson's own closing question. No AI runs, so it works on phones. The score is kept only in that browser, as a
  "★ 2/3" badge on the video's card; nothing is sent anywhere.
- **Read along.** The shelf player shows captions, and beside the video (under it on phones) the whole transcript by
  chapter, with the sentence being spoken lit up. Tapping a sentence plays from there. "Captions" and "Read along"
  buttons switch each off or on, remembered in that browser. Captions start on; the transcript starts on except on
  phones.
- **Edit.** In the studio, the teacher who made a video sees "Edit" under it. It puts the lesson back in the form to
  fix and make again; when the new video is added to the shelf, the old one is taken off (unless unticked).

Videos added before update 7 got their lesson files afterwards (rebuilt from the lesson kits, with every sentence timed
from the video's own audio), so every video has the same quick check, read-along and Edit. Until update 7
is run, videos are still added to shelves, just without the file.

**Staying free (once, after update-7.sql).** Run `supabase/update-8.sql`. Everything here runs on free plans, and
this keeps it that way:

| Service | Free limit | What keeps it inside |
|---|---|---|
| Supabase storage | 1 GB | Uploads stop 60 MB short of it; the studio says so before uploading. Email at 80%. The shrink job makes each video ~60% smaller. |
| Supabase downloads | 5 GB a month (plus 5 GB from its cache) | Each view is counted, so the month's traffic is estimated (generously). Email at 60% and 85%. Files are cached by browsers for a year. On the free plan nothing is ever charged; at the limit Supabase may slow or pause the shelf until the next month. |
| Supabase database | 500 MB | Email at 80% (view counts are most of it; the email says how to trim them). |
| Supabase pausing | after 7 days unused | `keepalive.yml` reads the shelf every 3 days. |
| Resend email | 100 a day, 3,000 a month | At most 20 alerts an hour and 90 a day. |
| GitHub Actions | free for public repositories | Keep this repository **public**: the shrink job runs every 30 minutes, which would use up a private repository's free minutes. |
| GitHub Pages | 1 GB site, 100 GB a month | The site is a few MB; videos come from Supabase. |
| Backup repository | GitHub asks for under ~1 GB | Only new files are added; past 1.2 GB its history is cleared, keeping the current backup. |

The admin page's "Free limits" bars show storage, this month's downloads and the database. The checks run every 30
minutes (from the shrink job) and whenever the admin page opens; each warning is emailed once a month.

**Weekly backup (once).** `.github/workflows/backup.yml` backs the shelf up every Sunday into a private GitHub
repository: every shelf, subject and video, with the video files, thumbnails and lesson files, plus `restore.sql` and
`HOW-TO-RESTORE.txt` (how to put it all back, into the same Supabase project or a new one). Only the week's new files
are downloaded and committed, so the backup grows by the new videos only, and Supabase's monthly download allowance
isn't spent copying the same files again. Earlier weeks stay in the repository's history. It copies only what visitors
can already see: no accounts, emails, requests, view counts or hidden videos. To switch it on:

1. A **private** repository with a README, for example `liberty-shorts-backup` (already made:
   VedangKevlani/liberty-shorts-backup).
2. A deploy key, which lets the job write to that repository and nothing else, and never expires. In a terminal
   (Git Bash), with the GitHub CLI signed in:
   ```
   ssh-keygen -t ed25519 -N "" -C "liberty-shorts backup job" -f backup_key
   gh repo deploy-key add backup_key.pub -R VedangKevlani/liberty-shorts-backup --allow-write -t "Backup job"
   gh secret set BACKUP_KEY -R VedangKevlani/liberty-shorts < backup_key
   gh secret set BACKUP_REPO -R VedangKevlani/liberty-shorts -b "VedangKevlani/liberty-shorts-backup"
   rm backup_key backup_key.pub
   ```
   (Or by hand: the backup repository's Settings > Deploy keys > Add, with "Allow write access" ticked, pasting
   `backup_key.pub`; then this repository's Settings > Secrets and variables > Actions: `BACKUP_KEY` = the contents of
   `backup_key`, `BACKUP_REPO` = `VedangKevlani/liberty-shorts-backup`.)
3. Actions > Back up the shelf > Run workflow. The first run copies everything; later runs only what's new.

Until the secrets are added, the job skips quietly. If a file can't be copied, the rest is still saved, and the run
fails so GitHub emails you.

**Renaming.** "Edit shelf" (on a shelf's page) and "Rename" (beside a subject) appear for the site owner, and for the
teacher who made that shelf or subject.

**Removing something unsuitable.** In Supabase, open Table Editor, find the row (videos, requests, subjects or
shelves), and tick `hidden`. It disappears from the site at once.

## Building

The animation blocks come from the `design-lab` project, which is expected next to this folder.

```
npm install
npm run build      # or: node tools/build.mjs --min
npm run serve      # http://localhost:5173
```

## Credits

Qwen3 and WebLLM (Apache-2.0) · Kokoro-82M and kokoro-js (Apache-2.0) · Anime.js (MIT) · mp4-muxer (MIT) ·
coi-serviceworker (MIT) · Bricolage Grotesque and Atkinson Hyperlegible (SIL Open Font License 1.1).
