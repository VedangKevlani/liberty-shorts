// The design lab's picture worlds (design-lab/src/art/kits.js), with the lesson's topic pictures (src/pictures.js)
// in place of each world's four standard objects. tools/build.mjs points every import of the lab's kits.js here.
import { KITS, kitFor as labKitFor } from "../../design-lab/src/art/kits.js";
import { lessonPictures } from "./pictures.js";

export { KITS };

export function kitFor(metaphor) {
  const kit = labKitFor(metaphor), pics = lessonPictures();
  if (!pics) return kit;
  return { ...kit, stations: kit.stations.map((_, i) => `pic:${pics[i % pics.length]}`) };
}
