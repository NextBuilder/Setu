export const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

export function pointSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function orient(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

export function segmentsCross(a, b) {
  const d1 = orient(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1);
  const d2 = orient(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2);
  const d3 = orient(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1);
  const d4 = orient(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}

export function segmentSegment(a, b) {
  if (segmentsCross(a, b)) return 0;
  return Math.min(
    pointSegment(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2),
    pointSegment(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2),
    pointSegment(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2),
    pointSegment(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2),
  );
}

export function polygonArea(pts) {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
  return Math.abs(s) / 2;
}

export function bboxOf(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

export function insidePolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function polygonEdgeDistance(x, y, pts) {
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) best = Math.min(best, pointSegment(x, y, pts[j][0], pts[j][1], pts[i][0], pts[i][1]));
  return best;
}

export function makeFill(f) {
  const outline = f.outline || f.points;
  const holes = f.holes || [];
  return { ...f, outline, holes, bbox: bboxOf(outline), area: Math.max(0, polygonArea(outline) - holes.reduce((s, h) => s + polygonArea(h), 0)) };
}

export function fillContains(f, x, y, margin = 0) {
  const b = f.bbox;
  if (x < b.minX - margin || x > b.maxX + margin || y < b.minY - margin || y > b.maxY + margin) return false;
  let inside = insidePolygon(x, y, f.outline);
  for (const h of f.holes) if (insidePolygon(x, y, h)) inside = !inside;
  return inside;
}

export function fillDistance(f, x, y) {
  if (fillContains(f, x, y)) return 0;
  let d = polygonEdgeDistance(x, y, f.outline);
  for (const h of f.holes) d = Math.min(d, polygonEdgeDistance(x, y, h));
  return d;
}

export function capsuleTouchesFill(c, f, extra = 0) {
  const r = c.r + extra;
  const b = f.bbox;
  if (Math.max(c.x1, c.x2) < b.minX - r || Math.min(c.x1, c.x2) > b.maxX + r || Math.max(c.y1, c.y2) < b.minY - r || Math.min(c.y1, c.y2) > b.maxY + r) return false;
  if (fillContains(f, c.x1, c.y1) || fillContains(f, c.x2, c.y2)) return true;
  const seg = { x1: c.x1, y1: c.y1, x2: c.x2, y2: c.y2 };
  for (const ring of [f.outline, ...f.holes])
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
      if (segmentSegment(seg, { x1: ring[j][0], y1: ring[j][1], x2: ring[i][0], y2: ring[i][1] }) <= r) return true;
  return false;
}

export function capsuleGap(a, b) {
  return segmentSegment(a, b) - a.r - b.r;
}

export function samples(c, step) {
  const len = dist(c.x1, c.y1, c.x2, c.y2);
  const n = Math.max(1, Math.ceil(len / step));
  const out = [];
  for (let i = 0; i <= n; i++) out.push([c.x1 + ((c.x2 - c.x1) * i) / n, c.y1 + ((c.y2 - c.y1) * i) / n]);
  return { len, points: out };
}

export function padCapsule(p) {
  const w = p.w ?? p.d ?? 0.5;
  const h = p.h ?? p.d ?? 0.5;
  const r = Math.min(w, h) / 2;
  const half = Math.max(w, h) / 2 - r;
  const a = ((p.rotation || 0) * Math.PI) / 180 + (h > w ? Math.PI / 2 : 0);
  const dx = Math.cos(a) * half;
  const dy = Math.sin(a) * half;
  return { x1: p.x - dx, y1: p.y - dy, x2: p.x + dx, y2: p.y + dy, r };
}

export function parsePath(path) {
  if (!Array.isArray(path) || !path.length) return [];
  if (Array.isArray(path[0])) return path.map(parseRing).filter((r) => r.length >= 3);
  const r = parseRing(path);
  return r.length >= 3 ? [r] : [];
}

function parseRing(src) {
  const pts = [];
  let i = 0;
  let mode = "L";
  const num = (k) => Number(src[k]);
  while (i < src.length) {
    const t = src[i];
    if (typeof t === "string") {
      const u = t.toUpperCase();
      if (u === "R" && typeof src[i + 1] === "number") {
        const [x, y, w, h] = [num(i + 1), num(i + 2), num(i + 3), num(i + 4)];
        pts.push([x, y], [x + w, y], [x + w, y - h], [x, y - h]);
        i += 7;
        continue;
      }
      if (u === "CIRCLE") {
        const [cx, cy, r] = [num(i + 1), num(i + 2), num(i + 3)];
        for (let k = 0; k < 24; k++) pts.push([cx + r * Math.cos((k * Math.PI) / 12), cy + r * Math.sin((k * Math.PI) / 12)]);
        i += 4;
        continue;
      }
      if (u === "ARC" || u === "CARC") {
        const angle = num(i + 1);
        const [ex, ey] = [num(i + 2), num(i + 3)];
        const last = pts[pts.length - 1];
        if (last && Number.isFinite(angle) && Math.abs(angle) > 1e-6) arcPoints(last[0], last[1], ex, ey, angle, pts);
        else pts.push([ex, ey]);
        i += 4;
        mode = "L";
        continue;
      }
      mode = u;
      i++;
      continue;
    }
    if (typeof t === "number" && typeof src[i + 1] === "number") {
      if (mode === "L" || mode === "M") pts.push([t, src[i + 1]]);
      i += 2;
      continue;
    }
    i++;
  }
  if (pts.length > 1) {
    const [a, b] = [pts[0], pts[pts.length - 1]];
    if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) pts.pop();
  }
  return pts;
}

function arcPoints(sx, sy, ex, ey, angleDeg, out) {
  const a = (angleDeg * Math.PI) / 180;
  const chord = dist(sx, sy, ex, ey);
  if (chord < 1e-9) return;
  const r = chord / (2 * Math.sin(Math.abs(a) / 2));
  const mx = (sx + ex) / 2;
  const my = (sy + ey) / 2;
  const h = Math.sqrt(Math.max(0, r * r - (chord / 2) ** 2));
  const ux = (ex - sx) / chord;
  const uy = (ey - sy) / chord;
  const s = (a > 0 ? 1 : -1) * (Math.abs(a) > Math.PI ? -1 : 1);
  const cx = mx - s * h * uy;
  const cy = my + s * h * ux;
  const a0 = Math.atan2(sy - cy, sx - cx);
  const n = Math.max(2, Math.ceil(Math.abs(angleDeg) / 10));
  for (let k = 1; k <= n; k++) {
    const t = a0 + (a * k) / n;
    out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
  }
}
