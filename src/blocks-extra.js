// App-side blocks for the hook and closing scenes, drawn to design-lab/DESIGN.md §8 with the lab's own art kit and
// helpers. They are registered only for ids the design lab has not built yet, so its own versions take over as
// they land. Same contract as the lab's blocks: block(ctx) -> { html, animate(ctx, an), flood?, noMark? }.
import { obj } from "../../design-lab/src/art/objects.js";
import { label, placed, fullSvg, stage, spread, esc, words, f1, pos, keyWordIndex } from "../../design-lab/src/hf/blocks/util.js";
import { box } from "../../design-lab/src/art/svg.js";
import { DUR } from "../../design-lab/src/core/motion.js";

const kitObj = (ctx, i, extra = {}) => obj(ctx.kit.stations[i % ctx.kit.stations.length],
  { defs: ctx.defs, seed: ctx.seed, salt: `${ctx.id}x${i}`, accent: ctx.pal.accent, ...extra });

/* 10. highlight_quote: the pulled line (T0). One content word in accent with an underline that draws. */
export function highlight_quote(ctx) {
  const { uid, portrait, labels } = ctx;
  const [line, src = ""] = labels;
  const flood = ctx.section === "hook" || ctx.variant === "flood";
  const ki = keyWordIndex(line);
  const ws = String(line).split(/\s+/).map((w, i) => `<span class="w${i === ki ? " key" : ""}" ${i === ki ? `id="${uid}-key"` : ""}>${esc(w)}</span>`).join(" ");
  const color = flood ? "var(--on-deep)" : "var(--ink)";
  const size = line.length > 40 ? "t-h1" : "t-hero";
  const x = portrait ? 80 : 96, y = portrait ? 300 : 190;
  const html = `<div class="type-led" style="left:${x}px;top:${y}px;max-width:${portrait ? 560 : 900}px;color:${color}">
      <div id="${uid}-line" class="${size}" style="text-wrap:balance">${ws}</div>
      <div id="${uid}-src" class="t-body" style="margin-top:24px;color:${flood ? "var(--on-deep)" : "var(--ink-2)"};opacity:.9">${esc(src)}</div></div>
    <style>#${uid} .key{color:${flood ? "var(--accent-soft)" : "var(--accent-text)"};position:relative}
      #${uid}-ul{position:absolute;left:0;right:0;bottom:-6px;height:7px;border-radius:4px;background:var(--accent);transform-origin:left center}</style>`;
  return {
    flood,
    html,
    animate(ctx, an) {
      const ts = ctx.times(Math.max(1, labels.length));
      const key = ctx.id("key");
      if (key) key.insertAdjacentHTML("beforeend", `<i id="${uid}-ul"></i>`);
      const ul = ctx.id("ul");
      an.hide([ctx.id("line"), ctx.id("src")]);
      if (ul) an.set(ul, { scaleX: 0 }, 0);
      an.enter("ink", ctx.id("line"), ts[0], { from: flood ? ctx.pal.deepSoft : ctx.pal.line, to: color });
      const nWords = String(line).split(/\s+/).length;
      if (ul) an.add(ul, { scaleX: [0, 1] }, ts[0] + nWords * 0.07 + 0.25, an.D(DUR.long), "draw");
      if (src) an.enter("focus", ctx.id("src"), Math.max(ts[1] || 0, ts[0] + nWords * 0.07 + 0.9));
    },
  };
}

/* 8. question_prompt: a question to hold (T0). Big question left, one lit kit object right. Then stillness. */
export function question_prompt(ctx) {
  const { W, uid, portrait, labels } = ctx;
  const [q, hint = ""] = labels;
  const o = kitObj(ctx, 1, { s: portrait ? 1.6 : 1.9 });
  const ox = portrait ? W * 0.5 : W * 0.78, oy = portrait ? 820 : 560;
  const art = `<ellipse cx="${ox}" cy="${oy + 6}" rx="190" ry="26" fill="var(--accent-soft)"/>` + placed(uid, "obj", ox, oy, o.svg);
  const html = `<div class="type-led" style="left:${portrait ? 80 : 96}px;top:${portrait ? 250 : 170}px;max-width:${portrait ? 560 : 680}px">
      <div id="${uid}-q" class="t-h1" style="text-wrap:balance">${words(q)}</div>
      <div id="${uid}-rule" style="margin-top:22px;width:120px;height:6px;border-radius:3px;background:var(--accent);transform-origin:left center"></div>
      <div id="${uid}-hint" class="t-body ink-2" style="margin-top:20px">${esc(hint)}</div></div>`;
  return {
    html: fullSvg(ctx, art) + html,
    animate(ctx, an) {
      const ts = ctx.times(Math.max(1, labels.length));
      an.hide([ctx.id("q"), ctx.id("hint")]);
      an.set(ctx.id("rule"), { scaleX: 0 }, 0);
      an.enter("place", ctx.id("obj"), 0.2, { dy: -30 });
      an.enter("ink", ctx.id("q"), ts[0], { to: "var(--ink)" });
      an.add(ctx.id("rule"), { scaleX: [0, 1] }, ts[0] + 0.5, an.D(DUR.long), "draw");
      if (hint) an.enter("focus", ctx.id("hint"), Math.max(ts[1] || 0, ts[0] + 1.2));
      // the object "thinks": one slow tilt, then still
      an.add(ctx.id("obj"), { rotate: [0, -4, 0] }, ts[0] + 0.8, an.D(1400), "settle");
    },
  };
}

