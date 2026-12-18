import { parsePath } from "./geometry.mjs";

const MM = 0.0254;

const unwrap = (p) => (Array.isArray(p) ? p : p && typeof p === "object" ? p.complexPolygon ?? p.polygon ?? p.path ?? [] : []);

function box(points) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}

function overlap(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const area = (r) => Math.max((r[2] - r[0]) * (r[3] - r[1]), 1e-9);
  return (w * h) / Math.max(area(a), area(b));
}

function unitOf(rings, raw) {
  const copper = box([...(raw.pads || []).map((p) => [p.x, p.y]), ...(raw.vias || []).map((v) => [v.x, v.y]), ...(raw.tracks || []).flatMap((t) => [[t.x1, t.y1], [t.x2, t.y2]])]);
  const fills = box(rings.flat());
  if (!copper || !fills) return 10 * MM;
  const scaled = (k) => fills.map((v) => v * k);
  return overlap(scaled(MM), copper) >= overlap(scaled(10 * MM), copper) ? MM : 10 * MM;
}

export function fromEasyEda(raw) {
  const parsed = (raw.fills || []).map((f) => ({ f, rings: parsePath(unwrap(f.path)) })).filter((p) => p.rings.length);
  const k = unitOf(parsed.flatMap((p) => p.rings), raw);
  const fills = parsed.map(({ f, rings }) => {
    const r = rings.map((ring) => ring.map(([x, y]) => [x * k, y * k]));
    return { id: f.id, net: f.net, layer: f.layer, outline: r[0], holes: r.slice(1) };
  });
  return { layers: raw.layers, tracks: raw.tracks, vias: raw.vias, pads: raw.pads, parts: raw.parts, fills };
}
