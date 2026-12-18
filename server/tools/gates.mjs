import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import * as S from "./scripts.mjs";
import { json, fail } from "./result.mjs";
import { exec, failure, documentsDir } from "./eda.mjs";
import { fromEasyEda } from "../engine/model.mjs";
import { prepare, connectivity, powerGate, thermal, returnPaths, stitchPlan, pinout, bomCheck, release } from "../engine/checks.mjs";

const specDir = () => join(documentsDir(), "SETU", "specs");

async function projectId(ctx) {
  const p = await exec(ctx, S.PROJECT_ID, {}, 15);
  if (!p?.uuid) throw new Error("No project is open in EasyEDA Pro.");
  return p;
}

export function loadSpec(uuid) {
  const f = join(specDir(), `${uuid}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
}

function saveSpec(uuid, spec) {
  mkdirSync(specDir(), { recursive: true });
  writeFileSync(join(specDir(), `${uuid}.json`), JSON.stringify(spec, null, 2));
}

const merge = (t, s) => {
  for (const k of Object.keys(s)) {
    if (Array.isArray(s[k]) && Array.isArray(t[k]) && s[k].every((x) => x && (x.net || x.ref))) {
      const key = s[k][0]?.net !== undefined ? "net" : "ref";
      const out = [...t[k]];
      for (const x of s[k]) {
        const i = out.findIndex((y) => y[key] === x[key]);
        if (i >= 0) out[i] = { ...out[i], ...x };
        else out.push(x);
      }
      t[k] = out;
    } else if (s[k] && typeof s[k] === "object" && !Array.isArray(s[k]) && t[k] && typeof t[k] === "object") merge(t[k], s[k]);
    else t[k] = s[k];
  }
  return t;
};

async function setSpec(ctx, a) {
  try {
    const p = await projectId(ctx);
    const spec = a.replace ? a.spec : merge(loadSpec(p.uuid) || {}, a.spec || {});
    spec.project = p.name;
    spec.updated = new Date().toISOString();
    saveSpec(p.uuid, spec);
    return json({ saved: true, spec });
  } catch (e) {
    return fail(failure(e.message));
  }
}

async function getSpec(ctx) {
  try {
    const p = await projectId(ctx);
    return json(loadSpec(p.uuid) || { missing: true, next: "Write the spec with set_design_spec before placement: board size and keep-outs, every rail with its real maximum current, parts that dissipate power, fast nets, copper weight." });
  } catch (e) {
    return fail(failure(e.message));
  }
}

async function model(ctx) {
  const raw = await exec(ctx, S.READ_COPPER, {}, 180);
  return prepare(fromEasyEda(raw));
}

async function analyse(ctx, only) {
  const p = await projectId(ctx);
  const spec = loadSpec(p.uuid) || {};
  const m = await model(ctx);
  const want = (k) => !only || only.includes(k);
  const out = { project: p.name, spec: Object.keys(spec).length ? "loaded" : "missing" };
  let conn;
  if (want("connectivity")) {
    conn = connectivity(m);
    out.connectivity = {
      shorts: conn.shorts,
      unconnected: conn.unconnected,
      dead_copper: conn.dead,
      findings: [
        ...conn.shorts.map((s) => ({ severity: "error", rule: "short", nets: s.nets, at: s.at, message: `Copper of ${s.nets.join(" and ")} touches (${s.items.join(" / ")}).`, fix: "Move or reroute one of them." })),
        ...conn.unconnected.map((u) => ({ severity: "error", rule: "unconnected", nets: [u.net], at: u.at, message: `${u.pads.join(", ")} not connected to the rest of ${u.net}.`, fix: u.net && /GND/i.test(u.net) ? "stitch_ground adds a via to the plane." : "Route it." })),
        ...conn.dead.map((d) => ({ severity: "warning", rule: "dead_copper", nets: [d.net], at: d.at, message: `${d.count} piece(s) of ${d.net} copper connect to nothing.`, fix: "Delete them or rebuild_pours." })),
      ],
    };
  }
  if (want("power")) out.power = powerGate(m, spec);
  if (want("thermal")) out.thermal = thermal(m, spec);
  if (want("return_paths")) out.return_paths = returnPaths(m, spec);
  return { out, m, conn, spec, project: p };
}

async function checkBoard(ctx, a) {
  try {
    return json((await analyse(ctx, a.checks)).out);
  } catch (e) {
    return fail(failure(e.message));
  }
}

async function stitch(ctx, a) {
  try {
    const { m, conn } = await analyse(ctx, ["connectivity"]);
    const plan = stitchPlan(m, conn, { net: a.net || "GND", via_mm: a.via_mm, drill_mm: a.drill_mm, clearance_mm: a.clearance_mm, track_mm: a.track_mm });
    if (a.apply === false || !plan.plan.length) return json({ applied: false, ...plan });
    const done = await exec(ctx, S.APPLY_STITCH, { plan: plan.plan }, 180);
    return json({ applied: true, ...done, ...plan, next: "run_drc and check_board to confirm." });
  } catch (e) {
    return fail(failure(e.message));
  }
}

export async function boardChecks(ctx) {
  const { out } = await analyse(ctx);
  const f = ["connectivity", "power", "thermal", "return_paths"].flatMap((k) => out[k]?.findings || []);
  return { errors: f.filter((x) => x.severity === "error").length, warnings: f.filter((x) => x.severity === "warning").length, blocked: f.filter((x) => x.severity === "blocked").length, findings: f.slice(0, 30) };
}

export async function stitchNow(ctx, net) {
  const { m, conn } = await analyse(ctx, ["connectivity"]);
  const plan = stitchPlan(m, conn, { net });
  if (!plan.plan.length) return { vias: 0, skipped: plan.skipped };
  const done = await exec(ctx, S.APPLY_STITCH, { plan: plan.plan }, 180);
  return { ...done, skipped: plan.skipped };
}

async function pinCheck(ctx, m) {
  const sch = await exec(ctx, S.READ_PINS, {}, 120);
  const padsByRef = new Map();
  for (const p of m.pads) (padsByRef.get(p.ref) || padsByRef.set(p.ref, []).get(p.ref)).push(p);
  const netCount = {};
  for (const p of m.pads) if (p.net) netCount[p.net] = (netCount[p.net] || 0) + 1;
  return pinout(sch.filter((c) => padsByRef.has(c.ref)).map((c) => ({ ref: c.ref, pins: c.pins, pads: padsByRef.get(c.ref), netPads: netCount })));
}

async function checkPinout(ctx) {
  try {
    return json(await pinCheck(ctx, await model(ctx)));
  } catch (e) {
    return fail(failure(e.message));
  }
}

export async function releaseCheck(ctx) {
  const { out, m, spec } = await analyse(ctx);
  const sections = {};
  sections.spec = Object.keys(spec).length ? { findings: [] } : { findings: [{ severity: "blocked", message: "No design spec." }] };
  try {
    const erc = await exec(ctx, S.RUN_ERC, { strict: true, limit: 30 }, 120);
    sections.erc = { errors: erc.errors, warnings: erc.warnings, findings: [] };
    out.erc = erc;
  } catch (e) {
    sections.erc = null;
  }
  try {
    const drc = await exec(ctx, S.RUN_DRC, { strict: true, limit: 30 }, 300);
    sections.drc = { errors: drc.violations, findings: [] };
    out.drc = drc;
  } catch (e) {
    sections.drc = null;
  }
  const nets = new Set(m.pads.map((p) => p.net).filter(Boolean));
  sections.nets = nets.size ? { findings: [] } : { findings: [{ severity: "error", message: "No pad has a net: the PCB is not linked to its schematic." }] };
  sections.connectivity = out.connectivity;
  sections.power = out.power;
  sections.thermal = out.thermal;
  sections.return_paths = out.return_paths;
  try {
    out.pinout = await pinCheck(ctx, m);
    sections.pinout = out.pinout;
  } catch (e) {
    sections.pinout = null;
  }
  out.bom = bomCheck(m.parts);
  sections.bom = out.bom;
  const verdict = release(sections);
  return { ...verdict, details: out };
}

async function releaseTool(ctx) {
  try {
    const r = await releaseCheck(ctx);
    const top = Object.values(r.details)
      .flatMap((s) => (s && Array.isArray(s.findings) ? s.findings : []))
      .filter((f) => f.severity !== "info")
      .sort((a, b) => ({ blocked: 0, error: 1, warning: 2 })[a.severity] - ({ blocked: 0, error: 1, warning: 2 })[b.severity]);
    return json({ verdict: r.verdict, checks: r.checks, fix_first: top.slice(0, 25), details: r.details });
  } catch (e) {
    return fail(failure(e.message));
  }
}

const obj = (properties, required = []) => ({ type: "object", properties, required });

export const tools = [
  {
    name: "set_design_spec",
    description:
      "Lock the design requirements before layout, stored with the project: board (width_mm, height_mm, keepouts), copper (outer_oz, inner_oz), temp_rise_c (default 20), ambient_c (default 40), rails [{net, voltage, current_a}] with each rail's real maximum current, parts [{ref, kind ldo|buck|boost|mosfet|diode|resistor, vin, vout, current_a, loss_w, theta_jc_c_w, tj_max_c}], fast_nets (regexes). Arrays merge by net/ref. Every gate reads it; release_check is INCOMPLETE without it.",
    inputSchema: obj({ spec: { type: "object" }, replace: { type: "boolean", default: false } }, ["spec"]),
    run: (a, ctx) => setSpec(ctx, a),
  },
  { name: "get_design_spec", description: "Read the design spec of the open project (what set_design_spec stored).", inputSchema: obj({}), run: (a, ctx) => getSpec(ctx) },
  {
    name: "check_board",
    description:
      "Engineering checks on the real copper, in one call: connectivity (shorts, pads not joined to their net, dead copper), power (every power-net track against IPC-2152 and IPC-2221 for its spec current, via count per layer change), thermal (junction and board temperature of every part that dissipates power, from its copper), return_paths (fast signals without a plane under them, layer changes without a nearby ground via). Pass checks to run only some.",
    inputSchema: obj({ checks: { type: "array", items: { type: "string", enum: ["connectivity", "power", "thermal", "return_paths"] } } }),
    run: (a, ctx) => checkBoard(ctx, a),
  },
  {
    name: "stitch_ground",
    description:
      "Join every ground pad the pours do not reach: for each isolated pad, find the nearest spot within 2.5 mm where a via lands in the main ground pour with clearance to every other net, add the via and a short track, then rebuild pours. apply false shows the plan only.",
    inputSchema: obj({ net: { type: "string", default: "GND" }, apply: { type: "boolean", default: true }, via_mm: { type: "number", default: 0.6 }, drill_mm: { type: "number", default: 0.3 }, clearance_mm: { type: "number", default: 0.2 }, track_mm: { type: "number", default: 0.3 } }),
    run: (a, ctx) => stitch(ctx, a),
  },
  {
    name: "check_pinout",
    description:
      "Check every part's symbol pins against its footprint pads and nets before layout: pins without pads, pads without pins, ground pins on non-ground nets, supply pins on ground, NC pins that are connected, floating IC pins. Run after import_changes_to_pcb and before placement; compare anything it flags with the datasheet.",
    inputSchema: obj({}),
    run: (a, ctx) => checkPinout(ctx),
  },
  {
    name: "release_check",
    description:
      "The release gate. Runs, on the live design: spec present, ERC, DRC, nets present, connectivity, power (IPC-2152/2221), thermal, return paths, pinout, BOM part numbers. Verdict READY, READY WITH WARNINGS, NOT READY or INCOMPLETE (a check that could not run is never a pass), with the fixes ranked. A board is finished only when this says READY; export_manufacturing runs it first.",
    inputSchema: obj({}),
    run: (a, ctx) => releaseTool(ctx),
  },
];
