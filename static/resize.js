// Drag the edges between the panels to make them wider or narrower: the left panel (Lala) and, when the map or
// trading desk is open, the chat. Widths are remembered in this browser; double-click a handle to reset it.
(() => {
  const layout = document.querySelector(".layout");
  if (!layout) return;
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
  const LIMITS = { left: [220, 0.5], right: [300, 0.6] };   // [min px, max share of the window]
  const apply = (side, px) => {
    const name = side === "left" ? "--left-w" : "--right-w";
    if (px == null) layout.style.removeProperty(name); else layout.style.setProperty(name, `${Math.round(px)}px`);
    dispatchEvent(new Event("resize"));                     // the map and 3D views re-measure themselves
  };
  const clamp = (side, px) => Math.max(LIMITS[side][0], Math.min(innerWidth * LIMITS[side][1], px));
  for (const side of ["left", "right"]) {
    const saved = Number(store.get(`lala_panel_${side}`));
    if (saved) apply(side, clamp(side, saved));
  }
  // the handles sit in the gap between the panels (a panel that scrolls would clip anything on its edge)
  layout.style.position = "relative";
  const handles = [];
  const place = () => {
    const box = layout.getBoundingClientRect();
    for (const { h, panel, side } of handles) {
      const r = panel.getBoundingClientRect();
      const shown = r.width > 0 && getComputedStyle(panel).display !== "none";
      const other = side === "right" && document.body.classList.contains("stage-off");   // chat fills the rest
      h.style.display = shown && !other ? "" : "none";
      h.style.top = `${r.top - box.top + 12}px`;
      h.style.height = `${Math.max(0, r.height - 24)}px`;
      h.style.left = `${(side === "left" ? r.right + 8 : r.left - 8) - box.left - 7}px`;
    }
  };
  const handle = (panel, side) => {
    if (!panel) return;
    const h = document.createElement("div");
    h.className = "resize-handle";
    h.title = "Drag to resize · double-click to reset";
    layout.append(h);
    handles.push({ h, panel, side });
    h.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      h.classList.add("dragging"); document.body.classList.add("resizing");
      const startX = e.clientX, startW = panel.getBoundingClientRect().width;
      const move = (ev) => {
        const dx = ev.clientX - startX;
        apply(side, clamp(side, side === "left" ? startW + dx : startW - dx));
        place();
      };
      const up = () => {
        h.classList.remove("dragging"); document.body.classList.remove("resizing");
        h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up);
        store.set(`lala_panel_${side}`, Math.round(panel.getBoundingClientRect().width));
      };
      h.addEventListener("pointermove", move); h.addEventListener("pointerup", up);
    });
    h.addEventListener("dblclick", () => { apply(side, null); store.set(`lala_panel_${side}`, null); setTimeout(place, 50); });
  };
  handle(document.querySelector(".panel.buddy"), "left");
  handle(document.querySelector(".panel.chat"), "right");
  // keep them lined up as panels change size (map shown/hidden, window resized, conversation mode…)
  const ro = new ResizeObserver(() => place());
  document.querySelectorAll(".layout > .panel").forEach((p) => ro.observe(p));
  ro.observe(layout);
  new MutationObserver(() => requestAnimationFrame(place)).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  addEventListener("resize", place);
  place();
})();
