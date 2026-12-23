"use strict";
// =====================================================================
//  Turns a layout (pages of placed images) into a PDF.
//    Original quality: JPEG as-is, PNG pixel data as-is, others lossless.
//    Lower quality: shrunk to the chosen DPI and saved as JPEG.
//  Each image is stored once, however many times it is drawn.
// =====================================================================
const PdfMaker = (() => {
  const {
    PDFDocument, PDFName, PDFHexString, StandardFonts, cmyk,
    pushGraphicsState, popGraphicsState, concatTransformationMatrix,
    drawObject, rectangle, clip, endPath,
  } = PDFLib;
  const { PT, readImageInfo, parsePng } = Core;
  const MAX_CANVAS_PIXELS = 250e6;   // browsers cannot make canvases bigger than this
  const CANCELLED = "__cancelled__";
  const tick = () => new Promise((r) => setTimeout(r, 0));   // lets the page repaint

  async function deflate(u8) {
    const out = new Blob([u8]).stream().pipeThrough(new CompressionStream("deflate"));
    return new Uint8Array(await new Response(out).arrayBuffer());
  }

  function addImageObject(pdf, dict, bytes) {
    dict.Type = "XObject";
    dict.Subtype = "Image";
    dict.Length = bytes.length;
    return pdf.context.register(pdf.context.stream(bytes, dict));
  }

  function makeCanvas(w, h) {
    if (w * h > MAX_CANVAS_PIXELS) throw new Error("image is too large for this browser");
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("not enough memory for this image");
    ctx.fillStyle = "#fff";                       // transparent areas become white
    ctx.fillRect(0, 0, w, h);
    return { canvas, ctx };
  }

  async function embedAsJpeg(pdf, bmp, pixelScale, quality) {
    const w = Math.max(1, Math.round(bmp.width * pixelScale));
    const h = Math.max(1, Math.round(bmp.height * pixelScale));
    const { canvas, ctx } = makeCanvas(w, h);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", quality));
    canvas.width = canvas.height = 0;
    if (!blob) throw new Error("could not create the JPEG");
    const img = await pdf.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    await img.embed();
    return img.ref;
  }

  // Full-size pixel copy with no quality loss (transparent PNG, WEBP, GIF, BMP, rotated JPEG)
  async function embedAsPixels(pdf, bmp, warnings) {
    if (typeof CompressionStream !== "function") {
      warnings.add("This browser cannot compress losslessly, so some images were saved as 98% JPEG.");
      return embedAsJpeg(pdf, bmp, 1, 0.98);
    }
    const w = bmp.width, h = bmp.height;
    const { canvas, ctx } = makeCanvas(w, h);
    ctx.drawImage(bmp, 0, 0);
    const rgb = new Uint8Array(w * h * 3);
    const STRIP = 256;                            // read in strips to keep memory low
    for (let y0 = 0; y0 < h; y0 += STRIP) {
      const rows = Math.min(STRIP, h - y0);
      const d = ctx.getImageData(0, y0, w, rows).data;
      let j = y0 * w * 3;
      for (let i = 0; i < d.length; i += 4) { rgb[j++] = d[i]; rgb[j++] = d[i + 1]; rgb[j++] = d[i + 2]; }
    }
    canvas.width = canvas.height = 0;
    return addImageObject(pdf, {
      Width: w, Height: h, ColorSpace: "DeviceRGB", BitsPerComponent: 8, Filter: "FlateDecode",
    }, await deflate(rgb));
  }

  // Original JPEG / PNG data, untouched. Returns null when that is not possible.
  async function embedOriginal(pdf, bytes, bmp, allowPng) {
    try {
      if (bytes[0] === 0xff && bytes[1] === 0xd8) {
        if (readImageInfo(bytes).orientation !== 1) return null;
        const img = await pdf.embedJpg(bytes);
        if (img.width !== bmp.width || img.height !== bmp.height) return null;
        await img.embed();
        return img.ref;
      }
      if (!allowPng) return null;
      const png = parsePng(bytes);
      if (!png || png.w !== bmp.width || png.h !== bmp.height) return null;
      const n = png.ctype === 2 ? 3 : 1;
      let cs = png.ctype === 2 ? "DeviceRGB" : "DeviceGray";
      if (png.ctype === 3) {
        const hex = [...png.plte].map((v) => v.toString(16).padStart(2, "0")).join("");
        cs = [PDFName.of("Indexed"), PDFName.of("DeviceRGB"), Math.floor(png.plte.length / 3) - 1, PDFHexString.of(hex)];
      }
      return addImageObject(pdf, {
        Width: png.w, Height: png.h, ColorSpace: cs, BitsPerComponent: png.depth,
        Filter: "FlateDecode",
        DecodeParms: { Predictor: 15, Colors: n, BitsPerComponent: png.depth, Columns: png.w },
      }, png.stream);
    } catch (e) {
      return null;                                // fall back to the pixel path
    }
  }

  // maxScale = biggest "points per pixel" this file is printed at
  async function embedImage(pdf, file, maxScale, quality, warnings) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const bmp = await createImageBitmap(file);
    try {
      const lossy = quality.mode === "jpeg";
      // share of the original pixels needed for the chosen DPI (never enlarged)
      const pixelScale = lossy ? Math.min(1, (quality.dpi * maxScale) / PT) : 1;
      let ref = null;
      if (!lossy || pixelScale >= 1) ref = await embedOriginal(pdf, bytes, bmp, !lossy);
      if (!ref) ref = lossy
        ? await embedAsJpeg(pdf, bmp, pixelScale, quality.q)
        : await embedAsPixels(pdf, bmp, warnings);
      return ref;
    } finally {
      bmp.close();
    }
  }

  function drawPlacement(page, H, item, key) {
    const d = item.draw, c = item.clip;
    const X = d.x, Y = H - d.y - d.h;                 // bottom-left in PDF coordinates
    page.pushOperators(
      pushGraphicsState(),
      rectangle(c.x, H - c.y - c.h, c.w, c.h), clip(), endPath(),
      item.rot
        ? concatTransformationMatrix(0, -d.h, d.w, 0, X, Y + d.h)   // turned 90° clockwise
        : concatTransformationMatrix(d.w, 0, 0, d.h, X, Y),
      drawObject(key),
      popGraphicsState(),
    );
  }

  function drawMarks(page, H, marks) {
    for (const m of marks) {                          // single black ink, thin vector lines
      page.drawLine({
        start: { x: m.x1, y: H - m.y1 },
        end: { x: m.x2, y: H - m.y2 },
        thickness: 0.5,
        color: cmyk(0, 0, 0, 1),
      });
    }
  }

  const plain = (s) => s.replace(/[^\x20-\x7e]/g, "?");   // the built-in PDF font is basic latin only

  // One or more pages showing how the panels go together
  async function addGuide(pdf, W, H, guide, font) {
    const ink = cmyk(0, 0, 0, 1);
    const text = (page, s, x, y, size) => page.drawText(plain(s), { x, y: H - y, size, font, color: ink });
    const COLS = 3, ROWS = 2, pad = 24, top = 62;
    const bw = (W - pad * (COLS + 1)) / COLS, bh = (H - top - pad * ROWS) / ROWS;
    let page = null;
    for (let i = 0; i < guide.length; i++) {
      const g = guide[i], slot = i % (COLS * ROWS);
      if (slot === 0) {
        page = pdf.addPage([W, H]);
        text(page, "Assembly guide - each box shows the sheet number and position of that piece", pad, 36, 14);
      }
      const x0 = pad + (slot % COLS) * (bw + pad), y0 = top + Math.floor(slot / COLS) * (bh + pad);
      const s = Math.min(bw / g.plan.PW, (bh - 34) / g.plan.PH);
      const ox = x0 + (bw - g.plan.PW * s) / 2, oy = y0 + 18;
      text(page, `Poster ${i + 1}: ${g.name}`.slice(0, 55), x0, y0 + 8, 10);
      text(page, g.sizeText, x0, oy + g.plan.PH * s + 12, 8);

      if (g.thumb) {
        const thumb = await pdf.embedJpg(await g.thumb.arrayBuffer());
        const pic = g.plan.picture;
        page.pushOperators(pushGraphicsState(),
          rectangle(ox, H - oy - g.plan.PH * s, g.plan.PW * s, g.plan.PH * s), clip(), endPath());
        page.drawImage(thumb, { x: ox + pic.x * s, y: H - oy - (pic.y + pic.h) * s, width: pic.w * s, height: pic.h * s });
        page.pushOperators(popGraphicsState());
      }
      g.cells.forEach((c) => {
        const tx = g.plan.xs[c.col], ty = g.plan.ys[c.row];
        const x = ox + tx.start * s, y = oy + ty.start * s, w = tx.len * s, h = ty.len * s;
        page.drawRectangle({ x, y: H - y - h, width: w, height: h, borderWidth: 0.7, borderColor: ink });
        const label = `S${c.sheet + 1}-${c.slot + 1}`;
        const size = Math.max(4, Math.min(11, w / 4, h / 2));
        const lw = font.widthOfTextAtSize(label, size);
        page.drawRectangle({ x: x + (w - lw) / 2 - 2, y: H - y - (h + size) / 2 - 2, width: lw + 4, height: size + 3, color: cmyk(0, 0, 0, 0) });
        text(page, label, x + (w - lw) / 2, y + h / 2 + size * 0.35, size);
      });
    }
  }

  // job: { W, H, pages, files: [File], quality, title, guide, onProgress(msg, percent), isCancelled() }
  async function build(job) {
    const { W, H, pages, files } = job;
    const stop = () => { if (job.isCancelled()) throw new Error(CANCELLED); };
    const pdf = await PDFDocument.create({ updateMetadata: false });
    pdf.setTitle(job.title);
    pdf.setCreator("Sheet Maker");
    // ask the print dialog NOT to scale the page (keeps the sheet size exact)
    pdf.catalog.set(PDFName.of("ViewerPreferences"), pdf.context.obj({ PrintScaling: "None" }));
    const needsFont = job.guide || pages.some((p) => p.labels.length);
    const font = needsFont ? await pdf.embedFont(StandardFonts.Helvetica) : null;

    const maxScale = new Map();
    pages.forEach((p) => p.items.forEach((it) =>
      maxScale.set(it.image, Math.max(maxScale.get(it.image) || 0, it.scale))));

    const refs = new Map(), failed = new Map(), warnings = new Set();
    let done = 0;
    for (const [i, scale] of maxScale) {
      stop();
      job.onProgress(`Processing image ${++done} of ${maxScale.size}…`, (done / maxScale.size) * 80);
      await tick();
      try {
        refs.set(i, await embedImage(pdf, files[i], scale, job.quality, warnings));
      } catch (e) {
        console.error(files[i].name, e);
        failed.set(i, `${files[i].name} (${(e && e.message) || "unreadable"})`);
      }
    }
    if (maxScale.size && failed.size === maxScale.size) throw new Error("none of the images could be read");

    for (let n = 0; n < pages.length; n++) {
      stop();
      job.onProgress(`Building page ${n + 1} of ${pages.length}…`, 80 + ((n + 1) / pages.length) * 15);
      if (n % 10 === 0) await tick();
      const page = pdf.addPage([W, H]);
      const keys = new Map();
      for (const item of pages[n].items) {
        const ref = refs.get(item.image);
        if (!ref) continue;
        if (!keys.has(item.image)) {
          const key = PDFName.of("Im" + item.image);
          page.node.setXObject(key, ref);
          keys.set(item.image, key);
        }
        drawPlacement(page, H, item, keys.get(item.image));
      }
      drawMarks(page, H, pages[n].marks);
      for (const l of pages[n].labels) {
        page.drawText(plain(l.text), { x: l.x, y: H - l.y, size: 6, font, color: cmyk(0, 0, 0, 1) });
      }
    }
    if (job.guide) await addGuide(pdf, W, H, job.guide, font);

    stop();
    job.onProgress("Saving PDF…", 98);
    await tick();
    const bytes = await pdf.save();
    return { bytes, pageCount: pdf.getPageCount(), failed: [...failed.values()], warnings: [...warnings] };
  }

  return { build, CANCELLED };
})();
