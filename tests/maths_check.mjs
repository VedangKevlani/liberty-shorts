import { checkArithmetic, workedExample } from "../src/maths.js";
const cases = [
  "Then multiply the whole numbers (2 x 3 = 6) and the fractions (1/2 x 1/2 = 1/4). Add them: 6 + 1/4 = 6 1/4.",
  "So 2 1/2 x 3 1/2 = 6 1/4.",
  "5/2 × 7/2 = 35/4 = 8 3/4.",
  "Multiply the whole numbers (5 x 7 = 35).",
  "What is 2 1/2 x 3 1/2? Answer: 7 1/4.",
  "12 ÷ 4 = 3 and 7 × 8 = 54.",
];
for (const c of cases) console.log(JSON.stringify(checkArithmetic(c)), "<-", c);
for (const t of ["Multiplying Mixed Fractions and Improper Fractions", "Adding fractions", "Dividing fractions", "How volcanoes erupt"]) {
  console.log("\n" + t, JSON.stringify(workedExample(t), null, 1));
}
