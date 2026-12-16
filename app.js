(function () {
  'use strict';

  const { PHI, generate, polygon, area, countCover } = window.Penrose;
  const PX_PER_MM = 96 / 25.4;   // CSS px per mm at 100% zoom (approximate on real screens)
  const MIN_MM = 5;
  const MAX_MM = 2000;
  const WORLD_L = 200;           // pattern radius, in long sides
  const MAX_VIEW_TILES = 9000;   // zoom-out limit, to keep drawing fast
  const MAX_RECT_TILES = 20000;  // rectangle size limit for counting
  const TILE_AREA = 0.5;         // average piece area, in long side^2
  const HANDLE = 8;              // corner handle half-size, px
  const STORE = 'kites-and-arrows-settings';

  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  const el = {
    long: $('long'), short: $('short'), start: $('start'),
    kiteColor: $('kiteColor'), arrowColor: $('arrowColor'), lineColor: $('lineColor'),
    rectW: $('rectW'), rectH: $('rectH'),
    paper: $('paper'), includeLayout: $('includeLayout'), exportBtn: $('export'),
    status: $('status'), counts: $('counts'), zoom: $('zoomLabel'),
    panel: $('panel'), toggle: $('toggle'),
  };

  // World coordinates are millimetres, origin at the pattern centre, y down.
  // Screen = world * view.s + (view.ox, view.oy).
  const view = { s: PX_PER_MM, ox: 0, oy: 0 };
  let rect = { x: -500, y: -350, w: 1000, h: 700 };
  let cache = null;   // { key, box, items }
  let counts = null;  // countCover() result for the current rectangle, or null
  let W = 0, H = 0;

  // ---- Settings ----------------------------------------------------------
  const SAVED = ['long', 'start', 'kiteColor', 'arrowColor', 'lineColor', 'paper'];
  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) || '{}');
      for (const k of SAVED) if (s[k]) el[k].value = s[k];
      if (typeof s.includeLayout === 'boolean') el.includeLayout.checked = s.includeLayout;
      if (s.rect && [s.rect.x, s.rect.y, s.rect.w, s.rect.h].every(Number.isFinite)) rect = s.rect;
    } catch (_) { /* ignore bad stored settings */ }
  }
  function saveSettings() {
    const s = { rect };
    for (const k of SAVED) s[k] = el[k].value;
    s.includeLayout = el.includeLayout.checked;
    try { localStorage.setItem(STORE, JSON.stringify(s)); } catch (_) { /* storage may be blocked */ }
  }

  function validLong() {
    const v = parseFloat(el.long.value);
    return v >= MIN_MM && v <= MAX_MM ? v : null;
  }
  function setStatus(msg, isError) {
    el.status.textContent = msg || '';
    el.status.classList.toggle('error', !!isError);
  }

  // ---- Pattern -----------------------------------------------------------
  function patternRadius(L) {
    // Ask the generator for its coverage without building any tiles.
    return generate({ size: L, radius: WORLD_L * L, start: el.start.value, rotation: -90, keep: () => false }).coverRadius;
  }

  function buildItems(L, box) {
    const keep = (x, y, r) => x + r > box.x0 && x - r < box.x1 && y + r > box.y0 && y - r < box.y1;
    const { tiles } = generate({ size: L, radius: WORLD_L * L, start: el.start.value, rotation: -90, keep });
    return tiles.map((t) => {
      const pts = polygon(t.kind, t.x, t.y, t.h, t.l);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      return { kind: t.kind, pts, area: area(pts), x0, y0, x1, y1 };
    });
  }

  const contains = (a, b) => b.x0 >= a.x0 && b.x1 <= a.x1 && b.y0 >= a.y0 && b.y1 <= a.y1;
  const rectBox = (r) => ({ x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h });
  function viewBox() {
    return { x0: -view.ox / view.s, y0: -view.oy / view.s, x1: (W - view.ox) / view.s, y1: (H - view.oy) / view.s };
  }
  const patternKey = (L) => `${L}|${el.start.value}`;

  // Tiles for the visible area, cached with a margin so panning rarely regenerates.
  function ensureCache(L) {
    const vb = viewBox();
    const key = patternKey(L);
    if (cache && cache.key === key && contains(cache.box, vb)) return cache;
    const mx = (vb.x1 - vb.x0) * 0.3, my = (vb.y1 - vb.y0) * 0.3;
    const box = { x0: vb.x0 - mx, y0: vb.y0 - my, x1: vb.x1 + mx, y1: vb.y1 + my };
    cache = { key, box, items: buildItems(L, box) };
    return cache;
  }

  // ---- Rectangle checks and counting --------------------------------------
  function rectProblem(r, L) {
    if (!(r.w >= 1 && r.h >= 1)) return 'The rectangle must be at least 1 x 1 mm.';
    if ((r.w * r.h) / (TILE_AREA * L * L) > MAX_RECT_TILES) {
      return `The rectangle would need more than ${MAX_RECT_TILES} pieces. Make it smaller or the pieces bigger.`;
    }
    const R = patternRadius(L) - 2 * L;
    const far = Math.max(...[[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]].map(([x, y]) => Math.hypot(x, y)));
    if (far > R) return `The rectangle must stay within ${Math.round(R)} mm of the pattern centre.`;
    return null;
  }

  function computeCounts() {
    const L = validLong();
    counts = null;
    if (!L) return;
    const problem = rectProblem(rect, L);
    if (problem) { el.counts.innerHTML = `<span class="error">${problem}</span>`; return; }
    const rb = rectBox(rect);
    const items = cache && cache.key === patternKey(L) && contains(cache.box, rb) ? cache.items : buildItems(L, rb);
    const c = countCover(items, rect, L);
    counts = { w: rect.w, h: rect.h, kites: c.kites, arrows: c.arrows };
    const m2 = (rect.w * rect.h) / 1e6;
    el.counts.innerHTML =
      `<b>Rectangle ${Math.round(rect.w)} &times; ${Math.round(rect.h)} mm</b> (${m2.toFixed(2)} m&sup2;)<br>` +
      `Kites: <b>${c.kites.total}</b> (${c.kites.whole} whole, ${c.kites.cut} cut)<br>` +
      `Arrows: <b>${c.arrows.total}</b> (${c.arrows.whole} whole, ${c.arrows.cut} cut)<br>` +
      `Total pieces: <b>${c.kites.total + c.arrows.total}</b>`;
  }

  let countTimer = 0;
  function scheduleCounts(now) {
    clearTimeout(countTimer);
    if (now) computeCounts(); else countTimer = setTimeout(computeCounts, 120);
  }

  function syncRectInputs() {
    el.rectW.value = Math.round(rect.w * 10) / 10;
    el.rectH.value = Math.round(rect.h * 10) / 10;
  }

  // ---- View --------------------------------------------------------------
  function zoomLimits(L) {
    const sMin = Math.max(Math.sqrt((W * H) / (MAX_VIEW_TILES * TILE_AREA)) / L, 1e-4);
    const sMax = Math.max(sMin, Math.min(60, 3000 / L));
    return [sMin, sMax];
  }
  function clampZoom() {
    const L = validLong();
    if (!L) return;
    const [lo, hi] = zoomLimits(L);
    const s = Math.min(hi, Math.max(lo, view.s));
    if (s !== view.s) zoomAt(W / 2, H / 2, s / view.s, true);
  }
  function zoomAt(px, py, factor, raw) {
    const L = validLong();
    let s = view.s * factor;
    if (L && !raw) {
      const [lo, hi] = zoomLimits(L);
      s = Math.min(hi, Math.max(lo, s));
    }
    const wx = (px - view.ox) / view.s, wy = (py - view.oy) / view.s;
    view.s = s;
    view.ox = px - wx * s;
    view.oy = py - wy * s;
    redraw();
  }
  function fitRect() {
    const pad = 60;
    const panelW = el.panel.classList.contains('collapsed') ? 0 : el.panel.offsetWidth + 24;
    const aw = Math.max(100, W - panelW - 2 * pad), ah = Math.max(100, H - 2 * pad);
    view.s = Math.min(aw / rect.w, ah / rect.h);
    const L = validLong();
    if (L) { const [lo, hi] = zoomLimits(L); view.s = Math.min(hi, Math.max(lo, view.s)); }
    view.ox = panelW + (W - panelW) / 2 - (rect.x + rect.w / 2) * view.s;
    view.oy = H / 2 - (rect.y + rect.h / 2) * view.s;
    redraw();
  }

  // ---- Drawing -----------------------------------------------------------
  function draw() {
    const dpr = window.devicePixelRatio || 1;
    W = window.innerWidth; H = window.innerHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = W + 'px';
      canvas.style.height = H + 'px';
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    el.zoom.textContent = Math.round((view.s / PX_PER_MM) * 100) + '%';

    const L = validLong();
    if (!L) {
      setStatus(`Enter a long side between ${MIN_MM} and ${MAX_MM} mm.`, true);
      return;
    }
    const { items } = ensureCache(L);
    const vb = viewBox();
    const kites = new Path2D(), darts = new Path2D();
    const { s, ox, oy } = view;
    for (const it of items) {
      if (it.x1 < vb.x0 || it.x0 > vb.x1 || it.y1 < vb.y0 || it.y0 > vb.y1) continue;
      const path = it.kind === 'kite' ? kites : darts;
      const p = it.pts;
      path.moveTo(p[0][0] * s + ox, p[0][1] * s + oy);
      for (let i = 1; i < p.length; i++) path.lineTo(p[i][0] * s + ox, p[i][1] * s + oy);
      path.closePath();
    }
    ctx.fillStyle = el.kiteColor.value;
    ctx.fill(kites);
    ctx.fillStyle = el.arrowColor.value;
    ctx.fill(darts);
    ctx.strokeStyle = el.lineColor.value;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(0.5, Math.min(2, (L * s) / 60));
    ctx.stroke(kites);
    ctx.stroke(darts);

    // Dim everything outside the rectangle, then draw its outline and handles.
    const r = { x: rect.x * s + ox, y: rect.y * s + oy, w: rect.w * s, h: rect.h * s };
    const shade = new Path2D();
    shade.rect(0, 0, W, H);
    shade.rect(r.x, r.y, r.w, r.h);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fill(shade, 'evenodd');
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#d0021b';
    ctx.setLineDash([8, 5]);
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffffff';
    for (const [hx, hy] of corners(r)) {
      ctx.fillRect(hx - HANDLE / 2, hy - HANDLE / 2, HANDLE, HANDLE);
      ctx.strokeRect(hx - HANDLE / 2, hy - HANDLE / 2, HANDLE, HANDLE);
    }
    if (!dragging) setStatus('Drag the rectangle to move it, drag a corner to resize it, drag elsewhere to pan, scroll to zoom.');
  }
  const corners = (r) => [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];

  let pending = 0;
  function redraw() {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(draw);
  }

  // ---- Mouse / touch -----------------------------------------------------
  let dragging = null;
  function hit(px, py) {
    const r = { x: rect.x * view.s + view.ox, y: rect.y * view.s + view.oy, w: rect.w * view.s, h: rect.h * view.s };
    const cs = corners(r);
    for (let i = 0; i < 4; i++) if (Math.abs(px - cs[i][0]) <= HANDLE + 3 && Math.abs(py - cs[i][1]) <= HANDLE + 3) return { type: 'corner', i };
    if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return { type: 'move' };
    return { type: 'pan' };
  }
  const CURSORS = { move: 'move', pan: 'grab', corner0: 'nwse-resize', corner2: 'nwse-resize', corner1: 'nesw-resize', corner3: 'nesw-resize' };
  const cursorFor = (h) => CURSORS[h.type === 'corner' ? 'corner' + h.i : h.type];

  // Apply a rectangle change only if it stays valid; otherwise keep the old one.
  function tryRect(next) {
    const L = validLong();
    const problem = L ? rectProblem(next, L) : null;
    if (problem) { setStatus(problem, true); return false; }
    rect = next;
    syncRectInputs();
    scheduleCounts(false);
    redraw();
    return true;
  }

  canvas.addEventListener('pointerdown', (e) => {
    const h = hit(e.clientX, e.clientY);
    const wx = (e.clientX - view.ox) / view.s, wy = (e.clientY - view.oy) / view.s;
    dragging = { ...h, sx: e.clientX, sy: e.clientY, ox: view.ox, oy: view.oy, start: { ...rect }, wx, wy };
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = h.type === 'pan' ? 'grabbing' : cursorFor(h);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) { canvas.style.cursor = cursorFor(hit(e.clientX, e.clientY)); return; }
    const d = dragging;
    const dx = (e.clientX - d.sx) / view.s, dy = (e.clientY - d.sy) / view.s;
    if (d.type === 'pan') {
      view.ox = d.ox + (e.clientX - d.sx);
      view.oy = d.oy + (e.clientY - d.sy);
      redraw();
    } else if (d.type === 'move') {
      tryRect({ ...d.start, x: d.start.x + dx, y: d.start.y + dy });
    } else {
      // Resize from the dragged corner, keeping the opposite corner fixed.
      const s0 = d.start;
      let x0 = s0.x, y0 = s0.y, x1 = s0.x + s0.w, y1 = s0.y + s0.h;
      if (d.i === 0 || d.i === 3) x0 += dx; else x1 += dx;
      if (d.i === 0 || d.i === 1) y0 += dy; else y1 += dy;
      tryRect({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });
    }
  });
  function endDrag(e) {
    if (!dragging) return;
    dragging = null;
    canvas.style.cursor = cursorFor(hit(e.clientX, e.clientY));
    saveSettings();
    scheduleCounts(true);
    redraw();
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  // ---- Export ------------------------------------------------------------
  function exportPdf() {
    const L = validLong();
    if (!L) {
      setStatus(`Enter a long side between ${MIN_MM} and ${MAX_MM} mm before exporting.`, true);
      return;
    }
    scheduleCounts(true); // make sure the counts match the current rectangle
    let plan = null;
    if (el.includeLayout.checked && counts) {
      const pad = 0.1 * Math.max(rect.w, rect.h) + L; // a little more than the PDF shows
      const box = { x0: rect.x - pad, y0: rect.y - pad, x1: rect.x + rect.w + pad, y1: rect.y + rect.h + pad };
      plan = { rect: { ...rect }, L, items: buildItems(L, box) };
    }
    const res = window.KitePdf.exportKiteArrow({
      L,
      paper: el.paper.value,
      kiteColor: el.kiteColor.value,
      arrowColor: el.arrowColor.value,
      lineColor: el.lineColor.value,
      cover: counts,
      layout: plan,
    });
    if (res.error) {
      setStatus(res.error, true);
      return;
    }
    const blob = new Blob([res.bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kite-and-arrow-${L.toFixed(1).replace('.', '_')}mm-${el.paper.value}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    setStatus('PDF exported. Print it at 100% / "Actual size".');
  }

  // ---- Wiring ------------------------------------------------------------
  function patternChanged() {
    cache = null;
    saveSettings();
    clampZoom();
    scheduleCounts(true);
    redraw();
  }
  function rectInputChanged() {
    const w = parseFloat(el.rectW.value), h = parseFloat(el.rectH.value);
    if (!Number.isFinite(w) || !Number.isFinite(h)) return;
    const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2; // resize around the centre
    if (tryRect({ x: cx - w / 2, y: cy - h / 2, w, h })) { saveSettings(); scheduleCounts(true); }
  }

  loadSettings();
  el.short.value = validLong() ? (validLong() / PHI).toFixed(1) : '';
  syncRectInputs();

  el.long.addEventListener('input', () => {
    const v = parseFloat(el.long.value);
    el.short.value = Number.isFinite(v) ? (v / PHI).toFixed(1) : '';
    patternChanged();
  });
  el.short.addEventListener('input', () => {
    const v = parseFloat(el.short.value);
    if (Number.isFinite(v)) el.long.value = (v * PHI).toFixed(1);
    patternChanged();
  });
  el.start.addEventListener('input', patternChanged);
  for (const k of ['kiteColor', 'arrowColor', 'lineColor']) el[k].addEventListener('input', () => { saveSettings(); redraw(); });
  el.rectW.addEventListener('change', rectInputChanged);
  el.rectH.addEventListener('change', rectInputChanged);
  el.paper.addEventListener('change', saveSettings);
  el.includeLayout.addEventListener('change', saveSettings);
  el.exportBtn.addEventListener('click', exportPdf);
  $('zoomIn').addEventListener('click', () => zoomAt(W / 2, H / 2, 1.4));
  $('zoomOut').addEventListener('click', () => zoomAt(W / 2, H / 2, 1 / 1.4));
  $('zoomReal').addEventListener('click', () => zoomAt(W / 2, H / 2, PX_PER_MM / view.s));
  $('fitRect').addEventListener('click', fitRect);
  $('centreRect').addEventListener('click', () => {
    const cx = (W / 2 - view.ox) / view.s, cy = (H / 2 - view.oy) / view.s;
    if (tryRect({ ...rect, x: cx - rect.w / 2, y: cy - rect.h / 2 })) { saveSettings(); scheduleCounts(true); }
  });
  el.toggle.addEventListener('click', () => {
    const hidden = el.panel.classList.toggle('collapsed');
    el.toggle.textContent = hidden ? 'Show settings' : 'Hide';
    el.toggle.setAttribute('aria-expanded', String(!hidden));
  });
  window.addEventListener('resize', () => { W = window.innerWidth; H = window.innerHeight; clampZoom(); redraw(); });

  W = window.innerWidth; H = window.innerHeight;
  fitRect();
  scheduleCounts(true);
})();
