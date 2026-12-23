"use strict";
// Run with:  node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const C = require("../js/core.js");
const { PT, MM } = C;

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg || ""} ${a} != ${b}`);
const inside = (r, W, H) => r.x >= -1e-6 && r.y >= -1e-6 && r.x + r.w <= W + 1e-6 && r.y + r.h <= H + 1e-6;
const overlaps = (a, b) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;

const split = (o = {}) => ({
  W: 19 * PT, H: 13 * PT, margin: 6 * MM, gap: 8 * MM, bleed: 2 * MM, overlap: 0, panelKey: "a4",
  orient: "auto", sizeMode: "panels", fit: "fill", marksOn: true, markGap: 0.5 * MM, labels: true, newSheet: false, ...o,
});
const poster = (w, h, o = {}) => ({ w, h, dpi: 0, cols: 0, rows: 0, width: 0, height: 0, copies: 1, ...o });
const threeA4 = () => poster(7441, 3508);   // 630 x 297 mm at 300 dpi

// Turn a sheet position back into a position on the picture
function toPicture(item, x, y) {
  const d = item.draw;
  return item.rot
    ? { u: (y - d.y) / d.h, v: (d.x + d.w - x) / d.w }
    : { u: (x - d.x) / d.w, v: (y - d.y) / d.h };
}

test("3 x A4 image on 13x19: two pieces on sheet 1, one piece and a blank on sheet 2", () => {
  const out = C.buildSplitLayout([threeA4()], split());
  assert.strictEqual(out.plans[0].xs.length, 3);
  assert.strictEqual(out.plans[0].ys.length, 1);
  assert.strictEqual(out.perPage, 2);
  assert.deepStrictEqual(out.pages.map((p) => [p.items.length, p.empty.length]), [[2, 0], [1, 1]]);
});

test("a second poster fills the blank space", () => {
  const out = C.buildSplitLayout([threeA4(), poster(1000, 1414, { cols: 1, rows: 1 })], split());
  assert.strictEqual(out.pages.length, 2);
  assert.strictEqual(out.pages[1].items[1].image, 1);
  assert.strictEqual(out.pages[1].empty.length, 0);
});

test("start every poster on a new sheet", () => {
  const out = C.buildSplitLayout([threeA4(), threeA4()], split({ newSheet: true }));
  assert.deepStrictEqual(out.pages.map((p) => p.items.length), [2, 1, 2, 1]);
});

for (const [panelKey, perSheet] of [["a3", 1], ["a4", 2], ["a5", 4], ["a6", 8], ["half", 2], ["full", 1]]) {
  test(`${panelKey} panels: ${perSheet} per 13x19 sheet, nothing overlaps or leaves the sheet`, () => {
    const S = split({ panelKey });
    const out = C.buildSplitLayout([poster(3000, 2000)], S);
    assert.strictEqual(out.error, undefined);
    assert.strictEqual(out.perPage, perSheet);
    for (const page of out.pages) {
      page.items.forEach((a, i) => {
        assert.ok(inside(a.trim, S.W, S.H), "trim leaves the sheet");
        page.items.slice(i + 1).forEach((b) => assert.ok(!overlaps(a.clip, b.clip), "pieces overlap"));
      });
    }
  });
}

for (const panelKey of ["a3", "a4", "a5", "half", "full"]) {
  for (const overlap of [0, 10 * MM]) {
    for (const fit of ["fill", "fit"]) {
      test(`joins are exact: ${panelKey}, overlap ${overlap ? "10mm" : "none"}, ${fit}`, () => {
        const S = split({ panelKey, overlap, fit });
        const out = C.buildSplitLayout([poster(4000, 2600, { cols: 3, rows: 2 })], S);
        assert.strictEqual(out.error, undefined);
        const plan = out.plans[0];
        const pic = plan.picture;
        for (const it of out.pages.flatMap((p) => p.items)) {
          const tx = plan.xs[it.col], ty = plan.ys[it.row], t = it.trim;
          // the two opposite corners of the piece must show the expected part of the picture
          const corners = [toPicture(it, t.x, t.y), toPicture(it, t.x + t.w, t.y + t.h)];
          const us = corners.map((c) => c.u).sort((a, b) => a - b), vs = corners.map((c) => c.v).sort((a, b) => a - b);
          near(us[0], (tx.start - pic.x) / pic.w, "left");
          near(us[1], (tx.start + tx.len - pic.x) / pic.w, "right");
          near(vs[0], (ty.start - pic.y) / pic.h, "top");
          near(vs[1], (ty.start + ty.len - pic.y) / pic.h, "bottom");
          // same size on paper as in the picture: never stretched
          near(it.rot ? it.draw.h : it.draw.w, pic.w, "width");
          near(it.rot ? it.draw.w : it.draw.h, pic.h, "height");
        }
        // pieces cover the whole poster, neighbours share exactly the overlap
        for (const [axis, total] of [[plan.xs, plan.PW], [plan.ys, plan.PH]]) {
          near(axis[0].start, 0);
          near(axis.at(-1).start + axis.at(-1).len, total);
          for (let i = 1; i < axis.length; i++) near(axis[i - 1].start + axis[i - 1].len - axis[i].start, overlap);
        }
      });
    }
  }
}

test("finished size: partial last piece, missing side follows the picture", () => {
  const out = C.buildSplitLayout([poster(2000, 1000, { width: 500 * MM })], split({ sizeMode: "size", orient: "portrait" }));
  const plan = out.plans[0];
  near(plan.PH, 250 * MM);
  assert.strictEqual(plan.xs.length, 3);
  near(plan.xs[2].len, 80 * MM);
  assert.strictEqual(plan.ys.length, 1);
});

test("exact multiples do not create a sliver piece", () => {
  assert.strictEqual(C.splitAxis(630 * MM, 210 * MM, 0).length, 3);
  assert.strictEqual(C.splitAxis(610 * MM, 210 * MM, 10 * MM).length, 3);
});

test("actual size uses the DPI in the file, else 300", () => {
  const a = C.buildSplitLayout([poster(3000, 1500, { dpi: 150 })], split({ sizeMode: "actual" }));
  near(a.plans[0].PW, 20 * PT);
  const b = C.buildSplitLayout([poster(3000, 1500)], split({ sizeMode: "actual" }));
  near(b.plans[0].PW, 10 * PT);
});

test("custom paper and custom panel", () => {
  const sheet = C.sheetSize("custom", { w: 500, h: 700, unit: "mm" });
  near(sheet.long, 700 * MM);
  assert.strictEqual(sheet.tag, "500x700mm");
  const S = split({ W: sheet.long, H: sheet.short, panelKey: "custom", panelCustom: { w: 200 * MM, h: 250 * MM } });
  const out = C.buildSplitLayout([poster(1600, 1000)], S);
  assert.strictEqual(out.perPage, 4);       // panel on its side fits 2 x 2, upright only 3
});

test("split errors are reported, not crashes", () => {
  assert.match(C.buildSplitLayout([threeA4()], split({ W: 297 * MM, H: 210 * MM })).error, /does not fit/);
  assert.match(C.buildSplitLayout([poster(100, 100, { width: 1e6, height: 1e6 })], split({ sizeMode: "size" })).error, /too many|Smaller|smaller/i);
  assert.match(C.buildSplitLayout([threeA4()], split({ overlap: 200 * MM })).error, /overlap/);
  assert.match(C.buildSplitLayout([threeA4()], split({ margin: 50 * MM, W: 4 * PT, H: 4 * PT, panelKey: "full" })).error, /margin/);
});

test("no images: one sheet of empty spaces", () => {
  const out = C.buildSplitLayout([], split());
  assert.strictEqual(out.pages.length, 1);
  assert.strictEqual(out.pages[0].empty.length, 2);
});

test("cut marks stay on the sheet and never cross a piece or its bleed", () => {
  for (const o of [{}, { margin: 0 }, { bleed: 0, gap: 0 }, { panelKey: "a6" }]) {
    const S = split(o);
    const out = C.buildSplitLayout([poster(3000, 2000, { cols: 3, rows: 3 })], S);
    for (const page of out.pages) {
      for (const m of page.marks) {
        const box = { x: m.x1, y: m.y1, w: m.x2 - m.x1, h: m.y2 - m.y1 };
        assert.ok(inside(box, S.W, S.H), "mark leaves the sheet");
        for (const it of page.items) {
          const c = it.trim;
          const hit = m.x1 === m.x2
            ? m.x1 > c.x + 0.1 && m.x1 < c.x + c.w - 0.1 && m.y1 < c.y + c.h && m.y2 > c.y
            : m.y1 > c.y + 0.1 && m.y1 < c.y + c.h - 0.1 && m.x1 < c.x + c.w && m.x2 > c.x;
          assert.ok(!hit, "mark crosses a piece");
        }
      }
    }
  }
});

// ---------- Create PDF ----------
const create = (o = {}) => ({
  W: 13 * PT, H: 19 * PT, margin: 12 * MM, gap: 2 * MM, mode: "equal", cols: 2, rows: 2, fit: "fit",
  autoRotate: true, order: "row", copies: 1, fillPage: false, marksOn: true, markGap: 0.5 * MM, ...o,
});
const imgs = (n, w = 1000, h = 1500) => Array.from({ length: n }, () => ({ w, h }));

test("equal grid and copies", () => {
  const out = C.buildCreateLayout(imgs(3), create({ copies: 3 }));
  assert.deepStrictEqual(out.pages.map((p) => p.items.length), [4, 4, 1]);
  assert.strictEqual(out.pages[2].empty.length, 3);
});

test("25 polaroid cards on 13x19", () => {
  const out = C.buildCreateLayout(imgs(1), create({ mode: "fixed", cols: 5, rows: 5, cell: { w: 54 * MM, h: 86 * MM }, fillPage: true }));
  assert.strictEqual(out.perPage, 25);
  near(out.pages[0].items[0].clip.w, 54 * MM);
});

test("custom image size is exact, turned when more fit, and fills the page", () => {
  const S = create({ mode: "fixed", cols: 0, rows: 0, allowTurn: true, cell: { w: 100 * MM, h: 150 * MM }, fit: "fill", fillPage: true });
  const out = C.buildCreateLayout(imgs(1), S);
  assert.strictEqual(out.perPage, 9);       // upright 3 x 3
  assert.strictEqual(out.turned, false);
  const t = C.buildCreateLayout(imgs(1), { ...S, cell: { w: 100 * MM, h: 140 * MM } });
  assert.strictEqual(t.perPage, 9);
  for (const it of t.pages[0].items) assert.ok(inside(it.clip, S.W, S.H));
});

test("turned cells keep the picture upright inside the card", () => {
  const cell = { x: 0, y: 0, w: 150, h: 100, turned: true };
  assert.strictEqual(C.placeImage(cell, 1000, 1500, { fit: "fill", autoRotate: true }).rot, true);
  assert.strictEqual(C.placeImage(cell, 1000, 1500, { fit: "fill", autoRotate: false }).rot, true);
});

test("create errors", () => {
  assert.match(C.buildCreateLayout(imgs(1), create({ mode: "fixed", cell: { w: 500 * MM, h: 500 * MM } })).error, /does not fit/);
  assert.match(C.buildCreateLayout(imgs(1), create({ W: PT, H: PT })).error, /no room/);
  assert.match(C.buildCreateLayout(imgs(100), create({ copies: 500 })).error, /fewer/);
});

test("image headers", () => {
  const jfif = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 1, 0x2c, 1, 0x2c, 0, 0, 0xff, 0xda, 0, 0]);
  assert.strictEqual(C.readImageInfo(jfif).dpi, 300);
  const phys = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 9, 0x70, 0x48, 0x59, 0x73, 0, 0, 0x2e, 0x23, 0, 0, 0x2e, 0x23, 1, 0, 0, 0, 0]);
  assert.strictEqual(C.readImageInfo(phys).dpi, 300);
  assert.deepStrictEqual(C.readImageInfo(new Uint8Array([1, 2, 3])), { orientation: 1, dpi: 0 });
  assert.strictEqual(C.parsePng(new Uint8Array(20)), null);
});

test("auto grid stays small for awkward panel sizes", () => {
  const S = split({ panelKey: "custom", panelCustom: { w: 200 * MM, h: 250 * MM } });
  assert.ok(C.buildSplitLayout([poster(1000, 1414)], S).total <= 4);
  for (const [w, h] of [[1000, 1000], [4000, 3000], [3000, 4000], [5000, 1000]]) {
    for (const panelKey of ["a3", "a4", "a5"]) {
      const n = C.buildSplitLayout([poster(w, h)], split({ panelKey })).total;
      assert.ok(n >= 2 && n <= 12, `${w}x${h} ${panelKey}: ${n} pieces`);
    }
  }
});

// Every paper direction x piece size x piece direction: exact size, and the pieces
// put together give the whole picture with no gap and no doubled strip.
const PAPER = { short: 13 * PT, long: 19 * PT };
for (const dir of ["landscape", "portrait", "auto"]) {
  for (const panelKey of ["a3", "a4", "a5", "a6"]) {
    for (const orient of ["portrait", "landscape"]) {
      test(`exact pieces: ${dir} paper, ${orient} ${panelKey}`, () => {
        const out = C.splitOnPaper([poster(4000, 2600, { cols: 3, rows: 2 })], PAPER, dir, split({ panelKey, orient, bleed: 0 }));
        assert.strictEqual(out.error, undefined);
        const [s, l] = C.PANELS[panelKey].map((v) => v * MM);
        const tw = orient === "portrait" ? s : l, th = orient === "portrait" ? l : s;
        const plan = out.plans[0], pic = plan.picture, seen = [];
        for (const it of out.pages.flatMap((p) => p.items)) {
          const t = it.trim;
          near(it.rot ? t.h : t.w, tw, "piece width");
          near(it.rot ? t.w : t.h, th, "piece height");
          assert.deepStrictEqual(it.clip, t, "nothing is printed outside the piece");
          assert.ok(inside(t, out.W, out.H), "piece leaves the paper");
          const a = toPicture(it, t.x, t.y), b = toPicture(it, t.x + t.w, t.y + t.h);
          seen.push({ x: Math.min(a.u, b.u) * pic.w + pic.x, y: Math.min(a.v, b.v) * pic.h + pic.y,
            w: Math.abs(a.u - b.u) * pic.w, h: Math.abs(a.v - b.v) * pic.h });
        }
        assert.strictEqual(seen.length, 6);
        seen.forEach((a, i) => seen.slice(i + 1).forEach((b) => assert.ok(!overlaps(a, b), "two pieces share picture")));
        near(seen.reduce((n, r) => n + r.w * r.h, 0) / (plan.PW * plan.PH), 1, "pieces cover the poster");
      });
    }
  }
}

test("half sheet halves the long side on portrait paper", () => {
  const out = C.splitOnPaper([], PAPER, "portrait", split({ panelKey: "half" }));
  assert.strictEqual(out.perPage, 2);
  assert.ok(out.panel.w > out.panel.h);
});
