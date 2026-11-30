import { workedExample, mathsScenes, checkArithmetic, speakable } from "../src/maths.js";
const topics = ["Multiplying Mixed Fractions and Improper Fractions", "Multiplying fractions", "Dividing fractions",
  "Adding fractions", "Subtracting fractions", "Adding mixed numbers", "Dividing mixed numbers", "Subtracting mixed numbers"];
let bad = 0, n = 0;
for (const t of topics) for (let i = 0; i < 300; i++) {
  const ex = workedExample(t), q = workedExample(t), sc = mathsScenes(ex, q);
  for (const [k, s] of Object.entries(sc)) {
    n++;
    const w = checkArithmetic(s.narration + " " + s.labels.join(" ; "));
    if (w.length) { bad++; if (bad < 5) console.log("WRONG", t, k, w); }
    if (s.labels.some((l) => l.split(/\s+/).length > 8)) { bad++; console.log("LONG", k, s.labels); }
  }
}
console.log(`${n} scenes checked, ${bad} problems`);
for (const t of [topics[0], topics[2], topics[3]]) {
  const sc = mathsScenes(workedExample(t), workedExample(t));
  console.log("\n#", t); for (const [k, s] of Object.entries(sc)) console.log(k, JSON.stringify(s.labels), "\n  ", s.narration, "\n  SAY:", speakable(s.narration));
}
