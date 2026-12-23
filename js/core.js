"use strict";
// =====================================================================
//  Pure layout maths. No page elements here, so it can be tested in Node.
//  All lengths are PDF points (1 inch = 72), origin = top-left.
// =====================================================================
(function (root) {
  const PT = 72;
  const MM = PT / 25.4;
  const UNITS = { mm: MM, cm: 10 * MM, in: PT };
  const EPS = 0.01;
  const MAX_PLACEMENTS = 3000;   // keeps a typing mistake from freezing the browser

  // base paper, inches
  const SHEETS = {
    "13x19":  { w: 13, h: 19, tag: "13x19", label: "13 × 19 in" },
    "12x18":  { w: 12, h: 18, tag: "12x18", label: "12 × 18 in" },
    "11x17":  { w: 11, h: 17, tag: "11x17", label: "11 × 17 in (Tabloid)" },
    "a3plus": { w: 329 / 25.4, h: 483 / 25.4, tag: "A3plus", label: "A3+ (329 × 483 mm)" },
    "a3":     { w: 297 / 25.4, h: 420 / 25.4, tag: "A3", label: "A3 (297 × 420 mm)" },
    "a4":     { w: 210 / 25.4, h: 297 / 25.4, tag: "A4", label: "A4 (210 × 297 mm)" },
    "letter": { w: 8.5, h: 11, tag: "Letter", label: "Letter (8.5 × 11 in)" },
  };

  // poster panel sizes, mm (short side first)
  const PANELS = { a3: [297, 420], a4: [210, 297], a5: [148, 210], a6: [105, 148] };

  const fmt = (n) => String(+n.toFixed(2));

  function clamp(v, min, max, def) {
    v = parseFloat(v);
    if (!Number.isFinite(v)) v = def;
    return Math.min(Math.max(v, min), max);
  }

  // Sheet size in points. `custom` = {w, h, unit}
  function sheetSize(key, custom) {
    if (key === "custom") {
      const unit = UNITS[custom.unit] || PT;
      const side = (v, def) => clamp(v, (3 * PT) / unit, (60 * PT) / unit, def / unit) * unit;
      const a = side(custom.w, 13 * PT), b = side(custom.h, 19 * PT);
      const short = Math.min(a, b), long = Math.max(a, b);
      return { short, long, tag: `${fmt(short / unit)}x${fmt(long / unit)}${unit === PT ? "" : custom.unit}` };
    }
    const s = SHEETS[key] || SHEETS["13x19"];
    return { short: s.w * PT, long: s.h * PT, tag: s.tag };
  }

  // how many w x h boxes fit in an area with a gap between them
  function fitCount(area, size, gap) {
    return Math.max(0, Math.floor((area + gap + EPS) / (size + gap)));
  }

  function gridAt(offX, offY, w, h, cols, rows, gap, turned) {
    const cells = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        cells.push({ x: offX + c * (w + gap), y: offY + r * (h + gap), w, h, r, c, turned });
      }
    }
    return cells;
  }

  // Equal split of the sheet into cols x rows. null = no room.
  function equalCells(W, H, margin, gap, cols, rows) {
    const w = (W - 2 * margin - gap * (cols - 1)) / cols;
    const h = (H - 2 * margin - gap * (rows - 1)) / rows;
    if (w < PT * 0.5 || h < PT * 0.5) return null;
    return gridAt(margin, margin, w, h, cols, rows, gap, false);
  }

  // Fixed-size cells, grid centred on the sheet. Cells are turned 90° when more fit that way.
  // Pass cols/rows to force a grid. null = not even one fits.
  function fixedCells(W, H, margin, gap, cw, ch, opts = {}) {
    const aw = W - 2 * margin, ah = H - 2 * margin;
    const make = (w, h, turned) => ({
      w, h, turned,
      cols: opts.cols || fitCount(aw, w, gap),
      rows: opts.rows || fitCount(ah, h, gap),
    });
    const fits = (g) => g.cols > 0 && g.rows > 0 &&
      g.cols * g.w + gap * (g.cols - 1) <= aw + EPS && g.rows * g.h + gap * (g.rows - 1) <= ah + EPS;
    const options = [make(cw, ch, false)];
    if (opts.allowTurn && Math.abs(cw - ch) > EPS) options.push(make(ch, cw, true));
    let best = null;
    for (const g of options) {
      if (fits(g) && (!best || g.cols * g.rows > best.cols * best.rows)) best = g;
    }
    if (!best) return null;
    const gw = best.cols * best.w + gap * (best.cols - 1);
    const gh = best.rows * best.h + gap * (best.rows - 1);
    return gridAt((W - gw) / 2, (H - gh) / 2, best.w, best.h, best.cols, best.rows, gap, best.turned);
  }

  // Where an image goes inside its cell. Never stretched.
  // A turned cell is a normal cell laid on its side, so its image is turned with it.
  function placeImage(cell, iw, ih, opts) {
    const cw = cell.turned ? cell.h : cell.w;
    const ch = cell.turned ? cell.w : cell.h;
    let inCard = false;
    if (opts.autoRotate) {
      inCard = Math.min(cw / ih, ch / iw) > Math.min(cw / iw, ch / ih) * 1.0001;
    }
    const rot = inCard !== !!cell.turned;
    const dw = rot ? ih : iw;                 // size as it appears on the page
    const dh = rot ? iw : ih;
    const scale = opts.fit === "fill"
      ? Math.max(cell.w / dw, cell.h / dh)
      : Math.min(cell.w / dw, cell.h / dh);   // points per image pixel
    const w = dw * scale, h = dh * scale;
    const draw = { x: cell.x + (cell.w - w) / 2, y: cell.y + (cell.h - h) / 2, w, h };
    const clip = { x: cell.x, y: cell.y, w: cell.w, h: cell.h };
    const trim = opts.fit === "fill" ? clip : draw;
    return { rot, scale, draw, clip, trim };
  }

  // Cut marks start at the page edge and run up to the cut edge (kept `gap` away).
  // A mark stops at the first piece it meets, so it never crosses another piece.
  // `pad` = bleed around every piece that marks must also stay out of.
  function getMarks(rects, { W, H, gap = 0, pad = 0 }) {
    const E = 0.75, clear = gap + pad;
    const seen = new Set();
    const lines = [];
    const add = (x1, y1, x2, y2) => {
      if ((x2 - x1) + (y2 - y1) < 1) return;      // no room for this mark
      const key = [x1, y1, x2, y2].map((n) => n.toFixed(2)).join(",");
      if (!seen.has(key)) { seen.add(key); lines.push({ x1, y1, x2, y2 }); }
    };
    const xs = new Set(), ys = new Set();
    rects.forEach((r) => {
      xs.add(+r.x.toFixed(3)); xs.add(+(r.x + r.w).toFixed(3));
      ys.add(+r.y.toFixed(3)); ys.add(+(r.y + r.h).toFixed(3));
    });
    xs.forEach((x) => {
      const hit = rects.filter((r) => x >= r.x - pad - E && x <= r.x + r.w + pad + E);
      if (!hit.length) return;
      add(x, 0, x, Math.min(...hit.map((r) => r.y)) - clear);
      add(x, Math.max(...hit.map((r) => r.y + r.h)) + clear, x, H);
    });
    ys.forEach((y) => {
      const hit = rects.filter((r) => y >= r.y - pad - E && y <= r.y + r.h + pad + E);
      if (!hit.length) return;
      add(0, y, Math.min(...hit.map((r) => r.x)) - clear, y);
      add(Math.max(...hit.map((r) => r.x + r.w)) + clear, y, W, y);
    });
    return lines;
  }

  // =====================================================================
  //  Create PDF layout
  // =====================================================================
  // images: [{w, h}] in pixels.
  // S: { W, H, margin, gap, mode: "equal"|"fixed", cols, rows, cell:{w,h}, allowTurn,
  //      fit, autoRotate, order, copies, fillPage, marksOn, markGap }
  function buildCreateLayout(images, S) {
    const cells = S.mode === "fixed"
      ? fixedCells(S.W, S.H, S.margin, S.gap, S.cell.w, S.cell.h, { cols: S.cols, rows: S.rows, allowTurn: S.allowTurn })
      : equalCells(S.W, S.H, S.margin, S.gap, S.cols, S.rows);
    if (!cells) {
      return { error: S.mode === "fixed"
        ? "That image size does not fit on this sheet. Use a smaller size, a smaller margin or bigger paper."
        : "Margin and gap leave no room for images. Reduce them." };
    }
    if (S.order === "column") cells.sort((a, b) => a.c - b.c || a.r - b.r);

    const perPage = cells.length;
    const repeat = S.fillPage ? perPage : S.copies;
    if (images.length * repeat > MAX_PLACEMENTS) {
      return { error: `That is ${images.length * repeat} images on paper. Please use ${MAX_PLACEMENTS} or fewer per PDF.` };
    }
    const seq = [];
    images.forEach((_, i) => { for (let k = 0; k < repeat; k++) seq.push(i); });

    const pages = [];
    const pageCount = Math.max(1, Math.ceil(seq.length / perPage));
    for (let p = 0; p < pageCount; p++) {
      const items = [], empty = [];
      for (let j = 0; j < perPage; j++) {
        const i = seq[p * perPage + j];
        if (i === undefined) { empty.push(cells[j]); continue; }
        items.push({ image: i, ...placeImage(cells[j], images[i].w, images[i].h, S) });
      }
      const marks = S.marksOn
        ? getMarks(seq.length ? items.map((it) => it.trim) : cells, { W: S.W, H: S.H, gap: S.markGap })
        : [];
      pages.push({ items, empty, marks, labels: [] });
    }
    return { pages, perPage, total: seq.length, turned: !!cells[0].turned };
  }

  // =====================================================================
  //  Split (poster) layout
  // =====================================================================
  // Cut one side of the poster into panels. Neighbours share `overlap`.
  function splitAxis(total, panel, overlap) {
    const step = panel - overlap;
    const n = Math.max(1, Math.ceil((total - overlap - 0.1) / step));
    const parts = [];
    for (let i = 0; i < n; i++) parts.push({ start: i * step, len: Math.min(panel, total - i * step) });
    return parts;
  }

  const posterLength = (n, panel, overlap) => n * panel - (n - 1) * overlap;

  // Shape mismatch (crop or white border) weighed against the number of pieces.
  const gridScore = (shapeErr, pieces) => shapeErr + 0.02 * pieces;

  // Best grid of 2+ panels for a picture of this shape.
  function suggestGrid(aspect, tw, th, overlap) {
    let best = null;
    for (let cols = 1; cols <= 6; cols++) {
      for (let rows = 1; rows <= 6; rows++) {
        if (cols * rows < 2) continue;
        const shape = posterLength(cols, tw, overlap) / posterLength(rows, th, overlap);
        const score = gridScore(Math.abs(Math.log(shape / aspect)), cols * rows);
        if (!best || score < best.score) best = { cols, rows, score };
      }
    }
    return { cols: best.cols, rows: best.rows };
  }

  // Plan one poster.
  // img: {w, h, dpi}.  p: {cols, rows, width, height} (points / counts, 0 = automatic)
  // S: { sizeMode: "panels"|"size"|"actual", panel: {w, h}, orient: "auto"|"portrait"|"landscape", overlap, fit }
  function planPoster(img, p, S) {
    const aspect = img.w / img.h;
    const short = Math.min(S.panel.w, S.panel.h), long = Math.max(S.panel.w, S.panel.h);
    if (S.overlap >= short / 2) return { error: "The overlap is too big for this panel size." };

    let panels;
    if (S.panel.asIs) panels = [[S.panel.w, S.panel.h]];
    else if (S.orient === "portrait") panels = [[short, long]];
    else if (S.orient === "landscape") panels = [[long, short]];
    else panels = [[short, long], [long, short]];

    const options = panels.map(([tw, th]) => {
      let PW, PH, grid = null;
      if (S.sizeMode === "panels") {
        const auto = suggestGrid(aspect, tw, th, S.overlap);
        let cols = p.cols, rows = p.rows;
        // one side typed, the other follows the picture's shape
        if (cols && !rows) rows = Math.max(1, Math.round((posterLength(cols, tw, S.overlap) / aspect - S.overlap) / (th - S.overlap)));
        if (rows && !cols) cols = Math.max(1, Math.round((posterLength(rows, th, S.overlap) * aspect - S.overlap) / (tw - S.overlap)));
        grid = { cols: cols || auto.cols, rows: rows || auto.rows };
        PW = posterLength(grid.cols, tw, S.overlap);
        PH = posterLength(grid.rows, th, S.overlap);
      } else if (S.sizeMode === "size" && (p.width || p.height)) {
        PW = p.width || p.height * aspect;
        PH = p.height || p.width / aspect;
      } else {
        const dpi = img.dpi || 300;
        PW = (img.w / dpi) * PT;
        PH = (img.h / dpi) * PT;
      }
      if (splitAxis(PW, tw, S.overlap).length * splitAxis(PH, th, S.overlap).length > MAX_PLACEMENTS) return null;
      const xs = splitAxis(PW, tw, S.overlap), ys = splitAxis(PH, th, S.overlap);
      const shapeErr = Math.abs(Math.log(PW / PH / aspect));
      return { PW, PH, tw, th, xs, ys, grid, shapeErr, count: xs.length * ys.length };
    }).filter(Boolean);

    if (!options.length) return { error: "This poster needs too many panels. Make it smaller." };
    // panel mode: best shape for the number of pieces; other modes: fewest pieces
    const score = (o) => (S.sizeMode === "panels" ? gridScore(o.shapeErr, o.count) : o.count);
    options.sort((a, b) => score(a) - score(b));
    const plan = options[0];

    const scale = S.fit === "fill"
      ? Math.max(plan.PW / img.w, plan.PH / img.h)
      : Math.min(plan.PW / img.w, plan.PH / img.h);
    const w = img.w * scale, h = img.h * scale;
    plan.scale = scale;
    plan.picture = { x: (plan.PW - w) / 2, y: (plan.PH - h) / 2, w, h };
    plan.dpi = PT / scale;
    return plan;
  }

  // One panel of a poster, placed in one slot on the sheet.
  // Every panel uses the same picture rectangle and scale, only shifted, so joins line up exactly.
  function placePanel(plan, col, row, slot, bleed) {
    const tx = plan.xs[col].start, tw = plan.xs[col].len;
    const ty = plan.ys[row].start, th = plan.ys[row].len;
    // lay the panel on its side if that is how it fits the slot
    const fitsFlat = tw <= slot.w + EPS && th <= slot.h + EPS;
    const fitsTurned = th <= slot.w + EPS && tw <= slot.h + EPS;
    const preferTurned = Math.abs(plan.tw - plan.th) > EPS && (plan.tw > plan.th) !== (slot.w > slot.h);
    const turned = preferTurned ? fitsTurned : !fitsFlat;
    // panel coordinates -> sheet coordinates (turned = 90° clockwise)
    const map = (x, y, w, h) => turned
      ? { x: slot.x + th - y - h, y: slot.y + x, w: h, h: w }
      : { x: slot.x + x, y: slot.y + y, w, h };
    const pic = plan.picture;
    return {
      rot: turned,
      scale: plan.scale,
      draw: map(pic.x - tx, pic.y - ty, pic.w, pic.h),
      clip: map(-bleed, -bleed, tw + 2 * bleed, th + 2 * bleed),
      trim: map(0, 0, tw, th),
    };
  }

  // posters: [{w, h, dpi, name, cols, rows, width, height, copies}]
  // S: { W, H, margin, gap, bleed, panelKey, panelCustom:{w,h}, orient, overlap, sizeMode, fit,
  //      marksOn, markGap, labels, newSheet }
  function buildSplitLayout(posters, S) {
    const gap = Math.max(S.gap, 2 * S.bleed);
    const aw = S.W - 2 * S.margin, ah = S.H - 2 * S.margin;
    let panel;
    if (S.panelKey === "full") panel = { w: aw, h: ah };
    else if (S.panelKey === "half") panel = aw >= ah ? { w: (aw - gap) / 2, h: ah } : { w: aw, h: (ah - gap) / 2 };   // halve the long side
    else if (S.panelKey === "custom") panel = { w: S.panelCustom.w, h: S.panelCustom.h, asIs: true };
    else {
      const p = PANELS[S.panelKey] || PANELS.a4;
      panel = { w: p[0] * MM, h: p[1] * MM };
    }
    if (panel.w < PT || panel.h < PT) return { error: "The margin leaves no room for panels. Reduce it." };

    // full / half panels may be turned to the other way round: they still fit as a turned slot
    const slots = fixedCells(S.W, S.H, S.margin, gap, panel.w, panel.h, { allowTurn: true });
    if (!slots) {
      return { error: "This panel size does not fit on the sheet with this margin. Pick a smaller panel, a smaller margin, bigger paper, or “Full sheet”." };
    }

    const plans = [], queue = [], breaks = new Set();
    let total = 0;
    for (let i = 0; i < posters.length; i++) {
      const poster = posters[i];
      const plan = planPoster(poster, poster, { ...S, panel });
      plans.push(plan);
      if (plan.error) return { error: `${poster.name || "Image " + (i + 1)}: ${plan.error}`, plans };
      const copies = Math.round(clamp(poster.copies, 1, 50, 1));
      total += plan.count * copies;
      if (total > MAX_PLACEMENTS) return { error: `More than ${MAX_PLACEMENTS} panels. Use fewer copies or smaller posters.`, plans };
      for (let k = 0; k < copies; k++) {
        if (S.newSheet) breaks.add(queue.length);
        plan.ys.forEach((_, row) => plan.xs.forEach((_, col) => queue.push({ image: i, col, row })));
      }
    }

    const pages = [];
    let q = 0;
    do {
      const items = [], labels = [], empty = [];
      for (let s = 0; s < slots.length; s++) {
        if (q >= queue.length || (s > 0 && breaks.has(q))) { empty.push(slots[s]); continue; }
        const t = queue[q++];
        const place = placePanel(plans[t.image], t.col, t.row, slots[s], S.bleed);
        items.push({ ...t, slot: s, sheet: pages.length, ...place });
        if (S.labels) {
          // in the waste strip under the piece, only when there is room for it
          const below = place.trim.y + place.trim.h + S.bleed;
          const last = slots[s].y + slots[s].h >= Math.max(...slots.map((c) => c.y + c.h)) - EPS;
          const room = last ? S.H - below : gap - 2 * S.bleed;
          if (room >= 7) {
            labels.push({ x: place.trim.x + Math.min(12, place.trim.w / 4), y: below + 6,
              text: `Poster ${t.image + 1}  row ${t.row + 1}  column ${t.col + 1}` });
          }
        }
      }
      const marks = S.marksOn
        ? getMarks(items.length ? items.map((it) => it.trim) : slots, { W: S.W, H: S.H, gap: S.markGap, pad: S.bleed })
        : [];
      pages.push({ items, empty, marks, labels });
    } while (q < queue.length);

    return { pages, plans, perPage: slots.length, total, panel, gap };
  }

  // Lays the posters on paper of size {short, long}. dir: "landscape" | "portrait" | "auto"
  // (auto = the direction that needs fewer sheets, landscape when equal). The result has W and H.
  function splitOnPaper(posters, paper, dir, S) {
    const run = (landscape) => {
      const W = landscape ? paper.long : paper.short, H = landscape ? paper.short : paper.long;
      return { ...buildSplitLayout(posters, { ...S, W, H }), W, H };
    };
    if (dir !== "auto") return run(dir !== "portrait");
    const a = run(true), b = run(false);
    if (a.error) return b.error ? a : b;
    if (b.error) return a;
    return b.pages.length < a.pages.length || (b.pages.length === a.pages.length && b.perPage > a.perPage) ? b : a;
  }

  // =====================================================================
  //  Reading image headers
  // =====================================================================
  // EXIF orientation and print resolution (JPEG), print resolution (PNG)
  function readImageInfo(b) {
    const info = { orientation: 1, dpi: 0 };
    try {
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      if (b[0] === 0xff && b[1] === 0xd8) {
        let p = 2;
        while (p + 4 < b.length && b[p] === 0xff) {
          const m = b[p + 1];
          const len = dv.getUint16(p + 2);
          if (m === 0xe0 && dv.getUint32(p + 4) === 0x4a464946) {          // JFIF
            const unit = b[p + 11], x = dv.getUint16(p + 12);
            if (!info.dpi && x > 1 && (unit === 1 || unit === 2)) info.dpi = unit === 1 ? x : x * 2.54;
          } else if (m === 0xe1 && dv.getUint32(p + 4) === 0x45786966) {   // Exif
            const t = p + 10;
            const le = b[t] === 0x49;
            const ifd = t + dv.getUint32(t + 4, le);
            let res = 0, unit = 2;
            for (let i = 0, n = dv.getUint16(ifd, le); i < n; i++) {
              const e = ifd + 2 + i * 12;
              const tag = dv.getUint16(e, le);
              if (tag === 0x0112) info.orientation = dv.getUint16(e + 8, le);
              else if (tag === 0x0128) unit = dv.getUint16(e + 8, le);
              else if (tag === 0x011a) {
                const at = t + dv.getUint32(e + 8, le);
                res = dv.getUint32(at, le) / (dv.getUint32(at + 4, le) || 1);
              }
            }
            if (res > 1) info.dpi = unit === 3 ? res * 2.54 : res;
          } else if (m === 0xda) break;
          p += 2 + len;
        }
      } else if (b[0] === 137 && b[1] === 80) {
        for (let pos = 8; pos + 12 <= b.length;) {
          const len = dv.getUint32(pos), type = dv.getUint32(pos + 4);
          if (type === 0x70485973 && b[pos + 16] === 1) info.dpi = dv.getUint32(pos + 8) * 0.0254;  // pHYs
          if (type === 0x49444154) break;                                                       // IDAT
          pos += 12 + len;
        }
      }
    } catch (e) { /* damaged header: keep the defaults */ }
    info.dpi = Math.round(info.dpi * 10) / 10;
    return info;
  }

  // PNG chunks, so the original pixel data can be reused as-is. null = use the pixel path.
  function parsePng(b) {
    try {
      const sig = [137, 80, 78, 71, 13, 10, 26, 10];
      for (let i = 0; i < 8; i++) if (b[i] !== sig[i]) return null;
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      let pos = 8, ihdr = null, plte = null, trns = false;
      const idat = [];
      while (pos + 8 <= b.length) {
        const len = dv.getUint32(pos);
        const type = String.fromCharCode(b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]);
        const data = b.subarray(pos + 8, pos + 8 + len);
        if (type === "IHDR") ihdr = { w: dv.getUint32(pos + 8), h: dv.getUint32(pos + 12), depth: data[8], ctype: data[9], interlace: data[12] };
        else if (type === "PLTE") plte = data;
        else if (type === "tRNS") trns = true;
        else if (type === "IDAT") idat.push(data);
        else if (type === "IEND") break;
        pos += 12 + len;
      }
      if (!ihdr || !idat.length || ihdr.interlace !== 0 || trns) return null;
      const { ctype, depth } = ihdr;
      const ok =
        (ctype === 0 && [1, 2, 4, 8, 16].includes(depth)) ||
        (ctype === 2 && (depth === 8 || depth === 16)) ||
        (ctype === 3 && plte && plte.length >= 3);
      if (!ok) return null;                       // alpha / interlaced
      let total = 0;
      idat.forEach((d) => (total += d.length));
      const stream = new Uint8Array(total);
      let off = 0;
      idat.forEach((d) => { stream.set(d, off); off += d.length; });
      return { ...ihdr, plte, stream };
    } catch (e) {
      return null;
    }
  }

  const Core = {
    PT, MM, UNITS, SHEETS, PANELS, MAX_PLACEMENTS,
    fmt, clamp, sheetSize, equalCells, fixedCells, placeImage, getMarks, buildCreateLayout,
    splitAxis, suggestGrid, planPoster, placePanel, buildSplitLayout, splitOnPaper, readImageInfo, parsePng,
  };
  if (typeof module === "object" && module.exports) module.exports = Core;
  else root.Core = Core;
})(this);
