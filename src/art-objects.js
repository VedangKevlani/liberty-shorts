// The design lab's objects (design-lab/src/art/objects.js), plus topic pictures: obj("pic:<name>") draws a picture
// from src/pictures.js the way the lab draws its own objects (ground contact at (0,0), standing upward, a ".work"
// part the scenes animate). tools/build.mjs points every import of the lab's objects.js here, so the lab's blocks
// draw pictures without the lab's code changing.
import { obj as labObj } from "../../design-lab/src/art/objects.js";
import { contact, f1 } from "../../design-lab/src/art/svg.js";
import { pictureMarkup } from "./pictures.js";

export * from "../../design-lab/src/art/objects.js";

export function obj(kind, ctx) {
  if (typeof kind === "string" && kind.startsWith("pic:")) {
    const name = kind.slice(4), inner = pictureMarkup(name);
    if (inner) {
      const s = ctx.s || 1, w = 132 * s, h = 132 * s;
      return {
        kind, w, h, anchor: [0, -h * 0.55], work: "pic",
        svg: `${contact(ctx.defs, 0, 0, w * 0.8)}
          <g class="work"><svg x="${f1(-w / 2)}" y="${f1(-h)}" width="${f1(w)}" height="${f1(h)}" viewBox="0 0 32 32" overflow="visible">${inner}</svg></g>`,
      };
    }
    kind = "crate";   // picture missing: the lab's plain object
  }
  return labObj(kind, ctx);
}
