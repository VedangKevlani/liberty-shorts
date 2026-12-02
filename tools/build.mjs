// Bundle the app (and the design lab's block runtime, imported straight from ../design-lab/src) into dist/.
import { build } from "esbuild";
import { cpSync, mkdirSync, readdirSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildPictures } from "./pics.mjs";

const LAB = "../design-lab";
mkdirSync("dist/fonts", { recursive: true });

// One stamp per build, added to every file the pages load (?v=...). GitHub Pages lets browsers keep files for up to 10
// minutes; without the stamp a browser could mix an old app.js with a new page right after a publish.
const STAMP = Date.now().toString(36);

// Topic pictures: every import of the lab's objects.js or kits.js (from the lab's blocks, or the app) goes to the
// app's wrappers in src/, which add the pictures and pass everything else through. The wrappers themselves import
// the real files. The lab's own code is unchanged.
const SWAP = { "objects.js": resolve("src/art-objects.js"), "kits.js": resolve("src/art-kits.js") };
const topicPictures = {
  name: "topic-pictures",
  setup(b) {
    b.onResolve({ filter: /art\/(objects|kits)\.js$/ }, (args) => {
      const target = SWAP[args.path.split("/").pop()];
      if (!target || resolve(args.importer) === target) return undefined;   // the wrapper's own import: the real file
      return { path: target };
    });
  },
};

await build({
  plugins: [topicPictures],
  define: { __BUILD__: JSON.stringify(STAMP) },
  entryPoints: { app: "src/main.js", "voice.worker": "src/voice.worker.js", "llm.worker": "src/llm.worker.js" },
  bundle: true, format: "esm", outdir: "dist", target: "chrome120", splitting: false,
  minify: process.argv.includes("--min"), sourcemap: !process.argv.includes("--min"), logLevel: "warning",
  loader: { ".json": "json" },
  // the design lab imports "animejs" from its own node_modules; resolve every copy to one
  alias: { animejs: `${LAB}/node_modules/animejs` },
});

// static files: page, styles, the design lab's tokens/lab CSS and fonts, word list, service worker
cpSync("public", "dist", { recursive: true });
copyFileSync(`${LAB}/dist/tokens.css`, "dist/tokens.css");
copyFileSync(`${LAB}/src/hf/lab.css`, "dist/lab.css");
for (const f of readdirSync(`${LAB}/dist/fonts`)) copyFileSync(`${LAB}/dist/fonts/${f}`, `dist/fonts/${f}`);
// The cross-origin-isolation service worker. Its "credentialless" setting arrives by message from each page, but it
// is lost whenever the browser stops an idle worker (after ~30 s). The next page load was then served with the strict
// policy (require-corp), which blocks the shelf's pictures and videos from Supabase until a quick refresh happened to
// find the worker awake. This site always wants credentialless, so it is the default.
if (existsSync("node_modules/coi-serviceworker/coi-serviceworker.js")) {
  const sw = readFileSync("node_modules/coi-serviceworker/coi-serviceworker.js", "utf8");
  // Two more fixes, below:
  // - Requests to other sites (the shelf's Supabase database and storage, the model downloads) are left to the
  //   browser. Under COEP credentialless the browser handles them itself; the worker re-wrapping them only broke
  //   things: a "204 No Content" answer (any database call that returns nothing) threw inside the worker, and the
  //   page saw "Failed to fetch".
  // - Answers that can't have a body (101, 204, 205, 304) are re-wrapped without one.
  const FETCH = 'self.addEventListener("fetch", function (event) {\n        const r = event.request;';
  const BODY = "return new Response(response.body, {";
  for (const s of ["let coepCredentialless = false;", FETCH, BODY]) if (!sw.includes(s)) throw new Error(`coi-serviceworker changed: "${s.slice(0, 40)}…" not found`);
  // It lives in dist/studio/, so it only ever controls the studio (a service worker's reach is its own folder). The
  // shelves never pass through it. Browsers that registered the old site-wide copy (dist/coi-serviceworker.min.js)
  // get a stand-in there that removes itself; every page also lets such a registration go (public/index.html).
  writeFileSync("dist/coi-serviceworker.min.js", `// Retired: the service worker now lives in studio/ only. This copy removes itself.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.registration.unregister()));
`);
  mkdirSync("dist/studio", { recursive: true });
  writeFileSync("dist/studio/coi-serviceworker.min.js", sw
    .replace("let coepCredentialless = false;", "let coepCredentialless = true;   // Liberty Shorts: always (see tools/build.mjs)")
    .replace(FETCH, `${FETCH}\n        if (new URL(r.url).origin !== self.location.origin) return;   // Liberty Shorts: other sites go straight to the browser`)
    .replace(BODY, "return new Response([101, 204, 205, 304].includes(response.status) ? null : response.body, {"));
}
const pics = buildPictures("dist/pics");
console.log(`topic pictures: ${pics.count} (${pics.kb} KB)`);
// stamp the page's own code and style links
writeFileSync("dist/index.html", readFileSync("dist/index.html", "utf8")
  .replace(/(src|href)="((?:app\.js)|(?:[a-z]+\.css))"/g, `$1="$2?v=${STAMP}"`));

// The studio (…/studio/): the same page one folder down, where videos are made. Not linked from the main site, and
// search engines are asked not to list it. Its files are the site root's, so relative paths get "../" (the app itself
// loads everything relative to app.js: src/paths.js).
mkdirSync("dist/studio", { recursive: true });
const page = readFileSync("dist/index.html", "utf8")
  .replace(/(src|href)="(?!https?:|#|\/|data:|\.\.?\/)([^"]+)"/g, '$1="../$2"')
  .replace("<head>", '<head>\n<meta name="robots" content="noindex, nofollow">')
  .replace("<title>Liberty Shorts</title>", "<title>Studio · Liberty Shorts</title>")
  .replace("<!--COI-->", '<script src="coi-serviceworker.min.js"></script>');   // studio/'s own copy (no stamp: a new address would re-register it every build)
writeFileSync("dist/studio/index.html", page);
// the studio's workers: copies inside studio/, so its service worker serves them (src/paths.js, workerUrl)
for (const f of ["voice.worker.js", "llm.worker.js"]) copyFileSync(`dist/${f}`, `dist/studio/${f}`);
// the shelves page loads no service worker at all
writeFileSync("dist/index.html", readFileSync("dist/index.html", "utf8").replace("<!--COI-->", ""));
console.log(`built dist/ (and dist/studio/), version ${STAMP}`);