/* 5. split_compare: two sides (T1). Diagonal split with colour-blind-safe pair tints; one kit object per side. */
export function split_compare(ctx) {
  const { W, H, uid, portrait, labels } = ctx;
  const [a, b, ...pts] = labels;
  const ap = pts.filter((_, i) => i % 2 === 0), bp = pts.filter((_, i) => i % 2 === 1);
  const oa = kitObj(ctx, 0, { s: portrait ? 0.9 : 1.05 }), ob = kitObj(ctx, 2, { s: portrait ? 0.9 : 1.05 });
  let art, html = "";
  if (portrait) {
    art = `<rect id="${uid}-pa" x="0" y="0" width="${W}" height="${H / 2}" fill="var(--pair-a-fill)" opacity="0.16"/>
      <rect id="${uid}-pb" x="0" y="${H / 2}" width="${W}" height="${H / 2}" fill="var(--pair-b-fill)" opacity="0.16"/>
      <path id="${uid}-div" class="draw" pathLength="1" d="M60 ${H / 2}H${W - 60}" stroke="var(--ink)" stroke-opacity=".5" stroke-width="3"/>`;
    art += placed(uid, "oa", W * 0.78, H * 0.42, oa.svg) + placed(uid, "ob", W * 0.78, H * 0.9, ob.svg);
    html += label(uid, "a", a, 80, 230, { anchor: "tl", cls: "t-h2", plate: false, align: "left", max: 380 });
    html += label(uid, "b", b, 80, H / 2 + 40, { anchor: "tl", cls: "t-h2", plate: false, align: "left", max: 380 });
    ap.forEach((p, i) => { html += label(uid, `ap${i}`, p, 80, 300 + i * 56, { anchor: "tl", cls: "t-label", plate: false, align: "left", max: 380 }); });
    bp.forEach((p, i) => { html += label(uid, `bp${i}`, p, 80, H / 2 + 110 + i * 56, { anchor: "tl", cls: "t-label", plate: false, align: "left", max: 380 }); });
  } else {
    const x1 = W * 0.56, x2 = W * 0.44;
    art = `<path id="${uid}-pa" d="M0 0H${x1}L${x2} ${H}H0Z" fill="var(--pair-a-fill)" opacity="0.16"/>
      <path id="${uid}-pb" d="M${x1} 0H${W}V${H}H${x2}Z" fill="var(--pair-b-fill)" opacity="0.16"/>
      <path id="${uid}-div" class="draw" pathLength="1" d="M${x1} 90L${x2} ${H - 60}" stroke="var(--ink)" stroke-opacity=".45" stroke-width="3" stroke-linecap="round"/>`;
    art += placed(uid, "oa", 330, 560, oa.svg) + placed(uid, "ob", W - 250, 560, ob.svg);
    html += label(uid, "a", a, 96, 150, { anchor: "tl", cls: "t-h2", plate: false, align: "left", max: 420 });
    html += label(uid, "b", b, W - 96, 150, { anchor: "tr", cls: "t-h2", plate: false, align: "right", max: 420 });
    ap.forEach((p, i) => { html += label(uid, `ap${i}`, p, 96, 240 + i * 60, { anchor: "tl", cls: "t-label", plate: false, align: "left", max: 380 }); });
    bp.forEach((p, i) => { html += label(uid, `bp${i}`, p, W - 96, 240 + i * 60, { anchor: "tr", cls: "t-label", plate: false, align: "right", max: 380 }); });
  }
  html += `<style>#${uid}-a > div{color:var(--pair-a)} #${uid}-b > div, #${uid}-b{color:var(--pair-b)}</style>`;
  return {
    html: fullSvg(ctx, art) + html,
    animate(ctx, an) {
      const order = [["a", "oa", "pa"], ["b", "ob", "pb"]];
      const items = [...order];
      for (let i = 0; i < Math.max(ap.length, bp.length); i++) { if (ap[i]) items.push([`ap${i}`]); if (bp[i]) items.push([`bp${i}`]); }
      const ts = ctx.times(items.length);
      an.hide(items.flat().map((n) => ctx.id(n)));
      items.forEach((ids, i) => {
        const [lab, o, pane] = ids;
        if (pane) an.add(ctx.id(pane), { opacity: [0, 0.16] }, ts[i] - 0.1, an.D(DUR.base), "settle");
        if (o) an.enter("place", ctx.id(o), ts[i], { dy: -26 });
        an.enter(ctx.entrance === "ink" ? "ink" : "focus", ctx.id(lab), ts[i] + 0.15, { to: "currentColor" });
      });
      an.draw(ctx.id("div"), ts[1] - 0.2, DUR.long);
    },
  };
}

