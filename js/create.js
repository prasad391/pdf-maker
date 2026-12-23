"use strict";
// =====================================================================
//  "Create PDF": many images on each sheet
// =====================================================================
(() => {
  const { PT, MM, UNITS, fmt, clamp, sheetSize, buildCreateLayout } = Core;
  const { $ } = UI;

  // [columns, rows] for the equal-split choices
  const GRIDS = [
    [1, 1], [1, 2], [2, 1], [1, 3], [3, 1], [2, 2], [1, 4], [4, 1],
    [2, 3], [3, 2], [2, 4], [4, 2], [3, 3], [3, 4], [4, 3],
  ];
  const layoutSel = $("cLayout");
  GRIDS.forEach(([c, r]) => layoutSel.add(new Option(`${c * r} per page – ${c} × ${r}`, `${c}x${r}`, false, c === 2 && r === 2)));
  layoutSel.add(new Option("25 per page – Polaroid cards 5.4 × 8.6 cm", "card5x5"));
  layoutSel.add(new Option("Square 14 × 14 mm (as many as fit)", "sq14"));
  layoutSel.add(new Option("Custom image size…", "custom"));

  const store = UI.imageStore($("cStatus"), () => schedule());

  // Exact-size layouts start on "Fill" so every print is exactly that size.
  // Grids start on "Fit" so nothing is cropped. Each remembers your own choice.
  const isExact = (v) => v === "custom" || v === "sq14" || v === "card5x5";
  const fitFor = { exact: "fill", grid: "fit" };
  let kind = isExact(layoutSel.value) ? "exact" : "grid";
  layoutSel.addEventListener("input", () => {
    const next = isExact(layoutSel.value) ? "exact" : "grid";
    if (next === kind) return;
    fitFor[kind] = $("cFit").value;
    $("cFit").value = fitFor[next];
    kind = next;
  });

  // what really comes out of the printer, in mm
  const mm = (pt) => fmt(+(pt / MM).toFixed(1));
  const printed = (it) => `${mm(it.trim.w)} × ${mm(it.trim.h)} mm`;
  function sizeText(S, layout, images) {
    const items = layout.pages.flatMap((p) => p.items);
    if (S.mode !== "fixed") {
      const cell = layout.pages[0].items[0]?.clip || layout.pages[0].empty[0];
      return `Space for each image: ${mm(cell.w)} × ${mm(cell.h)} mm. Hover over an image to see its printed size.`;
    }
    const size = `${mm(S.cell.w)} × ${mm(S.cell.h)} mm`;
    const short = Math.min(S.cell.w, S.cell.h), long = Math.max(S.cell.w, S.cell.h);
    const smaller = items.some((it) => Math.min(it.trim.w, it.trim.h) < short - 0.5 || Math.max(it.trim.w, it.trim.h) < long - 0.5);
    if (smaller) return `Some pictures print smaller than ${size} because their shape differs. Choose Image fit “Fill” for the exact size.`;
    return images.length ? `Every image prints exactly ${size}.` : `Each image will be ${size}.`;
  }

  const view = UI.preview("c");
  function readSettings() {
    const sheet = sheetSize($("cSheet").value, { w: $("cSheetW").value, h: $("cSheetH").value, unit: $("cSheetUnit").value });
    const landscape = $("cOrient").value === "landscape";
    const layout = layoutSel.value;
    const unit = UNITS[$("cImgUnit").value];
    const S = {
      tag: sheet.tag,
      W: landscape ? sheet.long : sheet.short,
      H: landscape ? sheet.short : sheet.long,
      margin: clamp($("cMargin").value, 0, 50, 12) * MM,
      gap: clamp($("cGap").value, 0, 25, 2) * MM,
      fit: $("cFit").value,
      order: $("cOrder").value,
      autoRotate: $("cRotate").checked,
      copies: Math.round(clamp($("cCopies").value, 1, 500, 1)),
      fillPage: $("cFillPage").checked,
      marksOn: $("cMarks").checked,
      markGap: clamp($("cMarkGap").value, 0, 6, 0.5) * MM,
    };
    if (layout === "custom") {
      const side = (id, def) => clamp($(id).value, (10 * MM) / unit, (1500 * MM) / unit, def / unit) * unit;
      Object.assign(S, { mode: "fixed", allowTurn: true, cell: { w: side("cImgW", 54 * MM), h: side("cImgH", 86 * MM) } });
    } else if (layout === "sq14") {
      Object.assign(S, { mode: "fixed", cell: { w: 14 * MM, h: 14 * MM } });
    } else if (layout === "card5x5") {
      Object.assign(S, { mode: "fixed", cols: 5, rows: 5, cell: { w: 54 * MM, h: 86 * MM } });
    } else {
      const [cols, rows] = layout.split("x").map(Number);
      Object.assign(S, { mode: "equal", cols, rows });
    }
    return S;
  }

  let frame = 0;
  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(render);
  }

  function render() {
    $("cSheetCustom").hidden = $("cSheet").value !== "custom";
    $("cImgCustom").hidden = layoutSel.value !== "custom";
    $("cQualityCustom").hidden = $("cQuality").value !== "custom";
    $("cCopies").disabled = $("cFillPage").checked || UI.isBusy();

    const S = readSettings();
    const images = store.ready();
    const layout = buildCreateLayout(images, S);
    const ok = !layout.error;
    $("cError").textContent = layout.error || "";
    $("cMake").disabled = !ok || !images.length || store.pending > 0;
    $("cClear").hidden = !store.items.length;
    $("cInfo").textContent = store.pending
      ? `Loading ${store.pending} image${store.pending > 1 ? "s" : ""}…`
      : images.length ? `${images.length} image${images.length > 1 ? "s" : ""} ready.${UI.brokenNote(store)}`
      : store.broken().length ? UI.brokenNote(store).trim() : "No images yet";

    view.show(ok ? layout : null, S.W, S.H, images.map((i) => i.url), (it) => `${images[it.image].name} – ${printed(it)}`);
    $("cSize").textContent = ok ? sizeText(S, layout, images) : "";

    $("cSummary").textContent = ok
      ? `${images.length ? `${layout.pages.length} sheet${layout.pages.length > 1 ? "s" : ""} · ` : ""}${layout.perPage} per sheet`
        + (layout.turned ? " (turned to fit more)" : "")
      : "";
    let minDpi = Infinity;
    if (ok) layout.pages.forEach((p) => p.items.forEach((it) => (minDpi = Math.min(minDpi, PT / it.scale))));
    $("cDpi").textContent = Number.isFinite(minDpi)
      ? `Lowest image resolution at this layout: about ${Math.round(minDpi)} DPI${minDpi < 150 ? " (low for print)" : ""}.` : "";
  }

  // show the values that are really used once you leave a number box
  $("cView").addEventListener("change", (e) => {
    const x = e.target;
    if (x.type === "number" && x.min !== "") {
      x.value = fmt(clamp(x.value, +x.min, +x.max, +x.defaultValue));
    }
    schedule();
  });
  $("cView").addEventListener("input", (e) => { if (e.target.type !== "file") schedule(); });

  // keep the same physical size when the unit is changed
  let imgUnit = $("cImgUnit").value;
  $("cImgUnit").addEventListener("input", () => {
    const next = $("cImgUnit").value;
    for (const id of ["cImgW", "cImgH"]) $(id).value = fmt(($(id).value * UNITS[imgUnit]) / UNITS[next]);
    imgUnit = next;
  });
  let sheetUnit = $("cSheetUnit").value;
  $("cSheetUnit").addEventListener("input", () => {
    const next = $("cSheetUnit").value;
    for (const id of ["cSheetW", "cSheetH"]) $(id).value = fmt(($(id).value * UNITS[sheetUnit]) / UNITS[next]);
    sheetUnit = next;
  });

  $("cClear").addEventListener("click", () => store.clear());
  UI.bindPicker("c", store);
  UI.bindSlots($("cPages"), $("cFiles"));
  UI.bindBuild("c", () => {
    const S = readSettings();
    const images = store.ready();
    const layout = buildCreateLayout(images, S);
    if (layout.error || !images.length) return null;
    return {
      W: S.W, H: S.H, pages: layout.pages,
      files: images.map((i) => i.file),
      quality: UI.readQuality("c"),
      title: "Sheet Maker",
      fileName: `${UI.baseName(images[0].file)}_${S.tag}.pdf`,
    };
  });
  render();
})();
