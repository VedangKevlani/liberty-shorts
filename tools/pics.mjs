// Topic pictures for lessons: Microsoft Fluent Emoji, flat style (MIT, via @iconify-json/fluent-emoji-flat), with
// search words from emojibase-data (MIT). Writes dist/pics/index.json ([name, "search words"] per picture) and one
// small SVG per picture (dist/pics/<name>.svg, ~3 KB), fetched only when a lesson uses it.
//
// Kept: animals and nature, food, places and travel, activities, objects, and a few symbols. Left out: faces and
// people (skin tones, gestures), flags, and anything not right for children aged 8 to 12.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const GROUPS = new Set([3, 4, 5, 6, 7, 8]);   // emojibase: animals & nature, food, travel, activities, objects, symbols
// pictures never used, whatever the topic (alcohol, tobacco, weapons, drugs, gambling, frightening or rude)
const NEVER = /beer|wine|cocktail|tumbler|champagne|sake|tropical-drink|bottle-with-popping|clinking|cigarette|smoking|pistol|gun|bomb|dagger|knife|sword|crossed-swords|axe|bow-and-arrow|shield|syringe|pill|drop-of-blood|skull|coffin|funeral|headstone|ghost|zombie|vampire|ogre|goblin|devil|imp|pile-of-poo|middle-finger|eggplant|peach|slot-machine|game-die|joker|flower-playing|mahjong|money-with-wings|church|mosque|synagogue|hindu|shinto|kaaba|place-of-worship|om\b|star-of-david|wheel-of-dharma|yin-yang|latin-cross|orthodox|star-and-crescent|peace-symbol|menorah|khanda|atom-symbol-x|radioactive|biohazard|no-|prohibited|underage|lipstick|kiss|love-letter|bikini|thong|briefs|condom|police-car-light|oil-drum|chains|probing-cane|fire-extinguisher-x/;
// symbols worth keeping (the rest of the symbols group is mostly signs and buttons)
const SYMBOLS = /plus|minus|multiply|divide|heavy-equals|infinity|recycling|check-mark|question-mark|exclamation|keycap|sparkle|high-voltage|red-heart|light-bulb|hundred-points|musical-note|musical-notes|warning|left-right|up-down|clockwise|counterclockwise|repeat|currency|heavy-dollar/;

// kept from the other groups by name: body parts for science, and the number / letter / symbol tiles for maths and language
const EXTRA = new Set(["anatomical-heart", "lungs", "brain", "tooth", "bone", "eye", "ear", "nose", "foot", "leg", "flexed-biceps",
  "input-numbers", "input-latin-letters", "input-latin-lowercase", "input-symbols", "red-heart", "footprints", "speaking-head"]);
const slug = (s) => String(s).toLowerCase().replace(/[’'.:,!()“”]/g, "").replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function buildPictures(out = "dist/pics") {
  const set = require("@iconify-json/fluent-emoji-flat/icons.json");
  const data = require("emojibase-data/en/data.json");
  mkdirSync(out, { recursive: true });
  const index = [];
  let bytes = 0;
  for (const e of data) {
    const name = slug(e.label);
    if (!GROUPS.has(e.group) && !EXTRA.has(name)) continue;
    const icon = set.icons[name];
    if (!icon || NEVER.test(name)) continue;
    if (e.group === 8 && !SYMBOLS.test(name) && !EXTRA.has(name)) continue;
    const words = [...new Set([...e.label.toLowerCase().split(/[^a-z0-9]+/), ...(e.tags || []).flatMap((t) => t.toLowerCase().split(/[^a-z0-9]+/))])]
      .filter((w) => w.length > 1);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${icon.width || set.width || 32} ${icon.height || set.height || 32}">${icon.body}</svg>`;
    writeFileSync(`${out}/${name}.svg`, svg);
    bytes += svg.length;
    index.push([name, words.join(" ")]);
  }
  writeFileSync(`${out}/index.json`, JSON.stringify(index));
  writeFileSync(`${out}/LICENSE.txt`, `Pictures: Fluent Emoji (flat), https://github.com/microsoft/fluentui-emoji
Search words: emojibase-data, https://github.com/milesj/emojibase

MIT License

Copyright (c) Microsoft Corporation.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
`);
  return { count: index.length, kb: Math.round(bytes / 1024) };
}