/* 11. cause_effect: the chain (T1). Dominoes (default) or gears (machine kits). Each link visibly acts on the next. */
export function cause_effect(ctx) {
  const { W, uid, portrait, labels } = ctx;
  const n = labels.length;
  const S = stage(ctx);
  const gears = ctx.variant === "gears";
  const y = portrait ? 700 : 470;
  const xs = spread(n, S.x + (portrait ? 110 : 150), S.r - (portrait ? 110 : 150));
  let art = `<rect x="${S.x}" y="${y}" width="${S.w}" height="14" rx="4" fill="var(--ground-2)"/>`;
  let html = "";
  const tileW = portrait ? 34 : 40, tileH = portrait ? 150 : 170;
  labels.forEach((t, i) => {
    if (gears) {
      const R = 62 - (i % 2) * 14;
      const teeth = 12 - (i % 2) * 3;
      let d = "";
      for (let k = 0; k < teeth * 2; k++) {
        const a = (k / (teeth * 2)) * Math.PI * 2, r = k % 2 ? R : R + 12;
        d += `${k ? "L" : "M"}${f1(Math.cos(a) * r)} ${f1(Math.sin(a) * r)}`;
      }
      const fill = i === 0 ? ctx.pal.accent : "#8E979F";
      art += `<g transform="translate(${f1(xs[i])} ${y - 90})"><g id="${uid}-g${i}" style="transform-box:fill-box;transform-origin:50% 50%">
        <path d="${d}Z" fill="${ctx.defs.lit(fill)}"/><circle r="${f1(R * 0.3)}" fill="#3E454C"/></g></g>`;
    } else {
      const fill = i === 0 ? ctx.pal.accent : "#C9C2B2";
      art += `<g transform="translate(${f1(xs[i])} ${y})"><g id="${uid}-g${i}" style="transform-box:fill-box;transform-origin:100% 100%">
        <ellipse cx="6" cy="0" rx="${tileW}" ry="6" fill="${ctx.defs.shadowGrad()}"/>
        <path d="M${-tileW / 2} 0V${-tileH}H${tileW / 2}V0Z" fill="${ctx.defs.lit(fill)}"/>
        <rect id="${uid}-hit${i}" x="${-tileW / 2}" y="${-tileH}" width="${tileW}" height="${tileH}" fill="${ctx.pal.accent}" opacity="0"/>
        <circle cx="0" cy="${-tileH * 0.72}" r="5" fill="#fff" opacity=".85"/><circle cx="0" cy="${-tileH * 0.28}" r="5" fill="#fff" opacity=".85"/></g></g>`;
    }
    html += label(uid, `t${i}`, t, xs[i], y + 30, { cls: "t-label", max: portrait ? 200 : 230, accent: i === 0 });
  });
  return {
    html: fullSvg(ctx, art) + html,
    animate(ctx, an) {
      const ts = ctx.times(n);
      const links = labels.map((_, i) => ctx.id(`g${i}`)), tags = labels.map((_, i) => ctx.id(`t${i}`));
      an.hide(tags);
      links.forEach((l, i) => an.enter("place", l, 0.15 + i * 0.1, { dy: -18 }));
      labels.forEach((_, i) => {
        const t = ts[i];
        if (gears) {
          // each gear spins up as it is named and keeps turning (it is a gear), alternating direction
          const dir = i % 2 ? -1 : 1;
          an.add(links[i], { rotate: [0, dir * 40] }, t, an.D(DUR.long), "arrive");
          an.add(links[i], { rotate: [dir * 40, dir * 40 + dir * 25 * Math.max(1, ctx.duration - t)] }, t + 0.9, Math.max(1, Math.round((ctx.duration - t - 0.9) * 1000)), "linear");
        } else if (i < n - 1) {
          // anticipation, then the tile falls onto the next one
          an.add(links[i], { rotate: [0, -2] }, t + 0.1, 80, "settle");
          an.add(links[i], { rotate: [-2, 62] }, t + 0.18, an.D(520), "fall");
        }
        if (!gears && i > 0) an.add(ctx.id(`hit${i}`), { opacity: [0, 0.85] }, t, an.D(DUR.short), "settle");
        an.enter("focus", tags[i], t + 0.2);
        if (i > 0) an.dim(tags[i - 1], t + 0.3, 0.6);
      });
      // the last domino tips at the end of its sentence
      if (!gears) an.add(links[n - 1], { rotate: [0, 18] }, Math.min(ctx.duration - 0.8, ts[n - 1] + 1.4), an.D(600), "fall");
    },
  };
}

