// Penrose P2 tiling (kites and arrows/darts) by inflation.
// Port of the algorithm in CPython's turtledemo/penrose.py: each tile is
// recursively replaced by smaller kites and darts, and duplicate tiles
// (produced by neighbouring parents) are removed by position and heading.
(function (root) {
  'use strict';

  const PHI = (1 + Math.sqrt(5)) / 2;
  const F = 1 / PHI;
  const D = 2 * Math.cos((3 * Math.PI) / 10);
  const RAD = Math.PI / 180;

  function fd(t, l) {
    t.x += l * Math.cos(t.h * RAD);
    t.y += l * Math.sin(t.h * RAD);
  }

  function makeTiler(out, keep) {
    function kite(t, l, n) {
      if (keep && !keep(t.x, t.y, 2 * l)) return;
      if (n === 0) {
        out('kite', t.x, t.y, t.h, l);
        return;
      }
      const x0 = t.x, y0 = t.y, h0 = t.h;
      const fl = F * l;
      t.h += 36;
      dart(t, fl, n - 1);
      fd(t, l);
      t.h -= 144;
      kite(t, fl, n - 1);
      t.h += 18;
      fd(t, l * D);
      t.h -= 162;
      kite(t, fl, n - 1);
      t.h += 36;
      fd(t, l);
      t.h -= 180;
      dart(t, fl, n - 1);
      t.x = x0; t.y = y0; t.h = h0;
    }

    function dart(t, l, n) {
      if (keep && !keep(t.x, t.y, 2 * l)) return;
      if (n === 0) {
        out('dart', t.x, t.y, t.h, l);
        return;
      }
      const x0 = t.x, y0 = t.y, h0 = t.h;
      const fl = F * l;
      kite(t, fl, n - 1);
      t.h += 36;
      fd(t, l);
      t.h -= 180;
      dart(t, fl, n - 1);
      t.h += 54;
      fd(t, l * D);
      t.h -= 126;
      dart(t, fl, n - 1);
      t.x = x0; t.y = y0; t.h = h0;
    }

    return { kite, dart };
  }

  // Corner points of a kite or dart whose apex (72 degree corner) is at (x, y),
  // with its axis pointing along heading h, and long side l.
  function polygon(kind, x, y, h, l) {
    const t = { x, y, h };
    const fl = F * l;
    const pts = [[x, y]];
    const step = (turn, len) => {
      t.h += turn;
      fd(t, len);
      pts.push([t.x, t.y]);
    };
    if (kind === 'kite') {
      step(36, l); step(-108, fl); step(-36, fl);
    } else {
      step(36, l); step(-144, fl); step(36, fl);
    }
    return pts; // 4 corners; the 4th side returns to the apex
  }

  // Generate tiles with long side `size`, covering a disc of radius `radius`
  // around (cx, cy). `keep(x, y, r)` may prune subtrees that are off-screen.
  function generate(opts) {
    const { size, radius, cx = 0, cy = 0, start = 'sun', rotation = 0, keep } = opts;
    // The sun covers ~0.95 of its long side, the star much less.
    const cover = start === 'sun' ? 0.95 : 0.5;
    let levels = Math.max(0, Math.ceil(Math.log(radius / (cover * size)) / Math.log(PHI)));
    if (levels % 2 === 1) levels++; // even levels: the centre is always the chosen sun/star
    const L0 = size * Math.pow(PHI, levels);

    const seen = new Map();
    const out = (kind, x, y, h, l) => {
      const hk = (((Math.round(h / 18) % 20) + 20) % 20);
      const key = kind[0] + hk + ':' + Math.round(x * 100) + ':' + Math.round(y * 100);
      if (!seen.has(key)) seen.set(key, { kind, x, y, h, l });
    };
    const tiler = makeTiler(out, keep);
    const t = { x: cx, y: cy, h: rotation };
    for (let i = 0; i < 5; i++) {
      tiler[start === 'sun' ? 'kite' : 'dart'](t, L0, levels);
      t.h += 72;
    }
    return { tiles: Array.from(seen.values()), levels, coverRadius: cover * L0 };
  }

  // Signed-area-free polygon area (shoelace).
  function area(pts) {
    let a = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
    return Math.abs(a) / 2;
  }

  // Area of polygon `pts` inside the axis-aligned rectangle r = {x, y, w, h}.
  // Sutherland-Hodgman clipping; works for the non-convex arrow too because
  // the clip region (the rectangle) is convex, and area is all we need.
  function clippedArea(pts, r) {
    const edges = [
      (p) => p[0] >= r.x, (p) => p[0] <= r.x + r.w,
      (p) => p[1] >= r.y, (p) => p[1] <= r.y + r.h,
    ];
    const cross = [
      (a, b) => { const t = (r.x - a[0]) / (b[0] - a[0]); return [r.x, a[1] + t * (b[1] - a[1])]; },
      (a, b) => { const t = (r.x + r.w - a[0]) / (b[0] - a[0]); return [r.x + r.w, a[1] + t * (b[1] - a[1])]; },
      (a, b) => { const t = (r.y - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), r.y]; },
      (a, b) => { const t = (r.y + r.h - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), r.y + r.h]; },
    ];
    let poly = pts;
    for (let e = 0; e < 4 && poly.length; e++) {
      const inside = edges[e], out = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[(i + poly.length - 1) % poly.length], b = poly[i];
        const ia = inside(a), ib = inside(b);
        if (ib) {
          if (!ia) out.push(cross[e](a, b));
          out.push(b);
        } else if (ia) out.push(cross[e](a, b));
      }
      poly = out;
    }
    return poly.length >= 3 ? area(poly) : 0;
  }

  // Count the pieces needed to cover rectangle r. `items` have {kind, pts, area, x0, y0, x1, y1}.
  // A piece counts if any of its area is inside; it is "whole" if all of it is.
  function countCover(items, r, L) {
    const eps = 1e-6 * L * L;
    const res = {
      kites: { total: 0, whole: 0, cut: 0 }, arrows: { total: 0, whole: 0, cut: 0 },
      hats: { total: 0, whole: 0, cut: 0 }, mirrored: { total: 0, whole: 0, cut: 0 },
    };
    const bucket = { kite: res.kites, dart: res.arrows, hat: res.hats, hatm: res.mirrored };
    for (const it of items) {
      if (it.x1 <= r.x || it.x0 >= r.x + r.w || it.y1 <= r.y || it.y0 >= r.y + r.h) continue;
      const inside = it.x0 >= r.x && it.x1 <= r.x + r.w && it.y0 >= r.y && it.y1 <= r.y + r.h;
      const a = inside ? it.area : clippedArea(it.pts, r);
      if (a <= eps) continue;
      const c = bucket[it.kind];
      c.total++;
      if (a >= it.area - eps) c.whole++; else c.cut++;
    }
    return res;
  }

  root.Penrose = { PHI, generate, polygon, area, clippedArea, countCover };
})(typeof window !== 'undefined' ? window : globalThis);
