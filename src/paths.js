// Where the site's files are, and which page this is. The studio page (…/studio/) loads the same app.js as the
// main page, so every file is found relative to app.js, not to the page's address.

/** This build's version stamp (set by tools/build.mjs), so a browser never mixes files from two builds. */
// eslint-disable-next-line no-undef
export const BUILD = typeof __BUILD__ === "string" ? __BUILD__ : "dev";

/** A file next to app.js (the site root), whichever page loaded it, with the build's stamp. */
export const asset = (path) => { const u = new URL(path, import.meta.url); u.searchParams.set("v", BUILD); return u.href; };

/** True on the studio page (…/studio or …/studio/): the only page that makes videos. */
export const STUDIO = /\/studio\/?(index\.html)?$/.test(location.pathname);

/** A worker script (voice, lesson writer). On the studio page, its copy in studio/ (tools/build.mjs): the studio is
 *  cross-origin isolated by a service worker that covers only the studio folder, and Chrome won't start a worker from
 *  an isolated page unless the worker's own file is served through it too. */
export const workerUrl = (name) => asset(STUDIO ? `studio/${name}` : name);
