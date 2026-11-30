// Where the site's files are, and which page this is. The studio page (…/studio/) loads the same app.js as the
// main page, so every file is found relative to app.js, not to the page's address.

/** A file next to app.js (the site root), whichever page loaded it. */
export const asset = (path) => new URL(path, import.meta.url).href;

/** True on the studio page (…/studio or …/studio/): the only page that makes videos. */
export const STUDIO = /\/studio\/?(index\.html)?$/.test(location.pathname);
