import { dist, pointSegment, capsuleGap, capsuleTouchesFill, fillContains, makeFill, padCapsule, samples } from "./geometry.mjs";
import { ipc2152WidthMm, ipc2221WidthMm, ipc2152RiseC, viaCurrentA, OZ_MM, IPC_BASIS } from "./ipc.mjs";

const GROUND = /^(A|D|P|S|C|E)?GND\w*$|^VSS\w*$|^0V$|^EARTH$/i;
const POWER = /^(\+|-)?\d+V\d*\w*$|^\+|^V(CC|DD|BUS|IN|BAT|SYS|OUT|M|MOT|BUCK|LDO|IO|REF|USB|EXT|MAIN|PP|DC)\w*$|^\d+V\d+$|^AVDD|^DVDD|^PVDD|^VCORE/i;
const FAST = /USB|^D[PM]$|^D[+-]$|DP$|DM$|_DP|_DN|CLK|SCK|SCLK|XTAL|XIN|XOUT|OSC|MOSI|MISO|QSPI|SDIO|ETH|RGMII|RMII|MDI|LVDS|HDMI|MIPI|EMMC|DDR|PCIE|SWCLK|TCK/i;

export const netKind = (n) => (!n ? "none" : GROUND.test(n) ? "ground" : POWER.test(n) ? "power" : "signal");
export const isFast = (n, extra = []) => FAST.test(n || "") || extra.some((r) => new RegExp(r, "i").test(n || ""));

export function layerThickness(board, spec, layer) {
  const outer = layer === board.layers[0] || layer === board.layers[board.layers.length - 1];
  const oz = outer ? spec.copper?.outer_oz ?? board.copper?.outer_oz ?? 1 : spec.copper?.inner_oz ?? board.copper?.inner_oz ?? 0.5;
  return { mm: oz * OZ_MM, outer };
}

export function prepare(board) {
  const fills = (board.fills || []).map(makeFill);
  const items = [];
  for (const t of board.tracks || []) items.push({ kind: "track", id: t.id, net: t.net || "", layers: [t.layer], cap: { x1: t.x1, y1: t.y1, x2: t.x2, y2: t.y2, r: t.width / 2 }, src: t });
  for (const v of board.vias || []) items.push({ kind: "via", id: v.id, net: v.net || "", layers: "all", cap: { x1: v.x, y1: v.y, x2: v.x, y2: v.y, r: v.d / 2 }, src: v });
  for (const p of board.pads || []) items.push({ kind: "pad", id: p.id, net: p.net || "", layers: p.layers === "all" || p.layers?.includes?.("all") ? "all" : p.layers || ["top"], cap: padCapsule(p), src: p });
  fills.forEach((f, i) => items.push({ kind: "fill", id: f.id ?? `fill${i}`, net: f.net || "", layers: [f.layer], fill: f, src: f }));
  return { ...board, fills, items };
}

const onLayer = (it, l) => it.layers === "all" || it.layers.includes(l);
const shareLayer = (a, b) => a.layers === "all" || b.layers === "all" || a.layers.some((l) => b.layers.includes(l));

function itemBox(it) {
  if (it.fill) return it.fill.bbox;
  const c = it.cap;
  return { minX: Math.min(c.x1, c.x2) - c.r, maxX: Math.max(c.x1, c.x2) + c.r, minY: Math.min(c.y1, c.y2) - c.r, maxY: Math.max(c.y1, c.y2) + c.r };
}

function grid(items, cell = 2) {
  const g = new Map();
  items.forEach((it, idx) => {
    const b = itemBox(it);
    it.box = b;
    for (let gx = Math.floor(b.minX / cell); gx <= Math.floor(b.maxX / cell); gx++)
      for (let gy = Math.floor(b.minY / cell); gy <= Math.floor(b.maxY / cell); gy++) {
        const k = `${gx},${gy}`;
        (g.get(k) || g.set(k, []).get(k)).push(idx);
      }
  });
  return { g, cell };
}