/* 9. recap_steps: the stack (T1). Slabs with a top face drop on `fall`, narrower as they go up. */
export function recap_steps(ctx) {
  const { W, uid, portrait, labels } = ctx;
  const n = labels.length;
  const baseY = portrait ? 860 : 600, cx = portrait ? W / 2 : W * 0.42;
  const slabH = portrait ? 92 : 104, depth = 22;
  let art = `<ellipse cx="${cx + 20}" cy="${baseY + 4}" rx="${portrait ? 300 : 380}" ry="18" fill="${ctx.defs.shadowGrad()}"/>`;
  let html = "";
  const hues = [ctx.pal.accent, ctx.pal.counter, ctx.pal.accentMid];
  labels.forEach((t, i) => {
    const w = (portrait ? 560 : 680) - i * (portrait ? 60 : 80);
    const top = baseY - (i + 1) * slabH;
    const fill = hues[i % hues.length];
    art += `<g id="${uid}-s${i}" style="transform-box:fill-box;transform-origin:50% 100%">
      <path d="M${f1(cx - w / 2)} ${f1(top)}l${depth} ${-depth}h${f1(w)}l${-depth} ${depth}Z" fill="${ctx.defs.lit(fill)}" opacity=".75"/>
      ${box(ctx.defs, cx - w / 2, top, w, slabH - 6, fill, 6)}</g>`;
    html += pos(cx, top + (slabH - 6) / 2, "c", `<div id="${uid}-t${i}" class="t-label" style="color:${ctx.pal.onAccent};text-align:center;max-width:${w - 40}px">${esc(t)}</div>`);
  });
  return {
    html: fullSvg(ctx, art) + html,
    animate(ctx, an) {
      const ts = ctx.times(n);
      labels.forEach((_, i) => {
        const s = ctx.id(`s${i}`), t = ctx.id(`t${i}`);
        an.hide([s, t]);
        an.add(s, { opacity: [0, 1] }, ts[i], 120, "settle");
        an.add(s, { translateY: [-160, 2] }, ts[i], an.D(560), "fall");
        an.add(s, { translateY: [2, 0] }, ts[i] + 0.56, an.D(160), "settle");
        an.add(t, { opacity: [0, 1], translateY: [-160, 0] }, ts[i], an.D(560), "fall");
      });
    },
  };
}

/* 17. say_it_back (T0). One sentence built from the labels, part by part; then a "Your turn" window. */
export function say_it_back(ctx) {
  const { uid, portrait, labels } = ctx;
  const parts = labels.map((t, i) => `<span id="${uid}-p${i}" class="sib-part">${esc(t)}</span>`).join(" ");
  const html = `<div class="type-led" style="left:${portrait ? 80 : 96}px;top:${portrait ? 260 : 170}px;max-width:${portrait ? 560 : 980}px">
      <div class="t-h1" style="text-wrap:balance;line-height:1.25">${parts}</div>
      <div id="${uid}-turn" class="t-label" style="margin-top:36px;display:flex;align-items:center;gap:16px;color:var(--accent-text)">
        Your turn: say it out loud
        <span style="display:inline-block;width:220px;height:8px;border-radius:4px;background:var(--ground-2);overflow:hidden">
          <i id="${uid}-bar" style="display:block;height:100%;width:100%;background:var(--accent);transform-origin:left center"></i></span></div></div>
    <style>#${uid} .sib-part{display:inline;background:linear-gradient(transparent 62%, var(--accent-soft) 62%)}</style>`;
  return {
    html,
    animate(ctx, an) {
      const ts = ctx.times(labels.length);
      labels.forEach((_, i) => { an.hide(ctx.id(`p${i}`)); an.enter("wipe", ctx.id(`p${i}`), ts[i]); });
      const win = Math.max(ts[labels.length - 1] + 1.2, ctx.duration * 0.72);
      an.hide(ctx.id("turn"));
      an.set(ctx.id("bar"), { scaleX: 0 }, 0);
      an.enter("focus", ctx.id("turn"), win);
      an.add(ctx.id("bar"), { scaleX: [0, 1] }, win + 0.2, Math.max(300, Math.round((ctx.duration - win - 0.3) * 1000)), "linear");
    },
  };
}
