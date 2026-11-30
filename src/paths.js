// Where the site's files are, and which page this is. The studio page (…/studio/) loads the same app.js as the
// main page, so every file is found relative to app.js, not to the page's address.

/** This build's version stamp (set by tools/build.mjs), so a browser never mixes files from two builds. */
// eslint-disable-next-line no-undef
export const BUILD = typeof __BUILD__ === "string" ? __BUILD__ : "dev";

/** A file next to app.js (the site root), whichever page loaded it, with the build's stamp. */
export const asset = (path) => { const u = new URL(path, import.meta.url); u.searchParams.set("v", BUILD); return u.href; };

/** True on the studio page (…/studio or …/studio/): the only page that makes videos. */
export const STUDIO = /\/studio\/?(index\.html)?$/.test(location.pathname);