function candidatePairs(items) {
  const { g } = grid(items);
  const seen = new Set();
  const pairs = [];
  for (const list of g.values())
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = Math.min(list[i], list[j]);
        const b = Math.max(list[i], list[j]);
        const k = a * 1e7 + b;
        if (seen.has(k)) continue;
        seen.add(k);
        pairs.push([a, b]);
      }
  return pairs;
}

function touches(a, b, tol = 0.001) {
  if (!shareLayer(a, b)) return false;
  if (a.fill && b.fill) {
    if (a.fill.layer !== b.fill.layer) return false;
    return a.fill.outline.some(([x, y]) => fillContains(b.fill, x, y)) || b.fill.outline.some(([x, y]) => fillContains(a.fill, x, y));
  }
  if (a.fill || b.fill) {
    const [f, c] = a.fill ? [a, b] : [b, a];
    if (!onLayer(c, f.fill.layer)) return false;
    return capsuleTouchesFill(c.cap, f.fill, tol);
  }
  return capsuleGap(a.cap, b.cap) <= tol;
}

class DSU {
  constructor(n) {
    this.p = Array.from({ length: n }, (_, i) => i);
  }
  find(x) {
    while (this.p[x] !== x) x = this.p[x] = this.p[this.p[x]];
    return x;
  }
  union(a, b) {
    this.p[this.find(a)] = this.find(b);
  }
}

export function connectivity(model) {
  const items = model.items;
  const dsu = new DSU(items.length);
  const shorts = [];
  for (const [i, j] of candidatePairs(items)) {
    const a = items[i];
    const b = items[j];
    if (!touches(a, b)) continue;
    if (a.net && b.net && a.net !== b.net) {
      if (a.kind === "pad" && b.kind === "pad" && a.src.ref === b.src.ref) continue;
      shorts.push({ nets: [a.net, b.net], items: [`${a.kind} ${a.src.ref ? `${a.src.ref}.${a.src.number}` : a.id}`, `${b.kind} ${b.src.ref ? `${b.src.ref}.${b.src.number}` : b.id}`], at: [r2(a.cap?.x1 ?? a.fill.outline[0][0]), r2(a.cap?.y1 ?? a.fill.outline[0][1])] });
      continue;
    }
    if (a.net === b.net && a.net) dsu.union(i, j);
  }
  const groups = new Map();
  items.forEach((it, i) => {
    if (!it.net) return;
    const root = dsu.find(i);
    (groups.get(root) || groups.set(root, []).get(root)).push(it);
  });
  const byNet = new Map();
  for (const g of groups.values()) (byNet.get(g[0].net) || byNet.set(g[0].net, []).get(g[0].net)).push(g);
  const unconnected = [];
  const dead = [];
  const islands = {};
  for (const [net, gs] of byNet) {
    const score = (g) => g.filter((x) => x.kind === "pad").length + g.reduce((s, x) => s + (x.fill?.area || 0), 0) / 100;
    gs.sort((a, b) => score(b) - score(a));
    islands[net] = gs;
    for (const g of gs.slice(1)) {
      const pads = g.filter((x) => x.kind === "pad");
      if (pads.length) unconnected.push({ net, pads: pads.map((p) => `${p.src.ref}.${p.src.number}`), at: [r2(pads[0].src.x), r2(pads[0].src.y)] });
      else dead.push({ net, items: g.map((x) => `${x.kind} ${x.id}`).slice(0, 6), count: g.length, at: g[0].cap ? [r2(g[0].cap.x1), r2(g[0].cap.y1)] : [r2(g[0].fill.outline[0][0]), r2(g[0].fill.outline[0][1])] });
    }
  }
  return { shorts, unconnected, dead, islands };
}

const r2 = (v) => Math.round(v * 100) / 100;
const r1 = (v) => Math.round(v * 10) / 10;

