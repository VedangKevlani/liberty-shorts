# Liberty Shorts

Type a topic, get a one-minute narrated, animated video lesson, and download it as an MP4. Made for students aged 8 to 12.

**Use it:** https://vedangkevlani.github.io/liberty-shorts/

Made by Vedang Kevlani, Computer Studies Teacher.

## How it works

Everything runs in the student's browser. There is no server, no account, and nothing is uploaded or stored online.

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

## Shelves

Phones and tablets can't make videos (their browsers crash under the models), so they get the **shelves** only:
watch videos, and ask for ones that aren't there yet. Laptops and desktops can also make videos, make requested
videos ("Make it"), put them on a shelf, add subjects (headings) and make new shelves. Each subject shows 3 videos,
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
