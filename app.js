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
  const HANDLE = 8;              // corner handle size, px
  const ROT_HANDLE = 28;         // distance of the rotate handle above the top edge, px
  const SNAP_PX = 14;            // snap distance, px
  const PAPER_SIZES = { A4: [210, 297], Letter: [215.9, 279.4] };
  const STORE = 'kites-and-arrows-settings';
  const RAD = Math.PI / 180;

  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  const el = {
    pattern: $('pattern'), hatShort: $('hatShort'), hatLong: $('hatLong'),
    kiteFields: $('kiteFields'), hatFields: $('hatFields'),
    kiteColorLabel: $('kiteColorLabel'), arrowColorLabel: $('arrowColorLabel'),
    long: $('long'), short: $('short'), start: $('start'),
    kiteColor: $('kiteColor'), arrowColor: $('arrowColor'), lineColor: $('lineColor'),
    rectW: $('rectW'), rectH: $('rectH'), rectA: $('rectA'), snap: $('snap'),
    paper: $('paper'), includeLayout: $('includeLayout'), exportBtn: $('export'),
    status: $('status'), counts: $('counts'), zoom: $('zoomLabel'),
    panel: $('panel'), toggle: $('toggle'),
  };

  // World coordinates are millimetres, origin at the pattern centre, y down.
  // Screen = world * view.s + (view.ox, view.oy).
  // The rectangle is its centre, size and rotation (degrees, clockwise on screen).
  const view = { s: PX_PER_MM, ox: 0, oy: 0 };
  let rect = { cx: 0, cy: 0, w: 1000, h: 700, a: 0 };
  let cache = null;   // { key, box, items }
  let counts = null;  // count result for the current rectangle, or null
  let W = 0, H = 0;

  // ---- Settings ----------------------------------------------------------
  const SAVED = ['pattern', 'hatShort', 'long', 'start', 'kiteColor', 'arrowColor', 'lineColor', 'paper'];
  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) || '{}');
      for (const k of SAVED) if (s[k]) el[k].value = s[k];
      if (typeof s.includeLayout === 'boolean') el.includeLayout.checked = s.includeLayout;
      if (typeof s.snap === 'boolean') el.snap.checked = s.snap;
      const r = s.rect;
      if (r && [r.cx, r.cy, r.w, r.h, r.a].every(Number.isFinite)) rect = r;
      else if (r && [r.x, r.y, r.w, r.h].every(Number.isFinite)) rect = { cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: r.w, h: r.h, a: 0 };
    } catch (_) { /* ignore bad stored settings */ }
  }
  function saveSettings() {
    const s = { rect };
    for (const k of SAVED) s[k] = el[k].value;
    s.includeLayout = el.includeLayout.checked;
    s.snap = el.snap.checked;
    try { localStorage.setItem(STORE, JSON.stringify(s)); } catch (_) { /* storage may be blocked */ }
  }

  const isHat = () => el.pattern.value === 'hat';
  const HAT_MIN = 2, HAT_MAX = 1000;
  const HAT_LEVEL = 8; // fixed, so the pattern never changes as you zoom or move

  // Short edge of the hat in mm, or null if out of range.
  function hatShort() {
    const v = parseFloat(el.hatShort.value);
    return v >= HAT_MIN && v <= HAT_MAX ? v : null;
  }

  // The size every size-dependent limit (zoom, piece count, snapping) works
  // from. For kites and arrows it is the long side. For hats it is the side
  // that gives the same area per piece, so the same limits still apply.
  function validLong() {
    if (isHat()) {
      const s = hatShort();
      return s ? s * Math.sqrt(window.Hat.AREA / TILE_AREA) : null;
    }
    const v = parseFloat(el.long.value);
    return v >= MIN_MM && v <= MAX_MM ? v : null;
  }
  function setStatus(msg, isError) {
    el.status.textContent = msg || '';
    el.status.classList.toggle('error', !!isError);
  }

  // ---- Rectangle geometry ------------------------------------------------
  // Local frame: u along the width, v along the height, origin at the centre.
  const axes = (r) => {
    const c = Math.cos(r.a * RAD), s = Math.sin(r.a * RAD);
    return { u: [c, s], v: [-s, c] };
  };
  // Corners in world mm: top-left, top-right, bottom-right, bottom-left (before rotation).
  function cornersOf(r) {
    const { u, v } = axes(r);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [
      r.cx + (i * r.w / 2) * u[0] + (j * r.h / 2) * v[0],
      r.cy + (i * r.w / 2) * u[1] + (j * r.h / 2) * v[1],
    ]);
  }
  function toLocal(r, x, y) {
    const { u, v } = axes(r);
    const dx = x - r.cx, dy = y - r.cy;
    return [dx * u[0] + dy * u[1], dx * v[0] + dy * v[1]];
  }
  function worldBox(r) {
    const cs = cornersOf(r);
    const xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }
  const normAngle = (a) => { a = ((a % 360) + 360) % 360; return a > 180 ? a - 360 : a; };

  // Pieces near the rectangle, turned into its local frame so it becomes an
  // axis-aligned box at (-w/2, -h/2); counting and the layout page use this.
  function toLocalItems(items, r, box) {
    const out = [];
    for (const it of items) {
      if (it.x1 < box.x0 || it.x0 > box.x1 || it.y1 < box.y0 || it.y0 > box.y1) continue;
      const pts = it.pts.map(([x, y]) => toLocal(r, x, y));
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      out.push({ kind: it.kind, pts, area: it.area, x0, y0, x1, y1 });
    }
    return out;
  }
  const localRect = (r) => ({ x: -r.w / 2, y: -r.h / 2, w: r.w, h: r.h });

  // ---- Pattern -----------------------------------------------------------
  function patternRadius(L) {
    if (isHat()) return window.Hat.coverRadius(HAT_LEVEL) * hatShort();
    // Ask the generator for its coverage without building any tiles.
    return generate({ size: L, radius: WORLD_L * L, start: el.start.value, rotation: -90, keep: () => false }).coverRadius;
  }

  function buildHatItems(box) {
    const s = hatShort();
    if (!s) return [];
    const Hat = window.Hat;
    const hats = Hat.collect(HAT_LEVEL, { x0: box.x0 / s, y0: box.y0 / s, x1: box.x1 / s, y1: box.y1 / s });
    const a = Hat.AREA * s * s;
    return hats.map((h) => {
      const pts = Hat.outline.map((p) => { const [x, y] = Hat.transform(h.T, p); return [x * s, y * s]; });
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      return { kind: h.mirrored ? 'hatm' : 'hat', pts, area: a, x0, y0, x1, y1 };
    });
  }

  function buildItems(L, box) {
    if (isHat()) return buildHatItems(box);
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
  function viewBox() {
    return { x0: -view.ox / view.s, y0: -view.oy / view.s, x1: (W - view.ox) / view.s, y1: (H - view.oy) / view.s };
  }
  const patternKey = (L) => (isHat() ? `hat|${hatShort()}` : `${L}|${el.start.value}`);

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
  // Pieces covering a world box: the cache if it already covers it, else fresh.
  function itemsFor(L, box) {
    return cache && cache.key === patternKey(L) && contains(cache.box, box) ? cache.items : buildItems(L, box);
  }

  // ---- Rectangle checks and counting --------------------------------------
  function rectProblem(r, L) {
    if (!(r.w >= 1 && r.h >= 1)) return 'The rectangle must be at least 1 x 1 mm.';
    if ((r.w * r.h) / (TILE_AREA * L * L) > MAX_RECT_TILES) {
      return `The rectangle would need more than ${MAX_RECT_TILES} pieces. Make it smaller or the pieces bigger.`;
    }
    const R = patternRadius(L) - 2 * L;
    const far = Math.max(...cornersOf(r).map(([x, y]) => Math.hypot(x, y)));
    if (far > R) return `The rectangle must stay within ${Math.round(R)} mm of the pattern centre.`;
    return null;
  }

  function computeCounts() {
    const L = validLong();
    counts = null;
    if (!L) return;
    const problem = rectProblem(rect, L);
    if (problem) { el.counts.innerHTML = `<span class="error">${problem}</span>`; return; }
    const box = worldBox(rect);
    const c = countCover(toLocalItems(itemsFor(L, box), rect, box), localRect(rect), L);
    counts = { w: rect.w, h: rect.h, a: rect.a, kites: c.kites, arrows: c.arrows, hats: c.hats, mirrored: c.mirrored };
    const m2 = (rect.w * rect.h) / 1e6;
    const pieces = isHat()
      ? `Hats: <b>${c.hats.total}</b> (${c.hats.whole} whole, ${c.hats.cut} cut)<br>` +
        `Mirrored hats: <b>${c.mirrored.total}</b> (${c.mirrored.whole} whole, ${c.mirrored.cut} cut)<br>` +
        `Total pieces: <b>${c.hats.total + c.mirrored.total}</b>`
      : `Kites: <b>${c.kites.total}</b> (${c.kites.whole} whole, ${c.kites.cut} cut)<br>` +
        `Arrows: <b>${c.arrows.total}</b> (${c.arrows.whole} whole, ${c.arrows.cut} cut)<br>` +
        `Total pieces: <b>${c.kites.total + c.arrows.total}</b>`;
    el.counts.innerHTML =
      `<b>Rectangle ${Math.round(rect.w)} &times; ${Math.round(rect.h)} mm</b> (${m2.toFixed(2)} m&sup2;)` +
      (rect.a ? `, turned ${fmtAngle(rect.a)}&deg;` : '') + '<br>' + pieces;
  }
  const fmtAngle = (a) => (Math.round(a * 10) / 10).toString();

  let countTimer = 0;
  function scheduleCounts(now) {
    clearTimeout(countTimer);
    if (now) computeCounts(); else countTimer = setTimeout(computeCounts, 120);
  }

  function syncRectInputs() {
    el.rectW.value = Math.round(rect.w * 10) / 10;
    el.rectH.value = Math.round(rect.h * 10) / 10;
    el.rectA.value = fmtAngle(rect.a);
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
    const b = worldBox(rect);
    view.s = Math.min(aw / (b.x1 - b.x0), ah / (b.y1 - b.y0));
    const L = validLong();
    if (L) { const [lo, hi] = zoomLimits(L); view.s = Math.min(hi, Math.max(lo, view.s)); }
    view.ox = panelW + (W - panelW) / 2 - rect.cx * view.s;
    view.oy = H / 2 - rect.cy * view.s;
    redraw();
  }
  const toScreen = ([x, y]) => [x * view.s + view.ox, y * view.s + view.oy];
  const toWorld = (px, py) => [(px - view.ox) / view.s, (py - view.oy) / view.s];

  // Rotate handle: above the middle of the top edge, in screen px.
  function rotHandle() {
    const cs = cornersOf(rect).map(toScreen);
    const mx = (cs[0][0] + cs[1][0]) / 2, my = (cs[0][1] + cs[1][1]) / 2;
    const { v } = axes(rect);
    return { base: [mx, my], knob: [mx - v[0] * ROT_HANDLE, my - v[1] * ROT_HANDLE] };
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
      setStatus(isHat()
        ? `Enter a hat short edge between ${HAT_MIN} and ${HAT_MAX} mm.`
        : `Enter a long side between ${MIN_MM} and ${MAX_MM} mm.`, true);
      return;
    }
    const { items } = ensureCache(L);
    const vb = viewBox();
    const kites = new Path2D(), darts = new Path2D();
    const { s, ox, oy } = view;
    for (const it of items) {
      if (it.x1 < vb.x0 || it.x0 > vb.x1 || it.y1 < vb.y0 || it.y0 > vb.y1) continue;
      const path = it.kind === 'kite' || it.kind === 'hat' ? kites : darts;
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
    const cs = cornersOf(rect).map(toScreen);
    const outline = new Path2D();
    outline.moveTo(cs[0][0], cs[0][1]);
    for (let i = 1; i < 4; i++) outline.lineTo(cs[i][0], cs[i][1]);
    outline.closePath();
    const shade = new Path2D();
    shade.rect(0, 0, W, H);
    shade.addPath(outline);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fill(shade, 'evenodd');
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#d0021b';
    ctx.setLineDash([8, 5]);
    ctx.stroke(outline);
    ctx.setLineDash([]);

    const rh = rotHandle();
    ctx.beginPath();
    ctx.moveTo(rh.base[0], rh.base[1]);
    ctx.lineTo(rh.knob[0], rh.knob[1]);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(rh.knob[0], rh.knob[1], HANDLE / 2 + 2, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
    for (const [hx, hy] of cs) {
      ctx.fillRect(hx - HANDLE / 2, hy - HANDLE / 2, HANDLE, HANDLE);
      ctx.strokeRect(hx - HANDLE / 2, hy - HANDLE / 2, HANDLE, HANDLE);
    }
    if (snapMark) {
      const [sx, sy] = toScreen(snapMark);
      ctx.strokeStyle = '#0a7d00';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, 7, 0, 2 * Math.PI);
      ctx.stroke();
    }
    if (!dragging) {
      setStatus('Drag the rectangle to move it, a corner to resize, the round handle to rotate ' +
        '(hold Shift for 15\u00b0 steps). Drag elsewhere to pan, scroll to zoom.');
    }
  }

  let pending = 0;
  function redraw() {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(draw);
  }

  // ---- Mouse / touch -----------------------------------------------------
  let dragging = null;
  let snapMark = null; // world point the dragged corner snapped to, for display

  function hit(px, py) {
    const rh = rotHandle();
    if (Math.hypot(px - rh.knob[0], py - rh.knob[1]) <= HANDLE + 4) return { type: 'rotate' };
    const cs = cornersOf(rect).map(toScreen);
    for (let i = 0; i < 4; i++) if (Math.abs(px - cs[i][0]) <= HANDLE + 3 && Math.abs(py - cs[i][1]) <= HANDLE + 3) return { type: 'corner', i };
    const [lx, ly] = toLocal(rect, ...toWorld(px, py));
    if (Math.abs(lx) <= rect.w / 2 && Math.abs(ly) <= rect.h / 2) return { type: 'move' };
    return { type: 'pan' };
  }
  // Pick a resize cursor that matches the corner's direction on screen.
  function cursorFor(h) {
    if (h.type === 'move') return 'move';
    if (h.type === 'pan') return 'grab';
    if (h.type === 'rotate') return 'crosshair';
    const cs = cornersOf(rect);
    const dx = cs[h.i][0] - rect.cx, dy = cs[h.i][1] - rect.cy;
    return dx * dy > 0 ? 'nwse-resize' : 'nesw-resize';
  }

  // Nearest piece corner within SNAP_PX of a world point, or null.
  function snapPoint(x, y) {
    const L = validLong();
    if (!L || !cache) return null;
    const lim = SNAP_PX / view.s;
    let best = null, bd = lim;
    for (const it of cache.items) {
      if (it.x1 < x - lim || it.x0 > x + lim || it.y1 < y - lim || it.y0 > y + lim) continue;
      for (const p of it.pts) {
        const d = Math.hypot(p[0] - x, p[1] - y);
        if (d < bd) { bd = d; best = p; }
      }
    }
    return best;
  }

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
    const cs = cornersOf(rect);
    dragging = {
      ...h, sx: e.clientX, sy: e.clientY, ox: view.ox, oy: view.oy, start: { ...rect },
      fixed: h.type === 'corner' ? cs[(h.i + 2) % 4] : null,
    };
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = h.type === 'pan' ? 'grabbing' : cursorFor(h);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) { canvas.style.cursor = cursorFor(hit(e.clientX, e.clientY)); return; }
    const d = dragging;
    if (d.type === 'pan') {
      view.ox = d.ox + (e.clientX - d.sx);
      view.oy = d.oy + (e.clientY - d.sy);
      redraw();
    } else if (d.type === 'move') {
      // Moving never snaps.
      const dx = (e.clientX - d.sx) / view.s, dy = (e.clientY - d.sy) / view.s;
      tryRect({ ...d.start, cx: d.start.cx + dx, cy: d.start.cy + dy });
    } else if (d.type === 'rotate') {
      const [cx, cy] = toScreen([d.start.cx, d.start.cy]);
      let a = Math.atan2(e.clientY - cy, e.clientX - cx) / RAD + 90;
      if (e.shiftKey) a = Math.round(a / 15) * 15;
      tryRect({ ...d.start, a: normAngle(a) });
    } else {
      // Resize: the opposite corner stays put, the dragged corner follows the
      // pointer (snapping to the nearest piece corner if enabled).
      let p = toWorld(e.clientX, e.clientY);
      snapMark = null;
      if (el.snap.checked) {
        const sp = snapPoint(p[0], p[1]);
        if (sp) { p = sp; snapMark = sp; }
      }
      const { u, v } = axes(d.start);
      const fx = d.fixed[0], fy = d.fixed[1];
      const du = (p[0] - fx) * u[0] + (p[1] - fy) * u[1];
      const dv = (p[0] - fx) * v[0] + (p[1] - fy) * v[1];
      if (!tryRect({ ...d.start, w: Math.abs(du), h: Math.abs(dv),
        cx: fx + (du / 2) * u[0] + (dv / 2) * v[0], cy: fy + (du / 2) * u[1] + (dv / 2) * v[1] })) snapMark = null;
    }
  });
  function endDrag(e) {
    if (!dragging) return;
    dragging = null;
    snapMark = null;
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
      setStatus(isHat()
        ? `Enter a hat short edge between ${HAT_MIN} and ${HAT_MAX} mm before exporting.`
        : `Enter a long side between ${MIN_MM} and ${MAX_MM} mm before exporting.`, true);
      return;
    }
    scheduleCounts(true); // make sure the counts match the current rectangle
    let plan = null;
    if (el.includeLayout.checked && counts) {
      // Surroundings for the layout page, in the rectangle's own frame.
      const pad = 0.1 * Math.max(rect.w, rect.h) + L;
      const big = { ...rect, w: rect.w + 2 * pad, h: rect.h + 2 * pad };
      const box = worldBox(big);
      plan = { rect: localRect(rect), L, angle: rect.a, items: toLocalItems(buildItems(L, box), rect, box) };
    }
    const res = isHat()
      ? window.KitePdf.exportHat({
        s: hatShort(),
        paper: el.paper.value,
        hatColor: el.kiteColor.value,
        mirrorColor: el.arrowColor.value,
        lineColor: el.lineColor.value,
        cover: counts,
        layout: plan,
      })
      : window.KitePdf.exportKiteArrow({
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
    a.download = isHat()
      ? `hat-${hatShort().toFixed(1).replace('.', '_')}mm-${el.paper.value}.pdf`
      : `kite-and-arrow-${L.toFixed(1).replace('.', '_')}mm-${el.paper.value}.pdf`;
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
  function applyRect(next) {
    if (tryRect(next)) { saveSettings(); scheduleCounts(true); }
    else syncRectInputs();
  }
  function rectInputChanged() {
    const w = parseFloat(el.rectW.value), h = parseFloat(el.rectH.value), a = parseFloat(el.rectA.value);
    if (![w, h, a].every(Number.isFinite)) { syncRectInputs(); return; }
    applyRect({ ...rect, w, h, a: normAngle(a) }); // resizes around the centre
  }

  // Show the fields for the chosen pattern. Hats reuse the two colours:
  // the first for ordinary hats, the second for mirrored ones.
  function applyMode() {
    const hat = isHat();
    el.kiteFields.classList.toggle('hidden', hat);
    el.hatFields.classList.toggle('hidden', !hat);
    el.kiteColorLabel.textContent = hat ? 'Hat colour' : 'Kite colour';
    el.arrowColorLabel.textContent = hat ? 'Mirrored hat colour' : 'Arrow colour';
  }
  const syncHatLong = () => {
    const v = parseFloat(el.hatShort.value);
    el.hatLong.value = Number.isFinite(v) ? (v * Math.sqrt(3)).toFixed(1) : '';
  };

  loadSettings();
  applyMode();
  syncHatLong();
  { const v = parseFloat(el.long.value); el.short.value = v >= MIN_MM && v <= MAX_MM ? (v / PHI).toFixed(1) : ''; }
  syncRectInputs();

  el.pattern.addEventListener('input', () => { applyMode(); patternChanged(); });
  el.hatShort.addEventListener('input', () => { syncHatLong(); patternChanged(); });
  el.hatLong.addEventListener('input', () => {
    const v = parseFloat(el.hatLong.value);
    if (Number.isFinite(v)) el.hatShort.value = (v / Math.sqrt(3)).toFixed(1);
    patternChanged();
  });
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
  for (const k of ['rectW', 'rectH', 'rectA']) el[k].addEventListener('change', rectInputChanged);
  for (const [id, name] of [['rectA4', 'A4'], ['rectLetter', 'Letter']]) {
    $(id).addEventListener('click', () => {
      const [pw, ph] = PAPER_SIZES[name];
      applyRect({ ...rect, w: pw, h: ph });
    });
  }
  $('rectSwap').addEventListener('click', () => applyRect({ ...rect, w: rect.h, h: rect.w }));
  $('rectRot0').addEventListener('click', () => applyRect({ ...rect, a: 0 }));
  el.snap.addEventListener('change', saveSettings);
  el.paper.addEventListener('change', saveSettings);
  el.includeLayout.addEventListener('change', saveSettings);
  el.exportBtn.addEventListener('click', exportPdf);
  $('zoomIn').addEventListener('click', () => zoomAt(W / 2, H / 2, 1.4));
  $('zoomOut').addEventListener('click', () => zoomAt(W / 2, H / 2, 1 / 1.4));
  $('zoomReal').addEventListener('click', () => zoomAt(W / 2, H / 2, PX_PER_MM / view.s));
  $('fitRect').addEventListener('click', fitRect);
  $('centreRect').addEventListener('click', () => {
    const [cx, cy] = toWorld(W / 2, H / 2);
    applyRect({ ...rect, cx, cy });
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