function railCurrents(spec) {
  const m = new Map();
  for (const r of spec.rails || []) if (r.net && Number(r.current_a) > 0) m.set(r.net, Number(r.current_a));
  return m;
}

export function powerGate(model, spec = {}) {
  const rise = spec.temp_rise_c ?? 20;
  const currents = railCurrents(spec);
  const nets = new Set([...(model.tracks || []), ...(model.pads || [])].map((x) => x.net).filter(Boolean));
  const findings = [];
  const report = [];
  const unknown = [...nets].filter((n) => netKind(n) !== "signal" && !currents.has(n) && netKind(n) !== "ground");
  if (unknown.length) findings.push({ severity: "blocked", rule: "current_unknown", nets: unknown, message: `No design current for ${unknown.join(", ")}.`, fix: "Add each rail's real maximum current with set_design_spec (rails), then run the check again." });
  const supplies = [...currents.entries()].filter(([n]) => netKind(n) === "power").map(([, i]) => i);
  if (supplies.length && ![...currents.keys()].some((n) => netKind(n) === "ground")) for (const g of [...nets].filter((n) => netKind(n) === "ground")) currents.set(g, Math.max(...supplies));
  for (const [net, current] of currents) {
    const tracks = (model.tracks || []).filter((t) => t.net === net);
    const fills = model.fills.filter((f) => f.net === net);
    let worst = null;
    let minW = Infinity;
    let maxRise = 0;
    let checked = 0;
    for (const t of tracks) {
      const s = samples({ x1: t.x1, y1: t.y1, x2: t.x2, y2: t.y2 }, 0.5);
      const covered = s.points.filter(([x, y]) => fills.some((f) => f.layer === t.layer && fillContains(f, x, y))).length / s.points.length;
      if (covered >= 0.8) continue;
      checked++;
      const th = layerThickness(model, spec, t.layer);
      const need2152 = ipc2152WidthMm(current, rise, th.mm);
      const need2221 = ipc2221WidthMm(current, rise, th.mm, th.outer);
      const status = t.width + 1e-6 >= need2152 ? "pass" : t.width + 1e-6 >= need2221 ? "warn" : "fail";
      const tr = ipc2152RiseC(current, t.width, th.mm);
      maxRise = Math.max(maxRise, tr);
      if (t.width < minW) minW = t.width;
      const rank = { pass: 0, warn: 1, fail: 2 }[status];
      if (!worst || rank > worst.rank || (rank === worst.rank && t.width < worst.width)) worst = { rank, status, width: t.width, need2152, need2221, layer: t.layer, at: [r2((t.x1 + t.x2) / 2), r2((t.y1 + t.y2) / 2)] };
    }
    const vias = (model.vias || []).filter((v) => v.net === net);
    const layersUsed = new Set([...tracks.map((t) => t.layer), ...fills.map((f) => f.layer)]);
    const perVia = vias.length ? Math.min(...vias.map((v) => viaCurrentA(v.drill, spec.plating_mm, rise))) : viaCurrentA(0.3, spec.plating_mm, rise);
    const viasNeeded = layersUsed.size > 1 ? Math.ceil(current / perVia) : 0;
    const row = { net, current_a: current, tracks_checked: checked, narrowest_mm: Number.isFinite(minW) ? r2(minW) : null, track_rise_c: checked ? r1(maxRise) : null, vias: vias.length, vias_needed: viasNeeded, status: worst?.status ?? "pass" };
    if (worst && worst.status !== "pass")
      findings.push({
        severity: worst.status === "fail" ? "error" : "warning",
        rule: "track_current",
        nets: [net],
        at: worst.at,
        message: `${net} carries ${current} A but has a ${r2(worst.width)} mm track on ${worst.layer} (heats about ${r1(ipc2152RiseC(current, worst.width, layerThickness(model, spec, worst.layer).mm))} °C).`,
        fix: `Widen it to at least ${r2(worst.need2152)} mm (IPC-2152, ${rise} °C rise), never below ${r2(worst.need2221)} mm (IPC-2221), or carry the rail in a pour.`,
      });
    if (viasNeeded > vias.length) {
      row.status = "fail";
      findings.push({ severity: "error", rule: "via_current", nets: [net], message: `${net} changes layer with ${vias.length} via(s); ${current} A needs at least ${viasNeeded} (${r2(perVia)} A each).`, fix: `Add vias in parallel at each layer change, at least ${viasNeeded} in total on ${net}.` });
    }
    report.push(row);
  }
  return { basis: IPC_BASIS, temp_rise_c: rise, nets: report, findings };
}

