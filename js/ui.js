"use strict";
// =====================================================================
//  Shared page behaviour: picking images, previews, building, downloading
// =====================================================================
const UI = (() => {
  const { PT, readImageInfo } = Core;
  const THUMB_SIZE = 640;           // preview only (never used for the printed pages)
  const MAX_PREVIEW_PAGES = 40;     // keeps the preview fast on big jobs
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const isImage = (f) => /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name) && !f.name.startsWith(".");
  const pathOf = (f) => f.webkitRelativePath || f.name;
  let busy = false;

  async function loadItem(item) {
    let bmp = null;
    try {
      const head = new Uint8Array(await item.file.slice(0, 262144).arrayBuffer());
      item.dpi = readImageInfo(head).dpi;
      bmp = await createImageBitmap(item.file);
      item.w = bmp.width;
      item.h = bmp.height;
      const scale = Math.min(1, THUMB_SIZE / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(bmp.width * scale));
      c.height = Math.max(1, Math.round(bmp.height * scale));
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      item.thumb = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
      item.url = URL.createObjectURL(item.thumb);
      c.width = c.height = 0;
    } catch (e) {
      item.error = true;
    } finally {
      if (bmp) bmp.close();
    }
  }

  // A growing list of pictures. onChange is called whenever it changes.
  function imageStore(statusEl, onChange) {
    const store = {
      items: [],
      pending: 0,
      ready: () => store.items.filter((it) => it.url),
      broken: () => store.items.filter((it) => it.error),
      async add(fileList) {
        if (busy) return;
        const files = [...fileList].filter(isImage)
          .sort((a, b) => pathOf(a).localeCompare(pathOf(b), undefined, { numeric: true }));
        if (!files.length) {
          statusEl.textContent = "No images found. Use JPG, PNG, WEBP, GIF or BMP.";
          statusEl.className = "status error";
          return;
        }
        statusEl.textContent = "";
        statusEl.className = "status";
        const items = files.map((file) => ({ file, name: file.name }));
        store.items.push(...items);
        store.pending += items.length;
        onChange();
        for (const item of items) {
          if (!store.items.includes(item)) { store.pending--; continue; }   // removed meanwhile
          await loadItem(item);
          if (item.url && !store.items.includes(item)) URL.revokeObjectURL(item.url);
          store.pending--;
          onChange();
        }
      },
      remove(item) {
        store.items = store.items.filter((it) => it !== item);
        if (item.url) URL.revokeObjectURL(item.url);
        onChange();
      },
      clear() {
        store.items.forEach((it) => it.url && URL.revokeObjectURL(it.url));
        store.items = [];
        onChange();
      },
    };
    return store;
  }

  // drop zone + "choose images" + "choose folder"
  function bindPicker(prefix, store) {
    for (const id of [prefix + "Files", prefix + "Folder"]) {
      $(id).addEventListener("change", (e) => {
        const list = [...e.target.files];
        e.target.value = "";                       // the same file can be picked again
        if (list.length) store.add(list);
      });
    }
    for (const zone of [$(prefix + "Drop"), $(prefix + "Pages")]) {
      zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
      zone.addEventListener("dragleave", () => zone.classList.remove("over"));
      zone.addEventListener("drop", (e) => {
        e.preventDefault();
        zone.classList.remove("over");
        store.add(e.dataTransfer.files);
      });
    }
  }

  // ---------- Preview ----------
  function itemSvg(it, url) {
    const d = it.draw, c = it.clip;
    const cx = d.x + d.w / 2, cy = d.y + d.h / 2;
    const img = it.rot
      ? `<image href="${url}" x="${cx - d.h / 2}" y="${cy - d.w / 2}" width="${d.h}" height="${d.w}" transform="rotate(90 ${cx} ${cy})" preserveAspectRatio="none"/>`
      : `<image href="${url}" x="${d.x}" y="${d.y}" width="${d.w}" height="${d.h}" preserveAspectRatio="none"/>`;
    // nested svg clips anything outside the piece
    return `<svg x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" viewBox="${c.x} ${c.y} ${c.w} ${c.h}">${img}</svg>`;
  }

  function sheetSvg(page, p, W, H, urls, names) {
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sheet ${p + 1}"><rect class="sheet" width="${W}" height="${H}"/>`;
    for (const it of page.items) {
      svg += `<g><title>${esc(names(it))}</title>${itemSvg(it, urls[it.image])}</g>`;
    }
    for (const s of page.empty) {
      const size = Math.min(s.w, s.h);
      svg += `<g class="slot" data-add="1" tabindex="0" role="button" aria-label="Add image to this empty space">`
        + `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}"/>`
        + `<text x="${s.x + s.w / 2}" y="${s.y + s.h / 2}" font-size="${size * 0.3}">+</text>`
        + (size > PT ? `<text x="${s.x + s.w / 2}" y="${s.y + s.h / 2 + size * 0.22}" font-size="${size * 0.09}">Add image</text>` : "")
        + `</g>`;
    }
    for (const it of page.items) {                 // show the real cut edge when extra picture is printed
      const t = it.trim, c = it.clip;
      if (c.w > t.w + 0.1) svg += `<rect class="trim" x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}"/>`;
    }
    for (const m of page.marks) svg += `<line class="mark" x1="${m.x1}" y1="${m.y1}" x2="${m.x2}" y2="${m.y2}"/>`;
    for (const l of page.labels) svg += `<text class="tag" x="${l.x}" y="${l.y}" font-size="6">${esc(l.text)}</text>`;
    return svg + "</svg>";
  }

  // The big preview: one sheet fitted to the screen (with zoom), or all sheets as a grid
  function preview(prefix) {
    const box = $(prefix + "Pages"), tools = $(prefix + "Tools"), note = $(prefix + "Note");
    const ZOOMS = [1, 1.5, 2, 3, 4, 6];
    let data = null, view = "one", page = 0, zoom = 0;

    function draw() {
      const pages = data ? data.layout.pages : [];
      page = Math.max(0, Math.min(page, pages.length - 1));
      const left = box.scrollLeft, top = box.scrollTop;
      const sheet = (p) => sheetSvg(pages[p], p, data.W, data.H, data.urls, data.names);
      let text = "";
      if (!data) box.innerHTML = `<p class="blank">Nothing to show. Check the message below the options.</p>`;
      else if (view === "one") {
        box.innerHTML = `<div class="single" style="width:${ZOOMS[zoom] * 100}%;height:${ZOOMS[zoom] * 100}%">${sheet(page)}</div>`;
        text = "Red lines are the cut marks.";
      } else {
        box.innerHTML = `<div class="grid">` + pages.slice(0, MAX_PREVIEW_PAGES).map((_, p) =>
          `<figure data-page="${p}">${sheet(p)}<figcaption>Sheet ${p + 1}</figcaption></figure>`).join("") + "</div>";
        text = pages.length > MAX_PREVIEW_PAGES
          ? `Showing the first ${MAX_PREVIEW_PAGES} of ${pages.length} sheets. Use “One sheet” to see the rest.`
          : "Click a sheet to see it large.";
      }
      box.scrollLeft = left;
      box.scrollTop = top;
      note.textContent = text;
      for (const b of tools.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", b.dataset.view === view);
      tools.querySelector(".nav").hidden = tools.querySelector(".zoom").hidden = view !== "one" || !data;
      tools.querySelector(".where").textContent = `Sheet ${page + 1} of ${pages.length}`;
      tools.querySelector(".pct").textContent = `${ZOOMS[zoom] * 100}%`;
      tools.querySelector('[data-step="-1"]').disabled = page <= 0;
      tools.querySelector('[data-step="1"]').disabled = page >= pages.length - 1;
      tools.querySelector('[data-zoom="-1"]').disabled = zoom <= 0;
      tools.querySelector('[data-zoom="1"]').disabled = zoom >= ZOOMS.length - 1;
    }

    tools.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.view) view = b.dataset.view;
      if (b.dataset.step) page += +b.dataset.step;
      if (b.dataset.zoom) zoom = Math.max(0, Math.min(ZOOMS.length - 1, zoom + +b.dataset.zoom));
      draw();
      if (b.dataset.zoom) {                            // stay centred on the sheet
        box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
        box.scrollTop = (box.scrollHeight - box.clientHeight) / 2;
      }
    });
    box.addEventListener("click", (e) => {
      const fig = e.target.closest("figure[data-page]");
      if (!fig || e.target.closest("[data-add]")) return;
      page = +fig.dataset.page;
      view = "one";
      draw();
    });
    box.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step || view !== "one" || zoom) return;     // when zoomed the arrows scroll
      e.preventDefault();
      page += step;
      draw();
    });

    return {
      show(layout, W, H, urls, names) {
        data = layout ? { layout, W, H, urls, names } : null;
        draw();
      },
    };
  }

  // empty spaces in the preview open the file picker
  function bindSlots(box, input) {
    const open = (e) => {
      if (busy || !e.target.closest("[data-add]")) return;
      if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      input.click();
    };
    box.addEventListener("click", open);
    box.addEventListener("keydown", open);
  }

  // ---------- Quality ----------
  const QUALITY = { high: [300, 95], medium: [200, 85], low: [100, 70] };
  function readQuality(prefix) {
    const v = $(prefix + "Quality").value;
    if (v === "original") return { mode: "original" };
    if (v === "custom") {
      return { mode: "jpeg", dpi: Core.clamp($(prefix + "QDpi").value, 50, 1200, 300), q: Core.clamp($(prefix + "QJpeg").value, 30, 100, 90) / 100 };
    }
    const [dpi, q] = QUALITY[v] || QUALITY.high;
    return { mode: "jpeg", dpi, q: q / 100 };
  }

  // ---------- Build and download ----------
  // getJob() returns a PdfMaker job (without progress hooks) plus .fileName, or null
  function bindBuild(prefix, getJob) {
    const view = $(prefix + "View");
    const make = $(prefix + "Make"), cancel = $(prefix + "Cancel"), bar = $(prefix + "Bar");
    const status = $(prefix + "Status"), again = $(prefix + "Again");
    let cancelRequested = false, url = null, name = "";

    const setStatus = (msg, error) => {
      status.textContent = msg;
      status.className = "status" + (error ? " error" : "");
    };
    const download = () => {
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
    };
    again.addEventListener("click", download);
    cancel.addEventListener("click", () => { cancelRequested = true; setStatus("Cancelling…"); });

    make.addEventListener("click", async () => {
      if (busy) return;
      const job = getJob();
      if (!job) return;
      busy = true;
      cancelRequested = false;
      const locked = [...view.querySelectorAll("input, select, .items button, .info button")].filter((x) => !x.disabled);
      locked.forEach((x) => (x.disabled = true));
      make.hidden = true;
      again.hidden = true;
      cancel.hidden = false;
      bar.hidden = false;
      bar.value = 0;
      try {
        const out = await PdfMaker.build({
          ...job,
          onProgress: (msg, pct) => { setStatus(msg); bar.value = pct; },
          isCancelled: () => cancelRequested,
        });
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(new Blob([out.bytes], { type: "application/pdf" }));
        name = job.fileName;
        download();
        bar.value = 100;
        let msg = `Done. ${out.pageCount} page${out.pageCount > 1 ? "s" : ""}, ${(out.bytes.length / 1048576).toFixed(1)} MB.`;
        if (out.warnings.length) msg += " " + out.warnings.join(" ");
        if (out.failed.length) msg += ` Could not use: ${out.failed.join(", ")}`;
        setStatus(msg, out.failed.length > 0);
        again.hidden = false;
      } catch (e) {
        if (e && e.message === PdfMaker.CANCELLED) setStatus("Cancelled. No PDF was created.");
        else {
          console.error(e);
          const memory = e instanceof RangeError || /memory/i.test((e && e.message) || "");
          setStatus("Something went wrong: " + ((e && e.message) || e)
            + (memory ? " Try a lower quality setting or fewer images per run." : ""), true);
        }
      } finally {
        busy = false;
        locked.forEach((x) => (x.disabled = false));
        make.hidden = false;
        cancel.hidden = true;
        bar.hidden = true;
      }
    });
  }

  // file name from the first picture (or its folder)
  function baseName(file) {
    const p = pathOf(file);
    const n = p.includes("/") ? p.split("/")[0] : p.replace(/\.[^.]+$/, "");
    return n.replace(/[^\p{L}\p{N}_.-]+/gu, "_") || "sheet";
  }

  function brokenNote(store) {
    const bad = store.broken();
    return bad.length ? ` Skipped (cannot be read): ${bad.map((b) => b.name).join(", ")}.` : "";
  }

  return {
    $, esc, imageStore, bindPicker, bindSlots, preview, readQuality, bindBuild,
    baseName, brokenNote, isBusy: () => busy,
  };
})();
