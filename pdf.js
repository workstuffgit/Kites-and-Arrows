// Minimal PDF writer and the two-page kite/arrow template export.
// No external libraries: the PDF is assembled by hand, with all sizes in
// millimetres converted to PDF points (1 pt = 1/72 inch), so the printed
// shapes are true to size when printed at 100% / "Actual size".
(function (root) {
  'use strict';

  const PT = 72 / 25.4; // points per millimetre

  const PAPERS = {
    A4: [210, 297],
    A3: [297, 420],
    Letter: [215.9, 279.4],
    Legal: [215.9, 355.6],
  };

  const MARGIN = 12; // mm
  const HEADER = 36; // mm reserved for text at the top

  // Penrose matching rule as a 2-colouring of corners (verified against the
  // generated tiling). Corner order from Penrose.polygon: apex, side, tip/inner, side.
  // 1 = "black" corner, 0 = "white". Every edge joins one of each, and its
  // mark points from white to black.
  const CORNER_COLOUR = { kite: [1, 0, 1, 0], dart: [0, 1, 0, 1] };
  const FOOTER = 18; // mm reserved for the scale bar at the bottom

  const n = (v) => (Math.round(v * 1000) / 1000).toString();
  const mm1 = (v) => v.toFixed(1);
  // Escape a string for a PDF literal; non-ASCII is not expected except the
  // degree sign, written as WinAnsi octal \260.
  const pdfStr = (s) =>
    '(' + s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)').replace(/\u00b0/g, '\\260') + ')';
  // Rough Helvetica width (average glyph ~0.53 em), good enough for centring.
  const textWidth = (s, size) => s.length * size * 0.53;

  function hexToRgb(hex) {
    const v = parseInt(hex.replace('#', ''), 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255].map((c) => c.toFixed(3)).join(' ');
  }

  function insidePoly(pt, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  }

  function bbox(pts) {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }

  // Shape polygon in mm, rotated by `heading` degrees, with its bounding box at the origin.
  function shapeAt(kind, L, heading) {
    const pts = root.Penrose.polygon(kind, 0, 0, heading, L);
    const b = bbox(pts);
    return { pts: pts.map(([x, y]) => [x - b.x0, y - b.y0]), w: b.x1 - b.x0, h: b.y1 - b.y0 };
  }

  const GAP = 3; // mm between packed pieces, for cutting
  const LABEL_CLEAR = 8; // mm kept free around the labelled piece

  // One piece per page (the first) carries its edge lengths and corner angles.
  // Pieces too close to it for the labels are dropped from the page.
  function clearForLabels(polys) {
    if (polys.length < 2) return polys;
    const first = polys[0];
    return polys.filter((p, i) => i === 0 || root.Pack.polyDist(first, p) >= LABEL_CLEAR);
  }

  // Writes the length of every edge (in mm, without the unit) just outside the piece, and every corner
  // angle inside it, or just outside the corner when it does not fit within
  // `room` mm of the corner.
  function labelPiece(c, poly, size, room) {
    const k = poly.length;
    const put = (x, y, angle, str) => {
      const a = (angle * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
      c.push(`BT /F1 ${size} Tf ${n(co)} ${n(si)} ${n(-si)} ${n(co)} ${n(x * PT)} ${n(y * PT)} Tm ${pdfStr(str)} Tj ET`);
    };
    c.push('q 0 0 0 rg');
    for (let i = 0; i < k; i++) {
      const a = poly[i], b = poly[(i + 1) % k];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
      let nx = -uy, ny = ux;
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (insidePoly([mid[0] + nx * 0.5, mid[1] + ny * 0.5], poly)) { nx = -nx; ny = -ny; }
      let ang = (Math.atan2(uy, ux) * 180) / Math.PI;
      let dx = ux, dy = uy;
      if (ang > 90 || ang < -90) { ang += 180; dx = -dx; dy = -dy; }
      const str = mm1(len);
      const w = textWidth(str, size) / PT;
      // Baseline offset so the text sits ~1.5 mm outside the edge.
      const up = (dx * ny - dy * nx) > 0 ? 1.5 : 1.5 + (size * 0.7) / PT;
      put(mid[0] - (dx * w) / 2 + nx * up, mid[1] - (dy * w) / 2 + ny * up, ang, str);
    }
    for (let i = 0; i < k; i++) {
      const v = poly[i], p = poly[(i + k - 1) % k], q = poly[(i + 1) % k];
      const u1 = [p[0] - v[0], p[1] - v[1]], u2 = [q[0] - v[0], q[1] - v[1]];
      const l1 = Math.hypot(...u1), l2 = Math.hypot(...u2);
      let bx = u1[0] / l1 + u2[0] / l2, by = u1[1] / l1 + u2[1] / l2;
      const bl = Math.hypot(bx, by);
      bx /= bl; by /= bl;
      let inner = Math.acos(Math.max(-1, Math.min(1, (u1[0] * u2[0] + u1[1] * u2[1]) / (l1 * l2))));
      if (!insidePoly([v[0] + bx * 0.5, v[1] + by * 0.5], poly)) { bx = -bx; by = -by; inner = 2 * Math.PI - inner; }
      const str = `${Math.round((inner * 180) / Math.PI)}\u00b0`;
      const hw = textWidth(str, size) / PT / 2 + 1;
      let d = hw / Math.sin(Math.min(inner / 2, Math.PI / 2)) + 1.5;
      if (d > room) d = -(hw + 2.5); // no room inside: put it outside the corner
      put(v[0] + bx * d - hw + 1, v[1] + by * d - (size * 0.35) / PT, 0, str);
    }
    c.push('Q');
  }

  // Pack as many full-size pieces as fit, trying both page orientations.
  // Returns { W, H, polys } in page millimetres (origin bottom-left), or { error }.
  function layout(kind, L, paper) {
    const lay = packPage(kind, (h) => root.Penrose.polygon(kind, 0, 0, h, L), L, paper);
    if (!lay.error) return lay;
    const s = shapeAt(kind, L, 90);
    return { error: `${kind === 'kite' ? 'Kite' : 'Arrow'} is ${mm1(Math.min(s.w, s.h))} x ${mm1(Math.max(s.w, s.h))} mm` };
  }

  // Same, for any shape: `shape(heading)` gives the polygon turned by heading degrees.
  function packPage(key, shape, size, paper, headings) {
    const [pw, ph] = PAPERS[paper];
    let best = null;
    for (const [W, H] of [[pw, ph], [ph, pw]]) {
      const aw = W - 2 * MARGIN, ah = H - 2 * MARGIN - HEADER - FOOTER;
      if (aw <= 0 || ah <= 0) continue;
      const polys = root.Pack.pack(key, shape, size, GAP, aw, ah, headings);
      if (!best || polys.length > best.polys.length) best = { W, H, aw, ah, polys };
    }
    if (!best || !best.polys.length) return { error: 'does not fit' };
    // Centre the packed block in the free area.
    const b = bbox(best.polys.flat());
    const ox = MARGIN + (best.aw - (b.x1 - b.x0)) / 2 - b.x0;
    const oy = MARGIN + FOOTER + (best.ah - (b.y1 - b.y0)) / 2 - b.y0;
    best.polys = best.polys.map((p) => p.map(([x, y]) => [x + ox, y + oy]));
    return best;
  }

  function pageContent(kind, L, opts, lay) {
    const { W, H } = lay;
    const polys = clearForLabels(lay.polys);
    const S = L / root.Penrose.PHI;
    const count = polys.length;
    const c = [];
    const P = ([x, y]) => `${n(x * PT)} ${n(y * PT)}`;
    const text = (font, size, x, y, str) => c.push(`BT /${font} ${size} Tf ${n(x * PT)} ${n(y * PT)} Td ${pdfStr(str)} Tj ET`);

    // Shapes: outlines only, no fill, so the pieces print as clean cutting lines.
    c.push('q');
    c.push('0.5 w 1 j');
    c.push(`${opts.line} RG`);
    for (const poly of polys) {
      c.push(P(poly[0]) + ' m ' + poly.slice(1).map((p) => P(p) + ' l').join(' ') + ' h S');
    }
    c.push('Q');

    // Header text
    const plural = kind === 'kite' ? (count === 1 ? 'kite' : 'kites') : (count === 1 ? 'arrow' : 'arrows');
    const name = kind === 'kite' ? 'Kites' : 'Arrows (darts)';
    const angles = kind === 'kite' ? '72\u00b0, 72\u00b0, 72\u00b0, 144\u00b0' : '72\u00b0, 36\u00b0, 216\u00b0, 36\u00b0';
    const top = H - MARGIN;
    c.push('0 0 0 rg');
    text('F2', 16, MARGIN, top - 6, `${name}: ${count} on this page`);
    text('F1', 10, MARGIN, top - 12, `Long side ${mm1(L)} mm    Short side ${mm1(S)} mm    Angles ${angles}    Gap ${GAP} mm`);
    if (opts.cover) {
      const cv = opts.cover;
      const need = (kind === 'kite' ? cv.kites : cv.arrows).total;
      const what = kind === 'kite' ? 'kites' : 'arrows';
      const copies = Math.ceil(need / count);
      text('F2', 10, MARGIN, top - 17.5, need
        ? `The ${Math.round(cv.w)} x ${Math.round(cv.h)} mm rectangle needs ${need} ${what}: print ${copies} ${copies === 1 ? 'copy' : 'copies'} of this page.`
        : `The ${Math.round(cv.w)} x ${Math.round(cv.h)} mm rectangle needs no ${what}.`);
    } else {
      text('F1', 10, MARGIN, top - 17.5, 'No rectangle count (the rectangle was too large or invalid).');
    }
    text('F1', 9, MARGIN, top - 23, 'Print at 100% / "Actual size" (turn off "Fit to page"). Check the scale bar below with a ruler.');
    text('F1', 9, MARGIN, top - 28, 'Edge marks: two edges may touch only if they have the same mark (> long edge, >> short edge)');
    text('F1', 9, MARGIN, top - 32, 'and the arrows point the same way. This forces a true, non-repeating Penrose tiling.');

    // Matching marks: chevrons just inside each edge, pointing white -> black corner.
    const cols = CORNER_COLOUR[kind];
    const ch = Math.max(2, Math.min(5, L * 0.045)); // chevron size, mm
    const inset = ch * 0.9;
    c.push(`q ${opts.line} RG 0.9 w 1 J 1 j`);
    for (const poly of polys) for (let i = 0; i < 4; i++) {
      let a = poly[i], b = poly[(i + 1) % 4];
      if (cols[i] === 1) [a, b] = [b, a]; // point from the white corner to the black one
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
      let nx = -uy, ny = ux;
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (!insidePoly([mid[0] + nx * 0.5, mid[1] + ny * 0.5], poly)) { nx = -nx; ny = -ny; }
      const count = i === 0 || i === 3 ? 1 : 2; // edges 0 and 3 are the long sides
      for (let k = 0; k < count; k++) {
        const shift = (k - (count - 1) / 2) * ch * 0.7;
        const cx = mid[0] + ux * shift + nx * inset, cy = mid[1] + uy * shift + ny * inset;
        const tip = [cx + (ux * ch) / 2, cy + (uy * ch) / 2];
        const w1 = [cx - (ux * ch) / 2 + (nx * ch) / 2, cy - (uy * ch) / 2 + (ny * ch) / 2];
        const w2 = [cx - (ux * ch) / 2 - (nx * ch) / 2, cy - (uy * ch) / 2 - (ny * ch) / 2];
        c.push(`${P(w1)} m ${P(tip)} l ${P(w2)} l S`);
      }
    }
    c.push('Q');

    const labelSize = 8;
    labelPiece(c, polys[0], labelSize, L * 0.35);

    // Scale bar
    const bar = W - 2 * MARGIN >= 120 ? 100 : 50;
    const by0 = MARGIN + 6;
    c.push('0 0 0 RG 0.5 w');
    c.push(`${P([MARGIN, by0])} m ${P([MARGIN + bar, by0])} l S`);
    for (let i = 0; i <= bar; i += 10) {
      const t = i % 50 === 0 ? 3 : 1.5;
      c.push(`${P([MARGIN + i, by0])} m ${P([MARGIN + i, by0 + t])} l S`);
    }
    text('F1', 8, MARGIN, by0 - 4.5, `Scale check: this bar is ${bar} mm long. Labelled piece: edge lengths in mm, corner angles in degrees.`);

    return c.join('\n');
  }

  function buildPdf(pages) {
    // Objects: 1 catalog, 2 pages, 3/4 fonts, then (page, content) pairs.
    const objs = [];
    const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ');
    objs.push('<< /Type /Catalog /Pages 2 0 R >>');
    objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
    objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    pages.forEach((p, i) => {
      objs.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(p.W * PT)} ${n(p.H * PT)}] ` +
          `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`
      );
      objs.push(`<< /Length ${p.content.length} >>\nstream\n${p.content}\nendstream`);
    });

    let out = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n';
    const offsets = [];
    objs.forEach((o, i) => {
      offsets.push(out.length);
      out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (const off of offsets) out += String(off).padStart(10, '0') + ' 00000 n \n';
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
    return bytes;
  }

  // Returns { bytes } or { error }.
  // layout (optional): { rect: {x, y, w, h} in mm, items: [{kind, pts, x0, y0, x1, y1}] }
  function exportKiteArrow({ L, paper, kiteColor, arrowColor, lineColor, cover, layout: plan }) {
    const pages = [];
    const errors = [];
    for (const kind of ['kite', 'dart']) {
      const lay = layout(kind, L, paper);
      if (lay.error) { errors.push(lay.error); continue; }
      const content = pageContent(kind, L, {
        line: hexToRgb(lineColor),
        fill: hexToRgb(kind === 'kite' ? kiteColor : arrowColor),
        cover: cover || null,
      }, lay);
      pages.push({ W: lay.W, H: lay.H, content });
    }
    if (errors.length) {
      const [pw, ph] = PAPERS[paper];
      return {
        error: `${errors.join('; ')}, which does not fit on ${paper} (${pw} x ${ph} mm) with margins. ` +
          'Choose a larger paper size or a shorter side length.',
      };
    }
    if (plan) pages.push(layoutPage(paper, plan, cover, { kiteColor, arrowColor, lineColor }));
    return { bytes: buildPdf(pages) };
  }

  // Overview page: the rectangle on the pattern, scaled to fit the page and
  // drawn like the screen (full colour inside, faded outside, dashed outline).
  function layoutPage(paper, plan, cover, colours) {
    const [pw, ph] = PAPERS[paper];
    const r = plan.rect;
    const landscape = r.w >= r.h;
    const W = landscape ? Math.max(pw, ph) : Math.min(pw, ph);
    const H = landscape ? Math.min(pw, ph) : Math.max(pw, ph);
    const head = 22, foot = 10;
    const ax = MARGIN, ay = MARGIN + foot, aw = W - 2 * MARGIN, ah = H - 2 * MARGIN - head - foot;

    const pad = 0.06 * Math.max(r.w, r.h);
    const vx0 = r.x - pad, vy0 = r.y - pad, vw = r.w + 2 * pad, vh = r.h + 2 * pad;
    const k = Math.min(aw / vw, ah / vh); // page mm per real mm
    const bx = ax + (aw - vw * k) / 2, by = ay + (ah - vh * k) / 2;
    // World y points down (like the screen); PDF y points up.
    const P = (x, y) => `${n((bx + (x - vx0) * k) * PT)} ${n((by + (vy0 + vh - y) * k) * PT)}`;

    const fade = (hex) => {
      const v = parseInt(hex.replace('#', ''), 16);
      return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((ch) => ((ch * 0.4 + 255 * 0.6) / 255).toFixed(3)).join(' ');
    };
    const visible = plan.items.filter((it) => it.x1 > vx0 && it.x0 < vx0 + vw && it.y1 > vy0 && it.y0 < vy0 + vh);
    const paths = (kind) => visible.filter((it) => it.kind === kind)
      .map((it) => it.pts.map((p, i) => P(p[0], p[1]) + (i ? ' l' : ' m')).join(' ') + ' h').join('\n');
    const kinds = plan.kinds || ['kite', 'dart'];
    const kitePath = paths(kinds[0]), dartPath = paths(kinds[1]);
    const lw = n(Math.max(0.15, Math.min(0.6, plan.L * k * 0.02)));

    const c = [];
    const pass = (kiteRgb, dartRgb, lineRgb) => {
      c.push(`${lw} w 1 j ${lineRgb} RG`);
      if (kitePath) c.push(`${kiteRgb} rg`, kitePath, 'B');
      if (dartPath) c.push(`${dartRgb} rg`, dartPath, 'B');
    };
    const rx = bx + (r.x - vx0) * k, ry = by + (vy0 + vh - (r.y + r.h)) * k;
    const rect = `${n(rx * PT)} ${n(ry * PT)} ${n(r.w * k * PT)} ${n(r.h * k * PT)} re`;

    // Faded surroundings, clipped to the drawing area.
    c.push('q', `${n(bx * PT)} ${n(by * PT)} ${n(vw * k * PT)} ${n(vh * k * PT)} re W n`);
    pass(fade(colours.kiteColor), fade(colours.arrowColor), fade(colours.lineColor));
    c.push('Q');
    // Full colour inside the rectangle.
    c.push('q', `${rect} W n`);
    pass(hexToRgb(colours.kiteColor), hexToRgb(colours.arrowColor), hexToRgb(colours.lineColor));
    c.push('Q');
    c.push('q 0.816 0.008 0.106 RG 1.2 w [5 3] 0 d', `${rect} S`, 'Q');

    // Text
    const text = (font, size, x, y, str) => c.push(`BT /${font} ${size} Tf ${n(x * PT)} ${n(y * PT)} Td ${pdfStr(str)} Tj ET`);
    const top = H - MARGIN;
    c.push('0 0 0 rg');
    text('F2', 16, MARGIN, top - 6, `Layout: ${Math.round(r.w)} x ${Math.round(r.h)} mm rectangle`);
    const names = plan.names || ['Kite', 'Arrow'];
    if (cover) {
      const [a, b] = plan.kinds ? [cover.hats, cover.mirrored] : [cover.kites, cover.arrows];
      const [na, nb] = plan.kinds ? ['hats', 'mirrored hats'] : ['kites', 'arrows'];
      text('F1', 10, MARGIN, top - 12,
        `${a.total} ${na} (${a.whole} whole, ${a.cut} cut)   and   ` +
        `${b.total} ${nb} (${b.whole} whole, ${b.cut} cut)   = ${a.total + b.total} pieces`);
    }
    const ratio = 1 / k;
    text('F1', 9, MARGIN, top - 17.5,
      `Scaled to fit the page (about 1:${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}), not real size. ` +
      (plan.sizeText || `Long side ${mm1(plan.L)} mm.`) + (plan.angle ? ` Rectangle turned ${Math.round(plan.angle * 10) / 10}\u00b0 on the pattern.` : ''));
    // Colour key
    const key = (x, rgb, label) => {
      c.push(`q ${rgb} rg ${hexToRgb(colours.lineColor)} RG 0.4 w ${n(x * PT)} ${n((MARGIN + 1) * PT)} ${n(5 * PT)} ${n(4 * PT)} re B Q`);
      text('F1', 9, x + 7, MARGIN + 1.8, label);
    };
    c.push('0 0 0 rg');
    key(MARGIN, hexToRgb(colours.kiteColor), names[0]);
    key(MARGIN + 25, hexToRgb(colours.arrowColor), names[1]);
    c.push('0 0 0 rg');
    text('F1', 9, MARGIN + (plan.kinds ? 75 : 55), MARGIN + 1.8, 'Faded parts lie outside the rectangle (dashed) and are cut off.');
    return { W, H, content: c.join('\n') };
  }

  // ---- Hat (einstein tile) --------------------------------------------------
  // Hat outline in mm with short edge s, turned by `heading` degrees and
  // mirrored if asked. The tiling uses both, so they get separate pages.
  function hatShape(s, heading, mirrored) {
    const a = (heading * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
    return root.Hat.outline.map(([x, y]) => {
      const mx = mirrored ? -x : x;
      return [(mx * co - y * si) * s, (mx * si + y * co) * s];
    });
  }

  function hatPageContent(mirrored, s, opts, lay) {
    const { W, H } = lay;
    const polys = clearForLabels(lay.polys);
    const count = polys.length;
    const c = [];
    const P = ([x, y]) => `${n(x * PT)} ${n(y * PT)}`;
    const text = (font, size, x, y, str) => c.push(`BT /${font} ${size} Tf ${n(x * PT)} ${n(y * PT)} Td ${pdfStr(str)} Tj ET`);

    c.push('q', '0.5 w 1 j', `${opts.line} RG`);
    for (const poly of polys) c.push(P(poly[0]) + ' m ' + poly.slice(1).map((p) => P(p) + ' l').join(' ') + ' h S');
    c.push('Q');
    labelPiece(c, polys[0], 7, s * 0.55);

    const what = mirrored ? 'mirrored hats' : 'hats';
    const top = H - MARGIN;
    c.push('0 0 0 rg');
    text('F2', 16, MARGIN, top - 6, `${mirrored ? 'Mirrored hats' : 'Hats'}: ${count} on this page`);
    text('F1', 10, MARGIN, top - 12, `Short edge ${mm1(s)} mm    Long edge ${mm1(s * Math.sqrt(3))} mm    13 sides    Gap ${GAP} mm`);
    if (opts.cover) {
      const cv = opts.cover;
      const need = (mirrored ? cv.mirrored : cv.hats).total;
      const copies = Math.ceil(need / count);
      text('F2', 10, MARGIN, top - 17.5, need
        ? `The ${Math.round(cv.w)} x ${Math.round(cv.h)} mm rectangle needs ${need} ${what}: print ${copies} ${copies === 1 ? 'copy' : 'copies'} of this page.`
        : `The ${Math.round(cv.w)} x ${Math.round(cv.h)} mm rectangle needs no ${what}.`);
    } else {
      text('F1', 10, MARGIN, top - 17.5, 'No rectangle count (the rectangle was too large or invalid).');
    }
    text('F1', 9, MARGIN, top - 23, 'Print at 100% / "Actual size" (turn off "Fit to page"). Check the scale bar below with a ruler.');
    text('F1', 9, MARGIN, top - 28, mirrored
      ? 'A mirrored hat is the same shape turned over. If your material looks the same on both sides,'
      : 'Every piece is the same shape. Place them as on the layout page; the pattern never repeats.');
    if (mirrored) text('F1', 9, MARGIN, top - 32, 'you can cut these from the hat page instead and flip them.');

    const bar = W - 2 * MARGIN >= 120 ? 100 : 50;
    const by0 = MARGIN + 6;
    c.push('0 0 0 RG 0.5 w');
    c.push(`${P([MARGIN, by0])} m ${P([MARGIN + bar, by0])} l S`);
    for (let i = 0; i <= bar; i += 10) {
      const t = i % 50 === 0 ? 3 : 1.5;
      c.push(`${P([MARGIN + i, by0])} m ${P([MARGIN + i, by0 + t])} l S`);
    }
    text('F1', 8, MARGIN, by0 - 4.5, `Scale check: this bar is ${bar} mm long. Labelled piece: edge lengths in mm, corner angles in degrees.`);
    return c.join('\n');
  }

  // Returns { bytes } or { error }. s = short edge in mm.
  function exportHat({ s, paper, hatColor, mirrorColor, lineColor, cover, layout: plan }) {
    const pages = [];
    for (const mirrored of [false, true]) {
      // The hat sits on a hexagonal grid, so 30 degree steps cover every useful turn.
      const lay = packPage(mirrored ? 'hatm' : 'hat', (h) => hatShape(s, h, mirrored), 4 * s, paper, [0, 30, 60, 90, 120, 150]);
      if (lay.error) {
        const b = bbox(hatShape(s, 0, false));
        const [pw, ph] = PAPERS[paper];
        return {
          error: `A hat is about ${mm1(b.x1 - b.x0)} x ${mm1(b.y1 - b.y0)} mm, which does not fit on ${paper} ` +
            `(${pw} x ${ph} mm) with margins. Choose a larger paper size or a shorter edge.`,
        };
      }
      pages.push({ W: lay.W, H: lay.H, content: hatPageContent(mirrored, s, { line: hexToRgb(lineColor), cover: cover || null }, lay) });
    }
    if (plan) {
      pages.push(layoutPage(paper, {
        ...plan, kinds: ['hat', 'hatm'], names: ['Hat', 'Mirrored hat'],
        sizeText: `Short edge ${mm1(s)} mm, long edge ${mm1(s * Math.sqrt(3))} mm.`,
      }, cover, { kiteColor: hatColor, arrowColor: mirrorColor, lineColor }));
    }
    return { bytes: buildPdf(pages) };
  }

  root.KitePdf = { exportKiteArrow, exportHat, PAPERS };
})(typeof window !== 'undefined' ? window : globalThis);
