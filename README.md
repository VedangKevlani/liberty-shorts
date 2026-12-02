# Liberty Shorts

One-minute narrated, animated video lessons for students aged 8 to 12, on shelves anyone can watch.

**Use it:** https://vedangkevlani.github.io/liberty-shorts/

Made by Vedang Kevlani, Computer Studies Teacher.

## How it works

Videos are made in the browser of the teacher making them. There is no server of our own. The shelves (videos, their
thumbnails and lesson files), students' video requests, teacher accounts and view counts are stored in a free Supabase
project. Students never have accounts, and nothing that identifies a student is stored.

- **Lesson writer:** Qwen3 through [WebLLM](https://github.com/mlc-ai/web-llm) on WebGPU. Computers with built-in
  graphics use Qwen3-1.7B; computers with a separate graphics card or an Apple chip use Qwen3-4B.
- **Checks:** for fraction and place value topics, the app works out the worked example, the common mistake and the
  closing question itself with exact arithmetic. Every calculation in a lesson is recomputed, the lesson is
  fact-checked, and if anything can't be confirmed, no video is made.
- **Voice:** Kokoro-82M through kokoro-js.
- **Video:** the animated scenes are drawn to a canvas and encoded to MP4 with WebCodecs and mp4-muxer.

The first visit to the studio downloads the models (about 1–2.4 GB). After that they stay in the browser. Installing
the app from the browser's address bar keeps them stored permanently.

**Needs (to make videos):** a recent Chrome or Edge on a laptop or desktop computer with WebGPU. Watching works on any
device.

## Two pages

- **The shelves** (the main address): for everyone, on any device. Watch videos and ask for ones that aren't there
  yet. Nothing heavy runs here.
- **The studio** (`…/studio/`, shared with teachers): where videos are made, on a laptop or desktop computer. It isn't
  linked from the main page, asks search engines not to list it, and needs a teacher sign-in. On a phone or tablet
  the studio shows the shelves only, because making a video crashes their browsers.

In the studio, a lesson can be written three ways: the app writes it (slowest), from your notes, or "I'll write
it" (a short form; no AI at all, about a minute from button to MP4).

The studio needs cross-origin isolation for the fast voice, which GitHub Pages can't switch on, so a small service
worker (coi-serviceworker) does it. It lives in the studio's folder and only ever runs there; the shelves never pass
through it. (Older builds put it at the site root, where it ran on every page for anyone who had opened the studio;
each page now removes that old copy.)

## Shelves

Each subject on a shelf is a heading. Each subject shows 3 videos, then 3 more each time someone presses "Load more".
Above them: search, sort, a chip per subject, and a chip per grade (shown once any video on the shelf has a grade).

**Watching a video.** Each video added to a shelf gets a small lesson file beside it (`lessons/<name>.json`, a few
KB): the key words and meanings, the steps, the closing question and answer, and every sentence with its time in the
video. It holds only the lesson's own words, never anything about students. From it, with no AI, on any device:

- **Read along.** Captions, and beside the video (under it on phones) the whole transcript by chapter, with the
  sentence being spoken lit up. Tapping a sentence plays from there.
- **Quick check.** When the video ends (or on "Quick check"), up to three questions take its place: match the key
  words; for fraction and place value topics a fresh sum worked out exactly (with the steps if the answer isn't
  right), otherwise put the steps in order; and the lesson's closing question. The score stays in that browser, as a
  "★ 2/3" badge on the video's card.
- **Did this help?** The quick check's last screen asks "Did this video help you?" (Yes / Not really), once per video
  on each device. Only the video and the yes or no are stored: nothing about who answered. The admin page shows the
  counts per video.
- **Worksheet.** A printable sheet for the video, made in the browser: match the key words, four fresh sums (maths
  topics) or number the steps, fill the gap in the big idea, the closing question, and "one thing you learned". The
  second page is the answers, for the teacher. Teachers can also print it from the PEP topics page.

**A link to one video.** "Copy link" in the player ("Share link" on phones) gives an address (`…/#/watch/<id>`)
that opens the video's shelf with the video playing, to post to a class chat or Google Classroom. Links from the
studio point to the main site, so anyone can open them. A removed video's link opens the PEP shelf with a note.

**Grades.** When a teacher adds a video to a shelf, they can give it a grade (a PEP topic's own grade is picked for
them). The teacher who added a video, or the site owner, can change it with the "Grade…" picker under the video.

**Counting views.** A view is counted when a video is opened, once per device every 6 hours: opening it again after a
refresh, or to rewatch the end, isn't a new view (the browser still has the file, so it isn't downloaded again
either). This keeps the admin numbers honest and the free-limit estimate of downloads from crying wolf.