function partLoss(p, spec) {
  if (Number(p.loss_w) > 0) return Number(p.loss_w);
  const i = Number(p.current_a) || 0;
  if (p.kind === "ldo" && p.vin > p.vout) return (p.vin - p.vout) * i + p.vin * (p.iq_a || 0);
  if ((p.kind === "buck" || p.kind === "boost" || p.kind === "switcher") && p.vout && i) return p.vout * i * (1 / (p.efficiency || 0.9) - 1);
  if (p.kind === "resistor" && p.ohms) return i * i * p.ohms;
  if (p.kind === "mosfet" && p.rds_on_ohm) return i * i * p.rds_on_ohm;
  if (p.kind === "diode" && p.vf) return p.vf * i;
  return 0;
}

export function thermal(model, spec = {}) {
  const ambient = spec.ambient_c ?? 40;
  const out = [];
  const findings = [];
  for (const p of spec.parts || []) {
    const loss = partLoss(p, spec);
    if (!loss) continue;
    const part = (model.parts || []).find((x) => x.ref === p.ref);
    if (!part) {
      findings.push({ severity: "blocked", rule: "thermal_part_missing", parts: [p.ref], message: `${p.ref} is in the spec but not on the board.`, fix: "Fix the reference in set_design_spec." });
      continue;
    }
    const pads = (model.pads || []).filter((x) => x.ref === p.ref);
    const nets = new Set(pads.map((x) => x.net).filter(Boolean));
    const side = part.layer || "top";
    const other = model.layers[model.layers.length - 1] === side ? model.layers[0] : model.layers[model.layers.length - 1];
    const b = part.bbox || { minX: part.x - 2, maxX: part.x + 2, minY: part.y - 2, maxY: part.y + 2 };
    const vias = (model.vias || []).filter((v) => nets.has(v.net) && v.x > b.minX - 1.5 && v.x < b.maxX + 1.5 && v.y > b.minY - 1.5 && v.y < b.maxY + 1.5).length;
    const R = 12;
    const step = 0.5;
    let top = 0;
    let bottom = 0;
    const fills = model.fills.filter((f) => nets.has(f.net));
    for (let x = -R; x <= R; x += step)
      for (let y = -R; y <= R; y += step) {
        const r = Math.hypot(x, y);
        if (r > R) continue;
        const w = 1 / (1 + (r / 6) ** 2);
        const px = part.x + x;
        const py = part.y + y;
        if (fills.some((f) => f.layer === side && fillContains(f, px, py)) || (model.tracks || []).some((t) => nets.has(t.net) && t.layer === side && pointSegment(px, py, t.x1, t.y1, t.x2, t.y2) <= t.width / 2)) top += w * step * step;
        if (fills.some((f) => f.layer === other && fillContains(f, px, py))) bottom += w * step * step;
      }
    const body = (b.maxX - b.minX) * (b.maxY - b.minY);
    const viaFactor = Math.min(1, vias / 6) * 0.8;
    const area = top + body + bottom * viaFactor + 300;
    const thetaBoard = 1 / (12 * 2 * area * 1e-6);
    const thetaJc = p.theta_jc_c_w ?? 10;
    const board = ambient + loss * thetaBoard;
    const tj = ambient + loss * (thetaBoard + thetaJc);
    const tjMax = p.tj_max_c ?? 125;
    const status = tj > tjMax - 10 || board > 105 ? "fail" : tj > tjMax - 25 || board > 85 ? "warn" : "pass";
    out.push({ ref: p.ref, loss_w: r2(loss), copper_mm2: { same_side: Math.round(top), other_side: Math.round(bottom), thermal_vias: vias }, theta_board_c_w: r1(thetaBoard), board_c: r1(board), junction_c: r1(tj), status });
    if (status !== "pass")
      findings.push({
        severity: status === "fail" ? "error" : "warning",
        rule: "thermal",
        parts: [p.ref],
        message: `${p.ref} dissipates ${r2(loss)} W: about ${r1(tj)} °C junction, ${r1(board)} °C board at ${ambient} °C ambient.`,
        fix: `Add copper on ${[...nets].filter((n) => n).join("/")} around ${p.ref}${vias < 6 ? ", thermal vias under its pad to the other side" : ""}, or cut the loss (lower Vin, a switching regulator, a bigger package).`,
      });
  }
  return { method: "First-order estimate (±30 %): heat spreads into same-net copper within 12 mm (weighted by distance), the other side through thermal vias, plus FR-4 spreading; 12 W/m²K per face. Use it to rank risks; confirm hot parts with a thermal camera on the first board.", ambient_c: ambient, parts: out, findings };
}

