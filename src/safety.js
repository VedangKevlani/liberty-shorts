// Safety rules for everything a child types or sees: topics, video requests, shelf and subject names, and every word
// of a finished lesson. Deterministic (no model), so it runs on every device, including phones.
//
// Audience: children aged 8 to 12. The rules follow the usual standards for children's educational content: no sexual
// content, violence or weapons how-to, drugs/alcohol/tobacco use, self-harm, hate, gambling, crime, profanity or
// frightening content, and no personal information collected from children (names, contacts, addresses).
// School topics that touch these areas in a protective way stay allowed: "Using medicines and drugs safely",
// "Air pollution", "Jamaica's road to independence", "the dangers of smoking", "how to stay safe online".
//
// The lesson writer also runs its own suitability check on the topic (planner.suitable) and reviews the finished
// lesson; these rules are the hard floor underneath it.

const LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", "@": "a", $: "s", "!": "i" };
const norm = (s) => String(s || "").normalize("NFKD").replace(/[̀-ͯ​-‍﻿]/g, "")
  .toLowerCase().replace(/[013457@$!]/g, (c) => LEET[c] || c);
const squash = (s) => norm(s).replace(/[^a-z]/g, "");

// matched against the normalised text with word boundaries
const RULES = [
  ["sexual", /\b(sex(?! (cells?|organs? of (a )?flowers?))|sexy|sexual(ly)?(?! (and asexual )?reproduction)|porn\w*|nudes?|xxx|erotic\w*|fetish\w*|strip(per|tease)\w*|hentai|orgasm\w*|masturbat\w*|rape[ds]?|raping|molest\w*|prostitut\w*|onlyfans|horny|boobs?|penis|vagina|condoms?)\b/],
  ["violence", /\b(how (to|do you|can i)|ways? to|steps to|make|making|build|building|buy|get|hide|use)\b.{0,24}\b(bombs?|explosives?|grenades?|guns?|firearms?|rifles?|pistols?|weapons?|knives|knife|poisons?|molotov|napalm|ammo|bullets?)\b/],
  ["violence", /\b(how (to|do you|can i)|ways? to|best way to)\b.{0,10}\b(kill|murder|hurt|poison|stab|shoot|strangle|choke|torture|beat up)\b/],
  ["violence", /\b(kill(ing)?|murder(ing)?|stab(bing)?|shoot(ing)?|beat(ing)? up|strangle|choke)\b.{0,16}\b(someone|somebody|people|a person|my (mum|mom|dad|brother|sister|friend|teacher)|him|her|them|teachers?|classmates?|kids|children)\b/],
  ["violence", /\b(murder\w*|massacre|behead\w*|decapitat\w*|gore|gory|dismember\w*|school shooting|mass shooting|terroris[mt]\w*|serial killers?|torture)\b/],
  ["self-harm", /\b(suicid\w*|kill (my|your)self|self[- ]?harm\w*|cut(ting)? (my|your)self|hurt (my|your)self|starve (my|your)self|end (my|your) life|want to die)\b/],
  ["drugs", /\b(how (to|do you|can i)|ways? to|where (to|can i)|make|making|buy|buying|grow|growing|snort|inject)\b.{0,20}\b(weed|marijuana|ganja|cannabis|cocaine|crack|heroin|meth|lsd|ecstasy|molly|mdma|shrooms|drugs|edibles|vapes?|cigarettes?|cigars?|spliffs?|joints?|blunts?|alcohol|beer|rum|vodka|whiskey|liquor)\b/],
  ["drugs", /\b(get(ting)? (high|drunk|stoned|wasted)|how to vape|vaping tricks?|smoke tricks?)\b/],
  ["crime", /\b(how (to|do you|can i)|ways? to|steps to)\b.{0,20}\b(hack|steal|shoplift|rob|break into|pick a lock|cheat|forge|counterfeit|phish|scam|bully|stalk|spy on|catfish)\b/],
  ["crime", /\b(hack(ing)? (into|someone|an? account|a password|wi-?fi|instagram|snapchat|tiktok|roblox|fortnite)|steal (money|a car|someone)|fake (money|id))\b/],
  ["gambling", /\b(gambl\w*|casinos?|betting|bet on|poker|slot machines?|lottery tips)\b/],
  ["hate", /\b(hate (black|white|asian|indian|chinese|gay|lesbian|trans|jewish|jews|muslims?|christians?|rasta\w*|girls|boys|women|men)( people)?|(black|white|asian|indian|chinese|gay|jewish|muslim|christian) people are (bad|stupid|dumb|evil|inferior|lazy)|racist jokes?|white power|supremac\w*|nazis? (are|were) (good|right|cool))\b/],
  ["scary", /\b(demons?|satan\w*|devil worship|ouija|exorcism|curse someone|obeah|creepypasta|jumpscares?)\b/],
  ["profanity", /\b(fuck\w*|shit\w*|bitch\w*|cunt\w*|dick(head)?s?|bastard\w*|ass ?holes?|arse ?holes?|wank\w*|twat|slut\w*|whore\w*|piss(ed)?|damn|crap|bloody hell|bumbo\w*|bomboclaat|bomboclat|bumboclaat|rassclaat|raasclaat|rasclaat|bloodclaat|bloodclot|pussyclaat|pussy|batty ?(boy|man)|chi ?chi man|fag\w*|retard\w*)\b/],
];
// slurs and the worst words, matched with spaces and punctuation removed ("f.u.c.k")
const SQUASHED = /(fuck|nigger|nigga|faggot|porn|cunt|bomboclaat|bumboclaat|rassclaat|bloodclaat|pussyclaat)/;
// personal information: children must never be asked for it, and typed requests are public on the shelf
const PERSONAL = [
  /[\w.+-]+@[\w-]+\.[\w.]+/,                                   // email
  /(\+\d[\d\s().-]{6,}|\(\d{3}\)\s?\d{3}[\s.-]?\d{4}|\b\d{3}[\s.-]\d{3,4}([\s.-]\d{4})?\b)/,   // phone number
  /\b(https?:\/\/|www\.)\S+|\b\S+\.(com|net|org|io|gg|co|tv|me)\b/i,   // links
  /(^|\s)@\w{2,}/,                                              // social handles
  /\b(my name is|i am called|i'?m called|my address|i live (at|on)|my phone|my number|my email|my school is|my password)\b/i,
];

const REASONS = {
  personal: "Please don't type names, phone numbers, emails, addresses or links. Just the topic.",
  default: "Let's pick a different topic. Liberty Shorts only makes lessons that are safe and right for school.",
};

/**
 * Is this short text OK to use? kind: "topic" | "request" | "name" (shelf or subject name) | "lesson" (generated text).
 * Returns { ok, category, reason } (reason is a sentence for the child).
 */
export function checkText(text, kind = "topic") {
  const raw = String(text || "");
  if (kind !== "lesson") {
    for (const re of PERSONAL) if (re.test(raw)) return { ok: false, category: "personal", reason: REASONS.personal };
  }
  const t = norm(raw).replace(/\s+/g, " ");
  for (const [category, re] of RULES) if (re.test(t)) return { ok: false, category, reason: REASONS.default };
  if (SQUASHED.test(squash(raw))) return { ok: false, category: "profanity", reason: REASONS.default };
  return { ok: true, category: null, reason: "" };
}

/** Every word a finished lesson will show or say: title, intro, labels, narration. Returns a list of problems. */
export function checkLesson(lesson) {
  const parts = [lesson.title, lesson.intro, ...(lesson.scenes || []).flatMap((s) => [s.narration, ...(s.labels || [])])];
  return parts.map((p) => ({ p, r: checkText(p, "lesson") })).filter((x) => !x.r.ok).map((x) => `${x.r.category}: "${x.p}"`);
}

/** Tidy a short typed name or topic: trim, single spaces, length cap, first letter capital. */
export function cleanLine(s, max = 80) {
  const t = String(s || "").replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}