**Safety.** Every topic, request, title, subject and shelf name goes through fixed safety rules (`src/safety.js`), and
requests may not contain names, phone numbers, emails, addresses or links. Before writing a lesson, the lesson writer
also checks that the topic suits a school lesson for ages 8 to 12. The fact-check reviews the finished lesson for
anything unsuitable, and then every word of it goes through the rules again.

## Teachers

Teachers press "Teachers: sign in" (bottom of the page) > "Ask for a teacher account". The site owner is emailed and
approves or declines it on the admin page. Approved teachers get:

- **Requests:** videos students have asked for, each with the class teacher the student picked. "Make it" opens the
  studio with the topic filled in; adding the video to the shelf marks the request made.
- **PEP topics:** every topic in `public/pep.json` (about 70), by subject and grade, each marked "On the shelf",
  "Asked for" (students have requested it) or "To make", with a progress bar per subject. Topics on the shelf have a
  Worksheet button. "Make it" opens the studio
  with the topic and subject filled in (and fulfils the students' request, if there is one). A video counts for a topic
  when its topic or title shares most of its words with the PEP topic, in the same subject.
- **How their videos are doing:** under each of their own videos on the shelf (every video, for the site owner),
  a line only they see: its views, and how many students said it helped or not at the end of the quick check.
- **Upload a video:** "Upload a video instead" in the studio puts an MP4 you already have (up to 50 MB and 10
  minutes) on a shelf, with a title, subject and grade. It goes through the same checks as a made video (free storage,
  the shrink job, Remove, the backup), and fulfils the request or PEP topic you had open. The teacher ticks a box to
  confirm it suits ages 8 to 12 and may be shared, since only its title and topic go through the safety rules. It has
  no lesson file, so no quick check, read-along, worksheet or Edit.
- **Edit:** in the studio, the teacher who made a video sees "Edit" under it. It puts the lesson back in the form to
  fix and make again; when the new video is added, the old one is taken off (unless unticked).
- **Renaming:** "Edit shelf" (on a shelf's page) and "Rename" (beside a subject), for the site owner and the teacher
  who made that shelf or subject.

**Removing something unsuitable.** In Supabase, open Table Editor, find the row (videos, requests, subjects or
shelves), and tick `hidden`. It disappears from the site at once.

## Setting up the database

All of it is in one file, `supabase/setup.sql`. Open the Supabase SQL Editor > New query, paste the whole file, and
Run. It is safe to run again: it only adds what's missing and brings the rules and functions up to date, and never
deletes anything on the shelves. **Whenever `setup.sql` changes (a new version of the site needs it), run it again.**
If the site ever says "The database needs an update", that's the fix.

In a new project, after the first run:

1. Under Project Settings > API, copy the Project URL and the `anon` `public` key into `public/shelf-config.json`
   (the anon key is safe to publish: the rules only let it read the shelves and add requests and counts). Rebuild and
   republish. Until this file is filled in, shelves are saved only in each browser.
2. *Make your own account first*, before sign-ups are switched on: Authentication > Users > Add user, with your
   email, a password, and "Auto Confirm User" ticked.
3. Make it the site owner, in the SQL Editor: `update profiles set role = 'super', approved_at = now() where email = 'your email';`
4. Authentication > Sign In / Providers: turn **on** "Allow new users to sign up" and turn **off** "Confirm email".
   (Supabase's built-in mailer only sends to your own team, so a teacher would never get a confirmation email.
   Approval on the admin page is the check instead: confirm with the teacher that the email is theirs.)
5. Email alerts: make a free account at resend.com with your email, create an API key, then in the SQL Editor:
   `select vault.create_secret('re_your_key', 'resend_api_key');` and
   `update alert_settings set send_to = 'your email';`
   (Resend's free sender, onboarding@resend.dev, can only send to the address the Resend account is under.)

You're emailed when a teacher asks for an account, reports a sign-in problem ("Trouble signing in?", where you can
give them a temporary password on the admin page), makes a shelf, or marks a request made / declined / reopened (not
for your own changes). At most 20 emails an hour and 90 a day; everything is listed on the admin page anyway.

If the site address changes (for example a renamed repository), update the link in alert emails:
`update alert_settings set site = 'https://…/';`

**Keeping it awake.** Supabase pauses free projects after 7 days without activity. `.github/workflows/keepalive.yml`
reads the shelf every 3 days. If a run fails, GitHub emails you; restore the project from the Supabase dashboard.

## Smaller videos

Shelf videos are re-encoded with x264 by a GitHub job (`.github/workflows/shrink.yml`, every 30 minutes): about 60%
smaller, same look, plays everywhere. Teachers publish as before; within half an hour the shelf switches to the smaller
file, and the old copy is deleted only after the new one is uploaded, checked (same length, picture and sound) and in
use. The job signs in as a "robot" account that can only do this. To switch it on (once):

1. Authentication > Users > Add user > Create new user: an email that isn't anyone's (for example
   `shelf-robot@example.com`), a long random password, "Auto Confirm User" ticked. Then in the SQL Editor:
   `update profiles set role = 'robot', approved_at = now() where email = 'shelf-robot@example.com';`
2. On GitHub, in the repository: Settings > Secrets and variables > Actions > New repository secret, twice:
   `SHELF_ROBOT_EMAIL` and `SHELF_ROBOT_PASSWORD`, with that email and password.
3. Actions > Shrink shelf videos > Run workflow. The first run shrinks every video already on the shelf (about a
   minute each); its log lists each file's old and new size. Every run also tidies up: shelf files no video uses
   (originals of shrunk videos, files left by Remove) are deleted once they are over 6 hours old. Tick "Keep the old
   copies" to skip deleting the originals straight away; the tidy-up then removes them after about 6 hours.

## Staying free

Everything here runs on free plans, and `setup.sql` keeps it that way:

| Service | Free limit | What keeps it inside |
|---|---|---|
| Supabase storage | 1 GB | Uploads stop 60 MB short of it; the studio says so before uploading. Email at 80%. The shrink job makes each video ~60% smaller. |
| Supabase downloads | 5 GB a month (plus 5 GB from its cache) | Each view is counted (once per device every 6 hours), so the month's traffic is estimated (generously). Email at 60% and 85%. Files are cached by browsers for a year. On the free plan nothing is ever charged; at the limit Supabase may slow or pause the shelf until the next month. |
| Supabase database | 500 MB | Email at 80% (view counts are most of it; the email says how to trim them). "Did this help?" answers are a few bytes each, at most 300 an hour. |
| Supabase pausing | after 7 days unused | `keepalive.yml` reads the shelf every 3 days. |
| Resend email | 100 a day, 3,000 a month | At most 20 alerts an hour and 90 a day. |
| GitHub Actions | free for public repositories | Keep this repository **public**: the shrink job runs every 30 minutes, which would use up a private repository's free minutes. |
| GitHub Pages | 1 GB site, 100 GB a month | The site is a few MB; videos come from Supabase. |
| Backup repository | GitHub asks for under ~1 GB | Only new files are added; past 1.2 GB its history is cleared, keeping the current backup. |

The admin page's "Free limits" bars show storage, this month's downloads and the database. The checks run every 30
minutes (from the shrink job) and whenever the admin page opens; each warning is emailed once a month. If Supabase's
free limits change: `update usage_limits set storage_bytes = …, egress_bytes = …, db_bytes = …;`

## Weekly backup

`.github/workflows/backup.yml` backs the shelf up every Sunday into a private GitHub repository: every shelf, subject
and video, with the video files, thumbnails and lesson files, plus `restore.sql` and `HOW-TO-RESTORE.txt` (how to put
it all back, into the same Supabase project or a new one). Only the week's new files are downloaded and committed, so
the backup grows by the new videos only, and Supabase's monthly download allowance isn't spent copying the same files
again. Earlier weeks stay in the repository's history. It copies only what visitors can already see: no accounts,
emails, requests, view counts, "Did this help?" answers or hidden videos. To switch it on (once):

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

## Building

The animation blocks come from the `design-lab` project, which is expected next to this folder.

```
npm install
npm run build      # or: node tools/build.mjs --min
npm run serve      # http://localhost:5173
```

## Credits

Qwen3 and WebLLM (Apache-2.0) · Kokoro-82M and kokoro-js (Apache-2.0) · Anime.js (MIT) · mp4-muxer (MIT) ·
coi-serviceworker (MIT) · Fluent Emoji pictures by Microsoft (MIT) · emojibase (MIT) · Bricolage Grotesque and
Atkinson Hyperlegible (SIL Open Font License 1.1).