function refLayers(layers, l) {
  const i = layers.indexOf(l);
  if (layers.length <= 2) return layers.filter((x) => x !== l);
  return [layers[i - 1], layers[i + 1]].filter(Boolean);
}

export function returnPaths(model, spec = {}) {
  const fast = spec.fast_nets || [];
  const ref = model.fills.filter((f) => netKind(f.net) !== "signal");
  const byNet = new Map();
  for (const t of model.tracks || []) {
    if (netKind(t.net) !== "signal") continue;
    const rl = refLayers(model.layers, t.layer);
    const s = samples(t, 0.5);
    const seg = s.len / Math.max(1, s.points.length - 1);
    let gap = 0;
    let at = null;
    for (const [x, y] of s.points)
      if (!ref.some((f) => rl.includes(f.layer) && fillContains(f, x, y))) {
        gap += seg;
        at = at || [r2(x), r2(y)];
      }
    const row = byNet.get(t.net) || byNet.set(t.net, { net: t.net, length_mm: 0, unreferenced_mm: 0, at: null }).get(t.net);
    row.length_mm += s.len;
    row.unreferenced_mm += gap;
    row.at = row.at || at;
  }
  const findings = [];
  const nets = [...byNet.values()].map((r) => ({ ...r, length_mm: r1(r.length_mm), unreferenced_mm: r1(r.unreferenced_mm), fast: isFast(r.net, fast) }));
  for (const r of nets) {
    if (r.fast && r.unreferenced_mm > 1) findings.push({ severity: r.unreferenced_mm > 5 ? "error" : "warning", rule: "return_path", nets: [r.net], at: r.at, message: `Fast net ${r.net} runs ${r.unreferenced_mm} mm with no ground or power plane next to it.`, fix: "Route it over solid ground, close the gap in the plane, or add a ground pour under it." });
  }
  const gndVias = (model.vias || []).filter((v) => netKind(v.net) === "ground");
  for (const v of (model.vias || []).filter((x) => isFast(x.net, fast))) {
    const d = gndVias.length ? Math.min(...gndVias.map((g) => dist(g.x, g.y, v.x, v.y))) : Infinity;
    if (d > 2.5) findings.push({ severity: "warning", rule: "return_via", nets: [v.net], at: [r2(v.x), r2(v.y)], message: `${v.net} changes layer with no ground via within 2.5 mm (nearest ${Number.isFinite(d) ? r1(d) : "none"} mm).`, fix: "Put a ground via right next to each layer change of a fast signal." });
  }
  const other = nets.filter((r) => !r.fast && r.unreferenced_mm > 3);
  return { nets: nets.filter((r) => r.fast), slow_nets_off_plane: other.map((r) => ({ net: r.net, unreferenced_mm: r.unreferenced_mm })), findings };
}

