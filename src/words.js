// Run-together word check (round 2, milestone 1, ported to the browser). With a word cap, the 1.7B model sometimes
// merges words ("absorbslight", "bychlorophyll"). A token is flagged when it is not a known word AND it splits cleanly
// into known words. Rare real terms (thylakoid, stomata) are not in the list but don't split, so they pass.
let WORDS = null;
const SHORT_OK = new Set(["a", "i", "by", "to", "of", "in", "on", "is", "it", "at", "as", "an", "be", "or", "so", "up", "we", "us", "go", "do", "if", "no", "my"]);

export async function loadWords(url = "words.txt") {
  if (WORDS) return;
  const text = await (await fetch(url)).text();
  WORDS = new Set(text.split("\n"));
}

const known = (w) => WORDS.has(w);
const partOk = (w) => (w.length >= 3 && known(w)) || SHORT_OK.has(w);

function splits(w) {
  for (let i = 1; i < w.length; i++) {
    const a = w.slice(0, i), b = w.slice(i);
    if (partOk(a) && (partOk(b) || (b.length >= 6 && splits(b)))) return true;
  }
  return false;
}

/** Tokens of `text` that look like words run together. `allowed` = extra words (from the topic). */
export function mergedTokens(text, allowed = new Set()) {
  if (!WORDS) return [];
  const bad = [];
  for (const raw of String(text).split(/\s+/)) {
    const core = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "").replace(/['’]s$/i, "");
    if (!core || /\d/.test(core)) continue;
    for (const part of core.split(/[-/–—]/)) {
      if (!part) continue;
      // camelCase inside a word ("theWebserver") is always a merge
      if (/^[a-z]+[A-Z]/.test(part)) { bad.push(raw); break; }
      const w = part.toLowerCase();
      if (w.length < 7 || known(w) || allowed.has(w)) continue;
      if (splits(w)) { bad.push(raw); break; }
    }
  }
  return bad;
}
