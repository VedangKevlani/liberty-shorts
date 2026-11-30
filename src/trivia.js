// Trivia for the waiting room: a hand-checked bank of kid-friendly questions by subject, plus questions built from
// the lesson's own teaching notes ("Which word means ...?"). Each question: q, o (options, the first is correct), why.
export const BANK = {
  maths: [
    { q: "What is half of 10?", o: ["5", "2", "20"] },
    { q: "Which fraction is bigger?", o: ["1/2", "1/4", "1/8"], why: "Cutting into fewer pieces makes each piece bigger." },
    { q: "How many sides does a hexagon have?", o: ["6", "5", "8"] },
    { q: "What is 7 × 8?", o: ["56", "54", "64"] },
    { q: "What is 3/4 as a percentage?", o: ["75%", "34%", "25%"] },
    { q: "How many minutes are in 2 hours?", o: ["120", "100", "200"] },
    { q: "In the fraction 3/5, what is the top number called?", o: ["The numerator", "The denominator", "The divisor"] },
    { q: "An improper fraction has a top number that is…", o: ["Bigger than or equal to the bottom", "Smaller than the bottom", "Always zero"] },
    { q: "What is 12 ÷ 4?", o: ["3", "4", "8"] },
    { q: "What is 1/2 × 1/2?", o: ["1/4", "1", "1/2"], why: "Multiply the tops (1 × 1) and the bottoms (2 × 2)." },
    { q: "How many degrees are in a right angle?", o: ["90", "180", "45"] },
    { q: "Which number is a prime number?", o: ["7", "9", "15"], why: "7 can only be divided evenly by 1 and 7." },
  ],
  space: [
    { q: "Which planet is closest to the Sun?", o: ["Mercury", "Venus", "Mars"] },
    { q: "What is the Sun?", o: ["A star", "A planet", "A moon"] },
    { q: "Which is the largest planet?", o: ["Jupiter", "Saturn", "Earth"] },
    { q: "How long does Earth take to go once around the Sun?", o: ["About a year", "About a day", "About a month"] },
    { q: "What causes day and night?", o: ["Earth spinning", "The Sun going around Earth", "Clouds covering the Sun"] },
    { q: "What does the Moon travel around?", o: ["Earth", "Mars", "Jupiter"] },
    { q: "How many planets are in our solar system?", o: ["8", "9", "12"] },
  ],
  earth: [
    { q: "What is lightning?", o: ["A giant spark of electricity", "A flash of fire", "Sunlight in a cloud"] },
    { q: "Why do you see lightning before you hear thunder?", o: ["Light travels faster than sound", "Thunder starts later", "Your eyes are closer to the sky"] },
    { q: "What is melted rock called when it flows out of a volcano?", o: ["Lava", "Steam", "Sand"] },
    { q: "What is the hottest part inside Earth?", o: ["The core", "The crust", "The mantle"] },
    { q: "What forms when water vapour cools high in the sky?", o: ["Clouds", "Rainbows", "Wind"] },
    { q: "Which is the largest ocean?", o: ["The Pacific", "The Atlantic", "The Indian"] },
    { q: "What do you need to see a rainbow?", o: ["Sunlight and raindrops", "Moonlight and snow", "Clouds and wind"] },
  ],
  life: [
    { q: "How many legs does an insect have?", o: ["6", "8", "4"] },
    { q: "What do bees make from nectar?", o: ["Honey", "Milk", "Sugar cubes"] },
    { q: "Which organ pumps blood around your body?", o: ["The heart", "The lungs", "The brain"] },
    { q: "Which part of a plant takes in water from the soil?", o: ["The roots", "The flowers", "The leaves"] },
    { q: "Is a whale a fish or a mammal?", o: ["A mammal", "A fish", "A reptile"], why: "Whales breathe air and feed their babies milk." },
    { q: "Which gas do plants take in to make their food?", o: ["Carbon dioxide", "Oxygen", "Helium"] },
    { q: "How many bones does an adult human have?", o: ["206", "106", "306"] },
  ],
  general: [
    { q: "How many continents are there?", o: ["7", "5", "9"] },
    { q: "How many letters are in the English alphabet?", o: ["26", "24", "28"] },
    { q: "Which of these is a noun?", o: ["Dog", "Run", "Happy"], why: "A noun names a person, place or thing." },
    { q: "How many days are in a leap year?", o: ["366", "365", "364"] },
    { q: "What is the opposite of “ancient”?", o: ["Modern", "Old", "Huge"] },
    { q: "What is frozen water called?", o: ["Ice", "Steam", "Dew"] },
  ],
};

const SUBJECT = [
  ["maths", /\b(fraction|numerator|denominator|multipl|times|divid|division|add|subtract|number|equation|decimal|percent|algebra|geometry|angle|area|perimeter|sum|maths?|ratio|shape|prime)/i],
  ["space", /\b(planet|sun|moon|star|space|orbit|day and night|galaxy|gravity|solar|astronaut|comet)/i],
  ["earth", /\b(volcano|earthquake|weather|rain|thunder|lightning|cloud|river|rock|ocean|climate|rainbow|wind|storm|mountain|water cycle)/i],
  ["life", /\b(plant|animal|bee|body|heart|blood|cell|insect|food chain|photosynth|bird|fish|tree|human|teeth|bone|honey|digest|brain)/i],
];

export function subjectOf(topic) {
  const hit = SUBJECT.find(([, re]) => re.test(topic));
  return hit ? hit[0] : "general";
}

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** Questions for this topic: from the lesson's notes first, then the topic's subject, then general knowledge. */
export function triviaFor(topic, notes) {
  const out = [];
  const words = (notes && notes.words) || [];
  if (words.length >= 2) {
    for (const w of words) {
      const others = words.filter((x) => x !== w).map((x) => x.word);
      out.push({ q: `Which word means: “${w.meaning}”?`, o: [w.word, ...others].slice(0, 3), fromLesson: true });
    }
  }
  const subj = subjectOf(topic);
  out.push(...shuffle(BANK[subj].slice()));
  if (subj !== "general") out.push(...shuffle(BANK.general.slice()));
  return out;
}
