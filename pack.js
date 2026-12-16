// Packs as many copies of one shape as possible into a rectangle (a page),
// keeping a gap between pieces for cutting. Tries lattice packings of the
// shape at several rotations, both on its own and as interlocking pairs (one
// copy turned 180 degrees), and keeps the arrangement that fits the most.
(function (root) {
  'use strict';

  // ---- Geometry ------------------------------------------------------------
  function bb(pts) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return { x0, y0, x1, y1 };
  }
  const piece = (pts) => ({ pts, b: bb(pts) });
  const move = (p, dx, dy) => ({
    pts: p.pts.map(([x, y]) => [x + dx, y + dy]),
    b: { x0: p.b.x0 + dx, y0: p.b.y0 + dy, x1: p.b.x1 + dx, y1: p.b.y1 + dy },
  });
  const moveAll = (set, dx, dy) => set.map((p) => move(p, dx, dy));

  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  function segsCross(a, b, c, d) {
    const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  }
  function ptSeg(p, a, b) {
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy)));
    return Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy);
  }
  function inside(pt, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  // Smallest distance between two polygons (0 if they overlap).
  function polyDist(P, Q) {
    let d = Infinity;
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length];
      for (let j = 0; j < Q.length; j++) {
        const c = Q[j], e = Q[(j + 1) % Q.length];
        if (segsCross(a, b, c, e)) return 0;
        d = Math.min(d, ptSeg(a, c, e), ptSeg(b, c, e), ptSeg(c, a, b), ptSeg(e, a, b));
      }
    }
    if (inside(P[0], Q) || inside(Q[0], P)) return 0;
    return d;
  }
  // True if every piece of A is at least `gap` from every piece of B.
  function apart(A, B, gap) {
    for (const p of A) {
      for (const q of B) {
        if (q.b.x0 - p.b.x1 >= gap || p.b.x0 - q.b.x1 >= gap || q.b.y0 - p.b.y1 >= gap || p.b.y0 - q.b.y1 >= gap) continue;
        if (polyDist(p.pts, q.pts) < gap - 1e-9) return false;
      }
    }
    return true;
  }

  // Smallest t >= 0 such that B moved by (bx + ux*t, by + uy*t) stays clear of A.
  // Scans down from a separated position, then refines with bisection, so the
  // result is always a position that was actually tested clear.
  function minShift(A, B, bx, by, ux, uy, gap, step, tMax) {
    const clear = (t) => apart(A, moveAll(B, bx + ux * t, by + uy * t), gap);
    let pass = tMax, t = tMax - step;
    while (t >= 0 && clear(t)) { pass = t; t -= step; }
    if (t < 0) return clear(0) ? 0 : pass;
    let lo = t, hi = pass;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (clear(mid)) hi = mid; else lo = mid;
    }
    return hi;
  }

  function setBox(set) {
    return {
      x0: Math.min(...set.map((p) => p.b.x0)), y0: Math.min(...set.map((p) => p.b.y0)),
      x1: Math.max(...set.map((p) => p.b.x1)), y1: Math.max(...set.map((p) => p.b.y1)),
    };
  }

  // Lattice of a cluster: copies at j*(dx, 0) + i*(sx, dy).
  function lattice(C, gap, step) {
    const cb = setBox(C);
    const tMax = 2 * Math.hypot(cb.x1 - cb.x0, cb.y1 - cb.y0) + gap + 1;
    const dx = minShift(C, C, 0, 0, 1, 0, gap, step, tMax);
    const row = [-3, -2, -1, 0, 1, 2, 3].flatMap((j) => moveAll(C, j * dx, 0));
    const options = [];
    for (let k = 0; k < 12; k++) {
      const sx = (dx * k) / 12;
      options.push({ sx, dy: minShift(row, C, sx, 0, 0, 1, gap, step, tMax) });
    }
    options.sort((a, b) => a.dy - b.dy);
    for (const { sx, dy } of options) {
      let ok = true;
      for (let a = -3; a <= 3 && ok; a++) {
        for (let b = -3; b <= 3 && ok; b++) {
          if (a === 0 && b === 0) continue;
          ok = apart(C, moveAll(C, a * dx + b * sx, b * dy), gap);
        }
      }
      if (ok) return { C, cb, dx, sx, dy };
    }
    return null;
  }

  // Place lattice copies inside [0, aw] x [0, ah]; returns the polygons that fit whole.
  function fill(lat, aw, ah) {
    const { C, cb, dx, sx, dy } = lat;
    let best = [];
    for (let ok = 0; ok < 6; ok++) {
      for (let ol = 0; ol < 4; ol++) {
        const ox = -cb.x0 - (dx * ok) / 6, oy = -cb.y0 - (dy * ol) / 4;
        const out = [];
        const iMin = Math.floor((-cb.y1 - oy) / dy) - 1, iMax = Math.ceil((ah - cb.y0 - oy) / dy) + 1;
        for (let i = iMin; i <= iMax; i++) {
          const rx = ox + i * sx, ry = oy + i * dy;
          const jMin = Math.floor((-cb.x1 - rx) / dx) - 1, jMax = Math.ceil((aw - cb.x0 - rx) / dx) + 1;
          for (let j = jMin; j <= jMax; j++) {
            const x = rx + j * dx;
            for (const p of C) {
              if (p.b.x0 + x >= 0 && p.b.x1 + x <= aw && p.b.y0 + ry >= 0 && p.b.y1 + ry <= ah) {
                out.push(p.pts.map(([px, py]) => [px + x, py + ry]));
              }
            }
          }
        }
        if (out.length > best.length) best = out;
      }
    }
    return best;
  }

  // All candidate lattices for a shape. `shapeAt(heading)` returns the polygon.
  const cache = new Map();
  // `headings`: the rotations to try, in degrees (default every 18 degrees up to 180).
  function lattices(key, shapeAt, size, gap, headings) {
    const ck = `${key}|${size}|${gap}`;
    if (cache.has(ck)) return cache.get(ck);
    const step = size / 40;
    const list = [];
    for (const h of headings || [0, 18, 36, 54, 72, 90, 108, 126, 144, 162]) {
      const P = piece(shapeAt(h));
      const Q0 = piece(shapeAt(h + 180));
      const single = lattice([P], gap, step);
      if (single) list.push(single);
      // Interlocking pairs: slide the turned copy in from the right at several heights.
      const pb = P.b, qb = Q0.b;
      const tMax = 2 * (Math.hypot(pb.x1 - pb.x0, pb.y1 - pb.y0) + gap + 1);
      const pairs = [];
      for (let k = 0; k <= 10; k++) {
        const qy = pb.y0 - qb.y0 + ((k - 5) / 5) * (pb.y1 - pb.y0);
        const qx = minShift([P], [Q0], pb.x0 - qb.x0 - tMax / 2, qy, 1, 0, gap, step, tMax);
        pairs.push({ qx: pb.x0 - qb.x0 - tMax / 2 + qx, qy, w: Math.max(pb.x1, qb.x1 + pb.x0 - qb.x0 - tMax / 2 + qx) });
      }
      pairs.sort((a, b) => a.w - b.w);
      for (const pr of pairs.slice(0, 3)) {
        const lat = lattice([P, move(Q0, pr.qx, pr.qy)], gap, step);
        if (lat) list.push(lat);
      }
      // Edge-to-edge pairs: the copy turned 180 degrees about an edge midpoint
      // (how any quadrilateral tiles the plane), pushed out by the gap.
      const pts = P.pts;
      for (let e = 0; e < pts.length; e++) {
        const a = pts[e], b = pts[(e + 1) % pts.length];
        const mx = a[0] + b[0], my = a[1] + b[1]; // 2 x midpoint
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        let nx = (b[1] - a[1]) / len, ny = (a[0] - b[0]) / len;
        if (inside([mx / 2 + nx * 1e-3 * size, my / 2 + ny * 1e-3 * size], pts)) { nx = -nx; ny = -ny; }
        const Q = piece(pts.map(([x, y]) => [mx - x + nx * gap, my - y + ny * gap]));
        if (!apart([P], [Q], gap)) continue;
        const lat = lattice([P, Q], gap, step);
        if (lat) list.push(lat);
      }
    }
    cache.set(ck, list);
    return list;
  }

  // Best packing of the shape in an aw x ah area. Returns an array of polygons.
  function pack(key, shapeAt, size, gap, aw, ah, headings) {
    let best = [];
    for (const lat of lattices(key, shapeAt, size, gap, headings)) {
      const got = fill(lat, aw, ah);
      if (got.length > best.length) best = got;
    }
    return best;
  }

  root.Pack = { pack, polyDist };
})(typeof window !== 'undefined' ? window : globalThis);
