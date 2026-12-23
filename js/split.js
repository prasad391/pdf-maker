"use strict";
// =====================================================================
//  "Split PDF": cut big pictures into panels, printed on landscape sheets
// =====================================================================
(() => {
  const { MM, UNITS, fmt, clamp, sheetSize, splitOnPaper } = Core;
  const { $, esc } = UI;

  const store = UI.imageStore($("sStatus"), () => { renderList(); schedule(); });
  const unit = () => $("sUnit").value;
  const len = (pt) => fmt(+(pt / UNITS[unit()]).toFixed(1));

  function readSettings() {
    const sheet = sheetSize($("sSheet").value, { w: $("sSheetW").value, h: $("sSheetH").value, unit: $("sSheetUnit").value });
    const side = (id, def) => clamp($(id).value, 30, 1500, def) * MM;
    const overlapJoin = $("sJoin").value === "overlap";
    return {
      tag: sheet.tag,
      paper: sheet,
      paperDir: $("sPaperDir").value,
      margin: clamp($("sMargin").value, 0, 50, 6) * MM,
      gap: clamp($("sGap").value, 0, 30, 8) * MM,
      bleed: clamp($("sBleed").value, 0, 10, 0) * MM,
      overlap: overlapJoin ? clamp($("sOverlap").value, 1, 50, 10) * MM : 0,
      panelKey: $("sPanel").value,
      panelCustom: { w: side("sPanelW", 200), h: side("sPanelH", 250) },
      orient: $("sPanelOrient").value,
      sizeMode: $("sSizeMode").value,
      fit: $("sFit").value,
      marksOn: $("sMarks").checked,
      markGap: clamp($("sMarkGap").value, 0, 6, 0.5) * MM,
      labels: $("sLabels").checked,
      newSheet: $("sNewSheet").checked,
    };
  }

  // the pictures in the units the layout needs
  const posters = () => store.ready().map((it) => ({
    item: it, name: it.name, w: it.w, h: it.h, dpi: it.dpi,
    cols: it.cols || 0, rows: it.rows || 0,
    width: (it.width || 0) * UNITS[unit()], height: (it.height || 0) * UNITS[unit()],
    copies: it.copies || 1,
  }));

  const build = (list, S) => splitOnPaper(list, S.paper, S.paperDir, S);

  // ---------- List of pictures with their own poster size ----------
  function renderList() {
    const mode = $("sSizeMode").value;
    const field = (label, key, value, attrs) =>
      `<label><span>${label}</span><input type="number" data-key="${key}" value="${value || ""}" ${attrs}></label>`;
    $("sItems").innerHTML = store.items.map((it, i) => {
      let fields = "";
      if (mode === "panels") {
        fields = field("Columns", "cols", it.cols, 'min="1" max="20" step="1" placeholder="auto"')
          + field("Rows", "rows", it.rows, 'min="1" max="20" step="1" placeholder="auto"');
      } else if (mode === "size") {
        fields = field(`Width (${unit()})`, "width", it.width, 'min="0" step="any" placeholder="auto"')
          + field(`Height (${unit()})`, "height", it.height, 'min="0" step="any" placeholder="auto"');
      }
      fields += field("Copies", "copies", it.copies || 1, 'min="1" max="50" step="1"');
      return `<div class="item" data-i="${i}">
        <div class="item-head">
          ${it.url ? `<img src="${it.url}" alt="">` : `<div class="noimg"></div>`}
          <div><strong title="${esc(it.name)}">${esc(it.name)}</strong>
          <small>${it.error ? "Cannot be read – it will be skipped" : it.url ? `${it.w} × ${it.h} px${it.dpi ? `, ${Math.round(it.dpi)} DPI` : ""}` : "Loading…"}</small></div>
          <button type="button" class="remove" aria-label="Remove ${esc(it.name)}" title="Remove">×</button>
        </div>
        ${it.url ? `<div class="item-fields">${fields}</div><small class="item-result"></small>` : ""}
      </div>`;
    }).join("");
  }

  $("sItems").addEventListener("input", (e) => {
    const box = e.target.closest(".item"), key = e.target.dataset.key;
    if (!box || !key) return;
    const it = store.items[box.dataset.i];
    let v = parseFloat(e.target.value);
    if (!(v > 0)) v = 0;
    if (key === "cols" || key === "rows") v = Math.min(20, Math.round(v));
    if (key === "copies") v = Math.min(50, Math.round(v));
    it[key] = v;
    schedule();
  });
  $("sItems").addEventListener("change", (e) => {
    const box = e.target.closest(".item"), key = e.target.dataset.key;
    if (!box || !key) return;
    const v = store.items[box.dataset.i][key];
    e.target.value = v || (key === "copies" ? 1 : "");
  });
  $("sItems").addEventListener("click", (e) => {
    const btn = e.target.closest(".remove");
    if (btn && !UI.isBusy()) store.remove(store.items[btn.closest(".item").dataset.i]);
  });

  // ---------- Preview ----------
  const view = UI.preview("s");
  let frame = 0;
  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(render);
  }

  function render() {
    $("sSheetCustom").hidden = $("sSheet").value !== "custom";
    $("sPanelCustom").hidden = $("sPanel").value !== "custom";
    $("sPanelOrientField").hidden = $("sPanel").value === "custom";
    $("sOverlapField").hidden = $("sJoin").value !== "overlap";
    $("sUnitField").hidden = $("sSizeMode").value !== "size";
    $("sQualityCustom").hidden = $("sQuality").value !== "custom";

    const S = readSettings();
    const list = posters();
    const layout = build(list, S);
    const ok = !layout.error;
    $("sError").textContent = layout.error || "";
    $("sMake").disabled = !ok || !list.length || store.pending > 0;
    $("sClear").hidden = !store.items.length;
    $("sInfo").textContent = store.pending
      ? `Loading ${store.pending} image${store.pending > 1 ? "s" : ""}…`
      : list.length ? `${list.length} poster${list.length > 1 ? "s" : ""}.${UI.brokenNote(store)}`
      : store.broken().length ? UI.brokenNote(store).trim() : "No images yet";

    // what each poster will become
    document.querySelectorAll("#sItems .item").forEach((box) => {
      const it = store.items[box.dataset.i], out = box.querySelector(".item-result");
      if (!out) return;
      const n = list.findIndex((p) => p.item === it);
      const plan = layout.plans && layout.plans[n];
      if (!plan || plan.error) { out.textContent = plan ? plan.error : ""; return; }
      let text = `Poster ${n + 1}: ${len(plan.PW)} × ${len(plan.PH)} ${unit()}, ${plan.xs.length} × ${plan.ys.length} = ${plan.count} piece${plan.count > 1 ? "s" : ""}, ${Math.round(plan.dpi)} DPI`;
      if ($("sSizeMode").value === "actual" && !it.dpi) text += " (no DPI saved in the file, 300 assumed)";
      if (plan.shapeErr > 0.03) text += $("sFit").value === "fill" ? " – edges will be cropped" : " – white borders";
      if (plan.dpi < 100) text += " – low resolution, may look soft";
      out.textContent = text;
      out.classList.toggle("warn", plan.dpi < 100);
    });

    const show = ok ? layout : null;
    const mm = (pt) => fmt(+(pt / MM).toFixed(1));
    view.show(show, layout.W, layout.H, list.map((p) => p.item.url),
      (t) => `${list[t.image].name} – row ${t.row + 1}, column ${t.col + 1}, ${mm(t.trim.w)} × ${mm(t.trim.h)} mm`);
    $("sSize").textContent = ok
      ? `${list.length ? "Full" : "Each"} piece: ${mm(layout.panel.w)} × ${mm(layout.panel.h)} mm on ${layout.W > layout.H ? "landscape" : "portrait"} paper (${mm(layout.W)} × ${mm(layout.H)} mm).`
        + (S.bleed ? ` Bleed adds ${mm(S.bleed)} mm of extra picture around each piece: cut on the marks (dashed line).` : "")
      : "";
    const spare = ok && list.length ? layout.pages.reduce((n, p) => n + p.empty.length, 0) : 0;
    $("sSummary").textContent = !ok ? ""
      : list.length
        ? `${layout.pages.length} sheet${layout.pages.length > 1 ? "s" : ""} · ${layout.total} piece${layout.total > 1 ? "s" : ""} · ${layout.perPage} per sheet`
          + (spare ? ` · ${spare} empty space${spare > 1 ? "s" : ""} – click one to add another image` : "")
        : `${layout.perPage} piece${layout.perPage > 1 ? "s" : ""} fit on each sheet`;
  }

  $("sView").addEventListener("input", (e) => {
    if (e.target.type === "file" || e.target.closest(".items")) return;
    schedule();
  });
  $("sView").addEventListener("change", (e) => {
    const x = e.target;
    if (x.closest(".items") || x.type === "file") return;
    if (x.type === "number" && x.min !== "") x.value = fmt(clamp(x.value, +x.min, +x.max, +x.defaultValue));
    schedule();
  });
  $("sSizeMode").addEventListener("input", renderList);
  let lastUnit = unit();
  $("sUnit").addEventListener("input", () => {
    for (const it of store.items) {
      for (const k of ["width", "height"]) if (it[k]) it[k] = +((it[k] * UNITS[lastUnit]) / UNITS[unit()]).toFixed(2);
    }
    lastUnit = unit();
    renderList();
  });
  let sheetUnit = $("sSheetUnit").value;
  $("sSheetUnit").addEventListener("input", () => {
    const next = $("sSheetUnit").value;
    for (const id of ["sSheetW", "sSheetH"]) $(id).value = fmt(($(id).value * UNITS[sheetUnit]) / UNITS[next]);
    sheetUnit = next;
  });

  $("sClear").addEventListener("click", () => store.clear());
  UI.bindPicker("s", store);
  UI.bindSlots($("sPages"), $("sFiles"));
  UI.bindBuild("s", () => {
    const S = readSettings();
    const list = posters();
    const layout = build(list, S);
    if (layout.error || !list.length) return null;
    const placed = layout.pages.flatMap((p) => p.items);
    const guide = $("sGuide").checked ? list.map((p, i) => {
      const plan = layout.plans[i];
      return {
        name: p.name, plan, thumb: p.item.thumb,
        sizeText: `${len(plan.PW)} x ${len(plan.PH)} ${unit()}, ${plan.xs.length} x ${plan.ys.length} pieces`
          + (S.overlap ? `, overlap ${fmt(S.overlap / MM)} mm (glue right/lower piece on top)` : ", edges butt together"),
        // the first copy of every piece
        cells: placed.filter((t) => t.image === i).slice(0, plan.count),
      };
    }) : null;
    return {
      W: layout.W, H: layout.H, pages: layout.pages, guide,
      files: list.map((p) => p.item.file),
      quality: UI.readQuality("s"),
      title: "Sheet Maker – split poster",
      fileName: `${UI.baseName(list[0].item.file)}_split_${S.tag}.pdf`,
    };
  });
  render();
})();
