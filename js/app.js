"use strict";
// Start screen / Create / Split switching. Works from file:// too.
(() => {
  const views = { "#create": "cView", "#split": "sView" };
  function route() {
    const id = views[location.hash] || "homeView";
    for (const v of ["homeView", "cView", "sView"]) document.getElementById(v).hidden = v !== id;
    document.getElementById("back").hidden = id === "homeView";
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", route);
  // a file dropped outside a drop zone must not replace the app
  for (const type of ["dragover", "drop"]) window.addEventListener(type, (e) => e.preventDefault());

  // sheet size choices are the same on both screens
  for (const id of ["cSheet", "sSheet"]) {
    const sel = document.getElementById(id);
    Object.entries(Core.SHEETS).forEach(([key, s]) => sel.add(new Option(s.label, key)));
    sel.add(new Option("Custom size…", "custom"));
  }
  if (typeof createImageBitmap !== "function") {
    document.getElementById("browserWarning").hidden = false;
  }
  route();
})();