export function stitchPlan(model, conn, opts = {}) {
  const net = opts.net || "GND";
  const d = opts.via_mm ?? 0.6;
  const drill = opts.drill_mm ?? 0.3;
  const clr = opts.clearance_mm ?? 0.2;
  const tw = opts.track_mm ?? 0.3;
  const groups = conn.islands[net] || [];
  if (!groups.length) return { net, plan: [], skipped: [] };
  const main = groups[0];
  const mainFills = main.filter((x) => x.kind === "fill").map((x) => x.fill);
  const others = model.items.filter((it) => it.net !== net);
  const added = [];
  const plan = [];
  const skipped = [];
  const blocked = (cap, layers) =>
    others.some((o) => (layers === "all" || o.layers === "all" || (o.fill ? layers.includes(o.fill.layer) : o.layers.some((l) => layers.includes(l)))) && (o.fill ? capsuleTouchesFill(cap, o.fill, clr) : capsuleGap(cap, o.cap) < clr)) ||
    added.some((a) => capsuleGap(cap, a) < clr);
  for (const g of groups.slice(1)) {
    const pad = g.find((x) => x.kind === "pad");
    if (!pad) continue;
    const p = pad.src;
    const layer = pad.layers === "all" ? model.layers[0] : pad.layers[0];
    let best = null;
    const r0 = Math.max(p.w ?? 0.5, p.h ?? 0.5) / 2 + d / 2 + clr;
    for (let r = r0; r <= r0 + 2.5 && !best; r += 0.25)
      for (let k = 0; k < 24; k++) {
        const a = (k * Math.PI) / 12;
        const x = p.x + r * Math.cos(a);
        const y = p.y + r * Math.sin(a);
        const via = { x1: x, y1: y, x2: x, y2: y, r: d / 2 };
        if (!mainFills.some((f) => fillContains(f, x, y))) continue;
        if (blocked(via, "all") || model.items.some((o) => o.kind === "pad" && capsuleGap(via, o.cap) < clr)) continue;
        const track = { x1: p.x, y1: p.y, x2: x, y2: y, r: tw / 2 };
        if (blocked(track, [layer])) continue;
        if (!best || r < best.r) best = { r, x, y };
        break;
      }
    if (!best) {
      skipped.push(`${p.ref}.${p.number}`);
      continue;
    }
    added.push({ x1: best.x, y1: best.y, x2: best.x, y2: best.y, r: d / 2 });
    plan.push({ pad: `${p.ref}.${p.number}`, net, via: { x: r2(best.x), y: r2(best.y), diameter_mm: d, drill_mm: drill }, track: { layer, points: [[r2(p.x), r2(p.y)], [r2(best.x), r2(best.y)]], width_mm: tw } });
  }
  return { net, plan, skipped };
}

const PIN_GROUND = /^(A|D|P)?GND\d*$|^VSS\w*$|^EP$|^PAD$|^EPAD$/i;
const PIN_SUPPLY = /^(A|D|P)?V(CC|DD|IN|BAT|BUS|SYS|S|\+)\w*$|^VCC|^VDD|^V\+$/i;
const PIN_NC = /^(NC|N\.C\.|DNC|NIC)$/i;

