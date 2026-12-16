// The "hat" aperiodic monotile (Smith, Myers, Kaplan, Goodman-Strauss, 2023).
// The hat tiling is built by repeated substitution of four "metatiles"
// (H, T, P, F). Each metatile is a group of hats or of smaller metatiles.
//
// Ported from hatviz by Craig S. Kaplan (https://github.com/isohedral/hatviz),
// BSD 3-Clause License, Copyright (c) 2023, Craig S. Kaplan. The substitution
// rules and constants below come from that code. The licence text is
// reproduced in LICENSE-hatviz.txt.
//
// All coordinates here are in "hat units": the short edge of the hat is 1 and
// the long edge is sqrt(3). Callers scale to millimetres.
(function (root) {
  'use strict';

  const hr3 = Math.sqrt(3) / 2;
  const ident = [1, 0, 0, 0, 1, 0];

  const pt = (x, y) => ({ x, y });
  const hexPt = (x, y) => pt(x + 0.5 * y, hr3 * y);

  // Affine matrices are [a, b, tx, c, d, ty].
  function inv(T) {
    const det = T[0] * T[4] - T[1] * T[3];
    return [T[4] / det, -T[1] / det, (T[1] * T[5] - T[2] * T[4]) / det,
      -T[3] / det, T[0] / det, (T[2] * T[3] - T[0] * T[5]) / det];
  }
  function mul(A, B) {
    return [
      A[0] * B[0] + A[1] * B[3], A[0] * B[1] + A[1] * B[4], A[0] * B[2] + A[1] * B[5] + A[2],
      A[3] * B[0] + A[4] * B[3], A[3] * B[1] + A[4] * B[4], A[3] * B[2] + A[4] * B[5] + A[5],
    ];
  }
  const padd = (p, q) => pt(p.x + q.x, p.y + q.y);
  const psub = (p, q) => pt(p.x - q.x, p.y - q.y);
  const trot = (ang) => { const c = Math.cos(ang), s = Math.sin(ang); return [c, -s, 0, s, c, 0]; };
  const ttrans = (tx, ty) => [1, 0, tx, 0, 1, ty];
  const rotAbout = (p, ang) => mul(ttrans(p.x, p.y), mul(trot(ang), ttrans(-p.x, -p.y)));
  const transPt = (M, P) => pt(M[0] * P.x + M[1] * P.y + M[2], M[3] * P.x + M[4] * P.y + M[5]);
  const matchSeg = (p, q) => [q.x - p.x, p.y - q.y, p.x, q.y - p.y, q.x - p.x, p.y];
  const matchTwo = (p1, q1, p2, q2) => mul(matchSeg(p2, q2), inv(matchSeg(p1, q1)));
  function intersect(p1, q1, p2, q2) {
    const d = (q2.y - p2.y) * (q1.x - p1.x) - (q2.x - p2.x) * (q1.y - p1.y);
    const uA = ((q2.x - p2.x) * (p1.y - p2.y) - (q2.y - p2.y) * (p1.x - p2.x)) / d;
    return pt(p1.x + uA * (q1.x - p1.x), p1.y + uA * (q1.y - p1.y));
  }

  const hatOutline = [
    hexPt(0, 0), hexPt(-1, -1), hexPt(0, -2), hexPt(2, -2),
    hexPt(2, -1), hexPt(4, -2), hexPt(5, -1), hexPt(4, 0),
    hexPt(3, 0), hexPt(2, 2), hexPt(0, 3), hexPt(0, 2),
    hexPt(-1, 2)];

  // A single hat. The label says which metatile type it came from; the hats
  // labelled 'H1' are the mirror images (the tiling needs both).
  class HatTile { constructor(label) { this.label = label; } }

  // A group of transformed children (hats or smaller metatiles) and an outline.
  class MetaTile {
    constructor(shape) { this.shape = shape; this.children = []; }
    addChild(T, geom) { this.children.push({ T, geom }); }
    evalChild(n, i) { return transPt(this.children[n].T, this.children[n].geom.shape[i]); }
    recentre() {
      let cx = 0, cy = 0;
      for (const p of this.shape) { cx += p.x; cy += p.y; }
      cx /= this.shape.length; cy /= this.shape.length;
      const tr = pt(-cx, -cy);
      for (let i = 0; i < this.shape.length; i++) this.shape[i] = padd(this.shape[i], tr);
      const M = ttrans(-cx, -cy);
      for (const ch of this.children) ch.T = mul(M, ch.T);
    }
  }

  const H1_hat = new HatTile('H1');
  const H_hat = new HatTile('H');
  const T_hat = new HatTile('T');
  const P_hat = new HatTile('P');
  const F_hat = new HatTile('F');

  function makeInit() {
    const H_outline = [pt(0, 0), pt(4, 0), pt(4.5, hr3), pt(2.5, 5 * hr3), pt(1.5, 5 * hr3), pt(-0.5, hr3)];
    const H = new MetaTile(H_outline);
    H.addChild(matchTwo(hatOutline[5], hatOutline[7], H_outline[5], H_outline[0]), H_hat);
    H.addChild(matchTwo(hatOutline[9], hatOutline[11], H_outline[1], H_outline[2]), H_hat);
    H.addChild(matchTwo(hatOutline[5], hatOutline[7], H_outline[3], H_outline[4]), H_hat);
    H.addChild(mul(ttrans(2.5, hr3), mul([-0.5, -hr3, 0, hr3, -0.5, 0], [0.5, 0, 0, 0, -0.5, 0])), H1_hat);

    const T = new MetaTile([pt(0, 0), pt(3, 0), pt(1.5, 3 * hr3)]);
    T.addChild([0.5, 0, 0.5, 0, 0.5, hr3], T_hat);

    const P = new MetaTile([pt(0, 0), pt(4, 0), pt(3, 2 * hr3), pt(-1, 2 * hr3)]);
    P.addChild([0.5, 0, 1.5, 0, 0.5, hr3], P_hat);
    P.addChild(mul(ttrans(0, 2 * hr3), mul([0.5, hr3, 0, -hr3, 0.5, 0], [0.5, 0, 0, 0, 0.5, 0])), P_hat);

    const F = new MetaTile([pt(0, 0), pt(3, 0), pt(3.5, hr3), pt(3, 2 * hr3), pt(-1, 2 * hr3)]);
    F.addChild([0.5, 0, 1.5, 0, 0.5, hr3], F_hat);
    F.addChild(mul(ttrans(0, 2 * hr3), mul([0.5, hr3, 0, -hr3, 0.5, 0], [0.5, 0, 0, 0, 0.5, 0])), F_hat);

    return [H, T, P, F];
  }

  function constructPatch(H, T, P, F) {
    const rules = [
      ['H'], [0, 0, 'P', 2], [1, 0, 'H', 2], [2, 0, 'P', 2], [3, 0, 'H', 2], [4, 4, 'P', 2],
      [0, 4, 'F', 3], [2, 4, 'F', 3], [4, 1, 3, 2, 'F', 0], [8, 3, 'H', 0], [9, 2, 'P', 0],
      [10, 2, 'H', 0], [11, 4, 'P', 2], [12, 0, 'H', 2], [13, 0, 'F', 3], [14, 2, 'F', 1],
      [15, 3, 'H', 4], [8, 2, 'F', 1], [17, 3, 'H', 0], [18, 2, 'P', 0], [19, 2, 'H', 2],
      [20, 4, 'F', 3], [20, 0, 'P', 2], [22, 0, 'H', 2], [23, 4, 'F', 3], [23, 0, 'F', 3],
      [16, 0, 'P', 2], [9, 4, 0, 2, 'T', 2], [4, 0, 'F', 3]];
    const ret = new MetaTile([]);
    const shapes = { H, T, P, F };
    for (const r of rules) {
      if (r.length === 1) {
        ret.addChild(ident, shapes[r[0]]);
      } else if (r.length === 4) {
        const poly = ret.children[r[0]].geom.shape;
        const Tm = ret.children[r[0]].T;
        const Pp = transPt(Tm, poly[(r[1] + 1) % poly.length]);
        const Q = transPt(Tm, poly[r[1]]);
        const nshp = shapes[r[2]], npoly = nshp.shape;
        ret.addChild(matchTwo(npoly[r[3]], npoly[(r[3] + 1) % npoly.length], Pp, Q), nshp);
      } else {
        const chP = ret.children[r[0]], chQ = ret.children[r[2]];
        const Pp = transPt(chQ.T, chQ.geom.shape[r[3]]);
        const Q = transPt(chP.T, chP.geom.shape[r[1]]);
        const nshp = shapes[r[4]], npoly = nshp.shape;
        ret.addChild(matchTwo(npoly[r[5]], npoly[(r[5] + 1) % npoly.length], Pp, Q), nshp);
      }
    }
    return ret;
  }

  function constructMetatiles(patch) {
    const bps1 = patch.evalChild(8, 2);
    const bps2 = patch.evalChild(21, 2);
    const rbps = transPt(rotAbout(bps1, -2.0 * Math.PI / 3.0), bps2);
    const p72 = patch.evalChild(7, 2);
    const p252 = patch.evalChild(25, 2);
    const llc = intersect(bps1, rbps, patch.evalChild(6, 2), p72);
    let w = psub(patch.evalChild(6, 2), llc);

    const Ho = [llc, bps1];
    w = transPt(trot(-Math.PI / 3), w);
    Ho.push(padd(Ho[1], w));
    Ho.push(patch.evalChild(14, 2));
    w = transPt(trot(-Math.PI / 3), w);
    Ho.push(psub(Ho[3], w));
    Ho.push(patch.evalChild(6, 2));
    const nH = new MetaTile(Ho);
    for (const ch of [0, 9, 16, 27, 26, 6, 1, 8, 10, 15]) nH.addChild(patch.children[ch].T, patch.children[ch].geom);

    const nP = new MetaTile([p72, padd(p72, psub(bps1, llc)), bps1, llc]);
    for (const ch of [7, 2, 3, 4, 28]) nP.addChild(patch.children[ch].T, patch.children[ch].geom);

    const nF = new MetaTile([bps2, patch.evalChild(24, 2), patch.evalChild(25, 0), p252, padd(p252, psub(llc, bps1))]);
    for (const ch of [21, 20, 22, 23, 24, 25]) nF.addChild(patch.children[ch].T, patch.children[ch].geom);

    const AAA = Ho[2];
    const BBB = padd(Ho[1], psub(Ho[4], Ho[5]));
    const CCC = transPt(rotAbout(BBB, -Math.PI / 3), AAA);
    const nT = new MetaTile([BBB, CCC, AAA]);
    nT.addChild(patch.children[11].T, patch.children[11].geom);

    nH.recentre(); nP.recentre(); nF.recentre(); nT.recentre();
    return [nH, nT, nP, nF];
  }

  // levels[n] = [H, T, P, F] metatiles after n substitutions (n = 0 is the
  // starting set). Built on demand and kept.
  const levels = [makeInit()];
  function metatilesAt(n) {
    while (levels.length <= n) levels.push(constructMetatiles(constructPatch(...levels[levels.length - 1])));
    return levels[n];
  }

  const area = (pts) => {
    let a = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x + pts[i].x) * (pts[j].y - pts[i].y);
    return Math.abs(a) / 2;
  };
  const HAT_AREA = area(hatOutline);

  // Distance from the origin to the nearest edge of the polygon (it is centred
  // near the origin), used as the radius that is certainly covered.
  function inradius(shape) {
    let best = Infinity;
    for (let i = 0; i < shape.length; i++) {
      const a = shape[i], b = shape[(i + 1) % shape.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      best = Math.min(best, Math.abs(a.x * b.y - a.y * b.x) / len);
    }
    return best;
  }

  // The largest level we use, and the radius (hat units) it covers.
  const MAX_LEVEL = 9;
  function coverRadius(n) { return inradius(metatilesAt(n)[0].shape); }

  // Level needed to cover `radius` hat units, or null if it is out of reach.
  function levelFor(radius) {
    for (let n = 1; n <= MAX_LEVEL; n++) if (coverRadius(n) >= radius) return n;
    return null;
  }

  // Hats that may touch the box {x0, y0, x1, y1} (in hat units), as
  // [{ mirrored, T }] where T maps hat outline coordinates into the box's frame.
  // Hats can poke out of a metatile's outline, by more for bigger metatiles,
  // so the prune test pads each outline by part of its own size.
  const MARGIN = 3, MARGIN_FRAC = 0.3;
  function collect(level, box) {
    const out = [];
    const top = metatilesAt(level)[0];
    const walk = (g, S) => {
      if (g instanceof HatTile) { out.push({ mirrored: g.label === 'H1', T: S }); return; }
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of g.shape) {
        const q = transPt(S, p);
        if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y;
      }
      const m = MARGIN + MARGIN_FRAC * Math.max(x1 - x0, y1 - y0);
      if (x1 + m < box.x0 || x0 - m > box.x1 || y1 + m < box.y0 || y0 - m > box.y1) return;
      for (const ch of g.children) walk(ch.geom, mul(S, ch.T));
    };
    walk(top, ident);
    return out;
  }

  root.Hat = {
    outline: hatOutline.map((p) => [p.x, p.y]),
    AREA: HAT_AREA,
    SHORT: 1,
    LONG: Math.sqrt(3),
    MAX_LEVEL,
    levelFor,
    coverRadius,
    collect,
    transform: (T, p) => [T[0] * p[0] + T[1] * p[1] + T[2], T[3] * p[0] + T[4] * p[1] + T[5]],
  };
})(typeof window !== 'undefined' ? window : globalThis);
