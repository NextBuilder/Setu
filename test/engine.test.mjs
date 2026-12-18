import { test } from "node:test";
import assert from "node:assert/strict";
import { prepare, connectivity, powerGate, thermal, returnPaths, stitchPlan, pinout, release, bomCheck } from "../server/engine/checks.mjs";
import { ipc2152WidthMm, ipc2221WidthMm, ipc2152RiseC, viaCurrentA } from "../server/engine/ipc.mjs";
import { parsePath, fillContains, makeFill } from "../server/engine/geometry.mjs";

const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function board(extra = {}) {
  return {
    layers: ["top", "bottom"],
    copper: { outer_oz: 1 },
    tracks: [
      { id: "t1", net: "+5V", layer: "top", x1: 5, y1: 10, x2: 25, y2: 10, width: 0.5 },
      { id: "t2", net: "USB_DP", layer: "top", x1: 5, y1: 20, x2: 35, y2: 20, width: 0.2 },
    ],
    vias: [],
    pads: [
      { id: "p1", ref: "J1", number: "1", net: "+5V", layers: ["top"], x: 5, y: 10, w: 1.5, h: 1.5 },
      { id: "p2", ref: "U1", number: "1", net: "+5V", layers: ["top"], x: 25, y: 10, w: 1.5, h: 1 },
      { id: "p3", ref: "U1", number: "2", net: "GND", layers: ["top"], x: 27, y: 14, w: 1, h: 1 },
      { id: "p4", ref: "C1", number: "2", net: "GND", layers: ["top"], x: 40, y: 4, w: 1, h: 1 },
    ],
    fills: [{ id: "gb", net: "GND", layer: "bottom", outline: rect(0, 0, 30, 40) }],
    parts: [{ ref: "U1", x: 26, y: 12, layer: "top", bbox: { minX: 24, maxX: 28, minY: 9, maxY: 15 } }],
    ...extra,
  };
}

test("IPC-2152 and IPC-2221 widths are ordered and invertible", () => {
  const w52 = ipc2152WidthMm(10, 20, 0.035);
  const w21 = ipc2221WidthMm(10, 20, 0.035, true);
  assert.ok(w52 > w21 && w21 > 4 && w52 < 12, `${w52} ${w21}`);
  assert.ok(Math.abs(ipc2152RiseC(10, w52, 0.035) - 20) < 0.5);
  assert.ok(viaCurrentA(0.3) > 0.8 && viaCurrentA(0.3) < 3);
});

test("power gate blocks unknown currents and fails thin power tracks", () => {
  const m = prepare(board());
  assert.ok(powerGate(m, {}).findings.some((f) => f.severity === "blocked"));
  const r = powerGate(m, { rails: [{ net: "+5V", current_a: 3 }], temp_rise_c: 20 });
  const f = r.findings.find((x) => x.rule === "track_current");
  assert.equal(f.severity, "error");
  assert.match(f.fix, /Widen it to at least/);
  const ok = powerGate(prepare(board({ tracks: [{ id: "t1", net: "+5V", layer: "top", x1: 5, y1: 10, x2: 25, y2: 10, width: 2 }] })), { rails: [{ net: "+5V", current_a: 3 }] });
  assert.equal(ok.nets.find((n) => n.net === "+5V").status, "pass");
});

test("connectivity finds unconnected pads, shorts and stitches them", () => {
  const m = prepare(board());
  const c = connectivity(m);
  assert.ok(c.unconnected.some((u) => u.net === "GND" && u.pads.includes("C1.2")));
  const plan = stitchPlan(m, c, { net: "GND" });
  assert.ok(plan.plan.some((p) => p.pad === "U1.2"), JSON.stringify(plan));
  assert.ok(plan.skipped.includes("C1.2"));
  const short = connectivity(prepare(board({ tracks: [{ id: "x", net: "SIG", layer: "top", x1: 0, y1: 10, x2: 10, y2: 10, width: 0.3 }] })));
  assert.ok(short.shorts.length > 0);
});

test("return paths flag fast nets off the plane and ignore covered ones", () => {
  const r = returnPaths(prepare(board()), {});
  const usb = r.nets.find((n) => n.net === "USB_DP");
  assert.ok(usb.unreferenced_mm > 4 && usb.unreferenced_mm < 6);
  assert.ok(r.findings.some((f) => f.rule === "return_path"));
});

test("thermal estimate tracks copper and loss", () => {
  const hot = thermal(prepare(board()), { parts: [{ ref: "U1", kind: "ldo", vin: 12, vout: 3.3, current_a: 0.5 }] });
  assert.equal(hot.parts[0].loss_w, 4.35);
  assert.equal(hot.parts[0].status, "fail");
  const cool = thermal(prepare(board()), { parts: [{ ref: "U1", kind: "ldo", vin: 5, vout: 3.3, current_a: 0.2 }] });
  assert.equal(cool.parts[0].status, "pass");
});

test("pinout catches swapped supply and ground pins", () => {
  const r = pinout([{ ref: "D4", pins: [{ number: "1", name: "GND" }, { number: "2", name: "VDD" }], pads: [{ number: "1", net: "+5V" }, { number: "2", net: "GND" }] }]);
  assert.ok(r.findings.some((f) => f.rule === "ground_pin_on_wrong_net"));
  assert.ok(r.findings.some((f) => f.rule === "supply_pin_on_ground"));
  assert.ok(pinout([{ ref: "U1", pins: [{ number: "1", name: "A" }, { number: "2", name: "B" }], pads: [{ number: "1", net: "X" }] }]).findings.some((f) => f.rule === "pin_without_pad"));
});

test("release verdict composes checks and treats skipped ones as incomplete", () => {
  assert.equal(release({ a: { findings: [] }, b: { findings: [{ severity: "warning" }] } }).verdict, "READY WITH WARNINGS");
  assert.equal(release({ a: { findings: [{ severity: "error" }] } }).verdict, "NOT READY");
  assert.equal(release({ a: { findings: [] }, b: null }).verdict, "INCOMPLETE");
  assert.ok(bomCheck([{ ref: "R1" }, { ref: "H1" }]).findings[0].parts.includes("R1"));
});

test("EasyEDA fill paths parse into rings", () => {
  const [ring] = parsePath([0, 0, "L", 10, 0, 10, 10, 0, 10, 0, 0]);
  assert.equal(ring.length, 4);
  const f = makeFill({ outline: ring, holes: [rect(4, 4, 6, 6)] });
  assert.ok(fillContains(f, 2, 2) && !fillContains(f, 5, 5));
  assert.ok(parsePath([[0, 0, "L", 5, 0, 5, 5], [1, 1, "L", 2, 1, 2, 2]]).length === 2);
});

test("EasyEDA fills in complexPolygon form and 10-mil units land on the copper", async () => {
  const { fromEasyEda } = await import("../server/engine/model.mjs");
  const raw = {
    layers: ["top", "bottom"],
    tracks: [],
    vias: [{ id: "v", net: "GND", x: 127, y: -127, d: 0.6, drill: 0.3 }],
    pads: [{ id: "p", ref: "J1", number: "1", net: "GND", layers: "all", x: 110, y: -110, w: 1.5, h: 1.5 }],
    parts: [],
    fills: [{ id: "f", net: "GND", layer: "bottom", path: { complexPolygon: [[400, -400, "L", 600, -400, 600, -600, 400, -600]] } }],
  };
  const m = fromEasyEda(raw);
  assert.equal(m.fills.length, 1);
  assert.ok(fillContains(makeFill(m.fills[0]), 127, -127));
  const c = connectivity(prepare(m));
  assert.equal(c.unconnected.length, 0);
});