export function pinout(components) {
  const findings = [];
  for (const c of components) {
    const pins = c.pins || [];
    const pads = c.pads || [];
    const padNums = new Set(pads.map((p) => String(p.number)));
    const pinNums = new Set(pins.map((p) => String(p.number)));
    const missingPads = [...pinNums].filter((n) => n && !padNums.has(n));
    const extraPads = [...padNums].filter((n) => n && !pinNums.has(n) && !/^(EP|MP|SH|S\d*|0)$/i.test(n));
    if (pins.length && missingPads.length) findings.push({ severity: "error", rule: "pin_without_pad", parts: [c.ref], message: `${c.ref}: symbol pins ${missingPads.join(", ")} have no pad on the footprint.`, fix: "Use the footprint that matches the part, or fix the symbol's pin numbers." });
    if (pins.length && extraPads.length) findings.push({ severity: "warning", rule: "pad_without_pin", parts: [c.ref], message: `${c.ref}: pads ${extraPads.join(", ")} have no symbol pin.`, fix: "Check the footprint against the datasheet; thermal or mounting pads need a matching pin or a net." });
    const netOf = new Map(pads.map((p) => [String(p.number), p.net || ""]));
    for (const pin of pins) {
      const net = netOf.get(String(pin.number)) ?? "";
      const name = String(pin.name || "").trim();
      if (PIN_GROUND.test(name) && net && netKind(net) !== "ground") findings.push({ severity: "error", rule: "ground_pin_on_wrong_net", parts: [c.ref], message: `${c.ref} pin ${pin.number} (${name}) is on ${net}, not ground.`, fix: "Check the symbol and footprint pin mapping against the datasheet." });
      if (PIN_SUPPLY.test(name) && netKind(net) === "ground") findings.push({ severity: "error", rule: "supply_pin_on_ground", parts: [c.ref], message: `${c.ref} pin ${pin.number} (${name}) is on ${net}.`, fix: "A supply pin tied to ground shorts the rail: check the pin mapping." });
      if (PIN_NC.test(name) && net && (c.netPads?.[net] ?? 2) > 1) findings.push({ severity: "warning", rule: "nc_pin_connected", parts: [c.ref], message: `${c.ref} pin ${pin.number} is NC but connects to ${net}.`, fix: "Leave NC pins unconnected unless the datasheet allows it." });
      if (/^(U|IC|Q)\d/i.test(c.ref) && !net && !PIN_NC.test(name)) findings.push({ severity: "warning", rule: "floating_pin", parts: [c.ref], message: `${c.ref} pin ${pin.number} (${name || "unnamed"}) is unconnected.`, fix: "Connect it or mark it no-connect after checking the datasheet." });
    }
  }
  return { components: components.length, findings };
}

export function bomCheck(parts) {
  const findings = [];
  const missing = parts.filter((p) => p.in_bom !== false && !/^(H|MH|TP|FID|LOGO|G)\d/i.test(p.ref) && !(p.lcsc || p.mpn));
  if (missing.length) findings.push({ severity: "error", rule: "bom_part_number", parts: missing.map((p) => p.ref), message: `${missing.length} part(s) have no LCSC or manufacturer part number: ${missing.map((p) => p.ref).slice(0, 20).join(", ")}.`, fix: "Fill LCSC and MPN for every assembled part, checking stock." });
  return { findings };
}

const RANK = { pass: 0, warn: 1, fail: 2, blocked: 3 };

export function release(sections) {
  const rows = [];
  for (const [name, s] of Object.entries(sections)) {
    if (!s) {
      rows.push({ check: name, status: "blocked", errors: 0, warnings: 0, note: "did not run" });
      continue;
    }
    const f = s.findings || [];
    const errors = f.filter((x) => x.severity === "error").length + (s.errors || 0);
    const warnings = f.filter((x) => x.severity === "warning").length + (s.warnings || 0);
    const blocked = f.some((x) => x.severity === "blocked") || s.blocked;
    rows.push({ check: name, status: blocked ? "blocked" : errors ? "fail" : warnings ? "warn" : "pass", errors, warnings });
  }
  const worst = rows.reduce((w, r) => (RANK[r.status] > RANK[w] ? r.status : w), "pass");
  return { verdict: worst === "pass" ? "READY" : worst === "warn" ? "READY WITH WARNINGS" : worst === "fail" ? "NOT READY" : "INCOMPLETE", checks: rows };
}
