// Bundle the app (and the design lab's block runtime, imported straight from ../design-lab/src) into dist/.
import { build } from "esbuild";
import { cpSync, mkdirSync, readdirSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const LAB = "../design-lab";
mkdirSync("dist/fonts", { recursive: true });

await build({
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
if (existsSync("node_modules/coi-serviceworker/coi-serviceworker.min.js")) {
  copyFileSync("node_modules/coi-serviceworker/coi-serviceworker.min.js", "dist/coi-serviceworker.min.js");
}
// The studio (…/studio/): the same page one folder down, where videos are made. Not linked from the main site, and
// search engines are asked not to list it. Its files are the site root's, so relative paths get "../" (the app itself
// loads everything relative to app.js: src/paths.js).
mkdirSync("dist/studio", { recursive: true });
const page = readFileSync("dist/index.html", "utf8")
  .replace(/(src|href)="(?!https?:|#|\/|data:|\.\.?\/)([^"]+)"/g, '$1="../$2"')
  .replace("<head>", '<head>\n<meta name="robots" content="noindex, nofollow">')
  .replace("<title>Liberty Shorts</title>", "<title>Studio · Liberty Shorts</title>");
writeFileSync("dist/studio/index.html", page);
console.log("built dist/ (and dist/studio/)");
