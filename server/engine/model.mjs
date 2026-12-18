import { parsePath } from "./geometry.mjs";

const MM = 0.0254;
const scale = (ring) => ring.map(([x, y]) => [x * MM, y * MM]);

export function fromEasyEda(raw) {
  const fills = [];
  for (const f of raw.fills || []) {
    const rings = parsePath(f.path).map(scale);
    if (!rings.length) continue;
    fills.push({ id: f.id, net: f.net, layer: f.layer, outline: rings[0], holes: rings.slice(1) });
  }
  return { layers: raw.layers, tracks: raw.tracks, vias: raw.vias, pads: raw.pads, parts: raw.parts, fills };
}
