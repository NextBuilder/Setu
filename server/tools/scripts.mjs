export const PRELUDE = String.raw`
const S = {};
S.mil = v => v / 0.0254;
S.mm = v => Math.round(v * 0.0254 * 1000) / 1000;
S.E = globalThis.EPCB_LayerId || {};
S.LAYERS = { top: 'TOP', bottom: 'BOTTOM', top_silk: 'TOP_SILKSCREEN', bottom_silk: 'BOTTOM_SILKSCREEN', top_mask: 'TOP_SOLDER_MASK', bottom_mask: 'BOTTOM_SOLDER_MASK', top_paste: 'TOP_PASTE_MASK', bottom_paste: 'BOTTOM_PASTE_MASK', top_assembly: 'TOP_ASSEMBLY', bottom_assembly: 'BOTTOM_ASSEMBLY', outline: 'BOARD_OUTLINE', multi: 'MULTI', document: 'DOCUMENT', mechanical: 'MECHANICAL' };
S.FIXED = { TOP: 1, BOTTOM: 2, TOP_SILKSCREEN: 3, BOTTOM_SILKSCREEN: 4, TOP_SOLDER_MASK: 5, BOTTOM_SOLDER_MASK: 6, TOP_PASTE_MASK: 7, BOTTOM_PASTE_MASK: 8, TOP_ASSEMBLY: 9, BOTTOM_ASSEMBLY: 10, BOARD_OUTLINE: 11, MULTI: 12, DOCUMENT: 13, MECHANICAL: 14 };
S.layer = name => {
  const n = String(name).toLowerCase();
  const inner = /^inner_?(\d+)$/.exec(n);
  if (inner) return S.E['INNER_' + inner[1]] ?? 14 + Number(inner[1]);
  const key = S.LAYERS[n];
  if (!key) throw new Error('Unknown layer "' + name + '". Use top, bottom, inner1..inner30, top_silk, bottom_silk, outline, multi, document or mechanical.');
  return S.E[key] ?? S.FIXED[key];
};
S.layerName = id => {
  for (const k of Object.keys(S.E)) if (S.E[k] === id) return k.toLowerCase();
  for (const k of Object.keys(S.FIXED)) if (S.FIXED[k] === id) return k.toLowerCase();
  return id;
};
S.doc = async () => eda.dmt_SelectControl.getCurrentDocumentInfo();
S.pcb = async () => {
  const d = await S.doc();
  if (d && d.documentType === 3) return d;
  const all = await eda.dmt_Pcb.getAllPcbsInfo();
  if (!all || !all.length) throw new Error('This project has no PCB yet. Create one in EasyEDA Pro, then run import_changes_to_pcb.');
  await eda.dmt_EditorControl.openDocument(all[0].uuid);
  return S.doc();
};
S.sch = async () => {
  const d = await S.doc();
  if (d && d.documentType === 1) return d;
  const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
  if (!pages || !pages.length) throw new Error('This project has no schematic page yet. Create one in EasyEDA Pro first.');
  await eda.dmt_EditorControl.openDocument(pages[0].uuid);
  return S.doc();
};
S.b64 = async blob => {
  const u = new Uint8Array(await blob.arrayBuffer());
  const c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const out = [];
  for (let i = 0; i < u.length; i += 3) {
    const n = (u[i] << 16) | ((u[i + 1] || 0) << 8) | (u[i + 2] || 0);
    out.push(c[(n >> 18) & 63] + c[(n >> 12) & 63] + (i + 1 < u.length ? c[(n >> 6) & 63] : '=') + (i + 2 < u.length ? c[n & 63] : '='));
  }
  return out.join('');
};
S.file = async (f, fallback) => {
  if (!f) throw new Error('EasyEDA returned no file for ' + fallback);
  return { name: f.name || fallback, size: f.size, base64: await S.b64(f) };
};
S.plain = v => JSON.parse(JSON.stringify(v ?? null));
S.pcbPart = c => ({ id: c.getState_PrimitiveId(), designator: c.getState_Designator(), name: c.getState_Name(), x: S.mm(c.getState_X()), y: S.mm(c.getState_Y()), rotation: c.getState_Rotation(), layer: S.layerName(c.getState_Layer()), footprint: (c.getState_Footprint() || {}).name, supplierId: c.getState_SupplierId(), manufacturerId: c.getState_ManufacturerId(), locked: c.getState_PrimitiveLock() });
S.schPart = c => ({ id: c.getState_PrimitiveId(), type: c.getState_ComponentType(), designator: c.getState_Designator(), name: c.getState_Name(), net: c.getState_Net(), x: c.getState_X(), y: c.getState_Y(), rotation: c.getState_Rotation(), mirror: c.getState_Mirror(), footprint: (c.getState_Footprint() || {}).name, supplierId: c.getState_SupplierId(), manufacturerId: c.getState_ManufacturerId(), inBom: c.getState_AddIntoBom(), inPcb: c.getState_AddIntoPcb() });
S.findPcb = async designator => {
  const all = await eda.pcb_PrimitiveComponent.getAll();
  const c = all.find(p => p.getState_Designator() === designator);
  if (!c) throw new Error('No component ' + designator + ' on the PCB');
  return c;
};
S.findSch = async ref => {
  if (ref.id) return eda.sch_PrimitiveComponent.get(ref.id);
  const all = await eda.sch_PrimitiveComponent.getAll(undefined, true);
  const c = all.find(p => p.getState_Designator() === ref.designator);
  if (!c) throw new Error('No component ' + ref.designator + ' in the schematic');
  return c;
};
S.device = async a => {
  if (a.lcsc) {
    const d = await eda.lib_Device.getByLcscIds(a.lcsc);
    if (!d) throw new Error('EasyEDA has no device for LCSC part ' + a.lcsc);
    return d;
  }
  if (a.uuid && a.library_uuid) return { libraryUuid: a.library_uuid, uuid: a.uuid };
  throw new Error('Pass lcsc, or uuid with library_uuid (from search_parts).');
};
`;

export const PROJECT_INFO = String.raw`
const p = await eda.dmt_Project.getCurrentProjectInfo();
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
const slim = v => JSON.parse(JSON.stringify(v ?? null, (k, x) => (k === 'titleBlockData' ? undefined : x)));
const boards = (slim(await eda.dmt_Board.getAllBoardsInfo()) || []).map(b => ({ name: b.name, uuid: b.uuid, schematic: b.schematic ? b.schematic.uuid : null, pcb: b.pcb ? b.pcb.uuid : null }));
const pcbs = (slim(await eda.dmt_Pcb.getAllPcbsInfo()) || []).map(x => ({ uuid: x.uuid, name: x.name, board: x.parentBoardName || null }));
const warnings = [];
for (const x of pcbs) if (!x.board) warnings.push('PCB "' + x.name + '" is not in a board with a schematic, so it has no nets: Import Changes cannot reach it and DRC cannot see unrouted connections. Link it to its schematic (link_pcb_to_schematic) before layout work.');
return {
  project: p ? { uuid: p.uuid, name: p.friendlyName || p.name, folder: p.teamUuid } : null,
  boards,
  schematics: (slim(await eda.dmt_Schematic.getAllSchematicsInfo()) || []).map(x => ({ uuid: x.uuid, name: x.name, board: x.parentBoardName })),
  schematicPages: (pages || []).map(x => ({ uuid: x.uuid, name: x.name, schematic: x.parentSchematicUuid })),
  pcbs,
  currentDocument: S.plain(await S.doc()),
  warnings
};
`;

export const OPEN_DOCUMENT = String.raw`
const tab = await eda.dmt_EditorControl.openDocument(A.uuid);
if (!tab) throw new Error('EasyEDA could not open document ' + A.uuid);
return { tabId: tab, document: S.plain(await S.doc()) };
`;

export const SAVE = String.raw`
const done = {};
if (A.target !== 'pcb') { await S.sch(); done.schematic = await eda.sch_Document.save(); }
if (A.target !== 'schematic') { const all = await eda.dmt_Pcb.getAllPcbsInfo(); if (all && all.length) { await S.pcb(); done.pcb = await eda.pcb_Document.save(); } }
return done;
`;

export const SEARCH_PARTS = String.raw`
const r = await eda.lib_Device.search(A.query, undefined, undefined, undefined, A.limit ?? 10, A.page ?? 1);
return (r || []).map(d => ({ uuid: d.uuid, library_uuid: d.libraryUuid, name: d.name, description: d.description, footprint: d.footprintName || (d.footprint || {}).name, symbol: d.symbolName || (d.symbol || {}).name, properties: d.otherProperty }));
`;

export const PARTS_BY_LCSC = String.raw`
const r = await eda.lib_Device.getByLcscIds(A.lcsc, undefined, true);
return (r || []).map(d => ({ uuid: d.uuid, library_uuid: d.libraryUuid, name: d.name, description: d.description, footprint: d.footprintName || (d.footprint || {}).name, properties: d.otherProperty }));
`;

export const LIST_SCH_COMPONENTS = String.raw`
await S.sch();
const all = await eda.sch_PrimitiveComponent.getAll(undefined, A.all_pages !== false);
return all.filter(c => A.include_flags || c.getState_ComponentType() === 'part').map(S.schPart);
`;

export const PINS = String.raw`
if (A.side === 'pcb') {
  await S.pcb();
  const c = await S.findPcb(A.designator);
  return { designator: A.designator, pads: c.getState_Pads() || [] };
}
await S.sch();
const c = await S.findSch({ designator: A.designator, id: A.id });
const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId());
return { designator: c.getState_Designator(), pins: (pins || []).map(p => ({ id: p.getState_PrimitiveId(), number: p.getState_PinNumber(), name: p.getState_PinName(), x: p.getState_X(), y: p.getState_Y(), rotation: p.getState_Rotation(), noConnect: p.getState_NoConnected() })) };
`;

export const PLACE_SCH_COMPONENT = String.raw`
await S.sch();
const dev = await S.device(A);
const c = await eda.sch_PrimitiveComponent.create(dev, A.x, A.y, A.sub_part, A.rotation ?? 0, !!A.mirror, A.add_to_bom !== false, A.add_to_pcb !== false);
if (!c) throw new Error('EasyEDA did not place the part');
if (A.designator) {
  const m = await eda.sch_PrimitiveComponent.modify(c.getState_PrimitiveId(), { designator: A.designator });
  return S.schPart(m || c);
}
return S.schPart(c);
`;

export const MODIFY_SCH_COMPONENT = String.raw`
await S.sch();
const c = await S.findSch({ designator: A.designator, id: A.id });
const p = {};
for (const k of ['x', 'y', 'rotation', 'mirror', 'name', 'manufacturer', 'supplier']) if (A[k] !== undefined) p[k] = A[k];
if (A.new_designator !== undefined) p.designator = A.new_designator;
if (A.manufacturer_part !== undefined) p.manufacturerId = A.manufacturer_part;
if (A.supplier_part !== undefined) p.supplierId = A.supplier_part;
if (A.in_bom !== undefined) p.addIntoBom = A.in_bom;
if (A.in_pcb !== undefined) p.addIntoPcb = A.in_pcb;
if (A.properties) p.otherProperty = Object.assign({}, c.getState_OtherProperty() || {}, A.properties);
const m = await eda.sch_PrimitiveComponent.modify(c.getState_PrimitiveId(), p);
if (!m) throw new Error('EasyEDA refused the change');
return S.schPart(m);
`;

export const ADD_WIRE = String.raw`
await S.sch();
const made = [];
for (const path of A.wires) {
  const w = await eda.sch_PrimitiveWire.create(path.points.flat(), path.net);
  if (!w) throw new Error('EasyEDA did not draw the wire ' + JSON.stringify(path.points));
  made.push(w.getState_PrimitiveId());
}
return { wires: made };
`;

export const ADD_NET_FLAG = String.raw`
await S.sch();
const kinds = { power: 'Power', ground: 'Ground', analog_ground: 'AnalogGround', protect_ground: 'ProtectGround' };
const made = [];
for (const f of A.flags) {
  let c;
  if (f.kind === 'port_in' || f.kind === 'port_out' || f.kind === 'port_bi') {
    c = await eda.sch_PrimitiveComponent.createNetPort(f.kind.slice(5).toUpperCase(), f.net, f.x, f.y, f.rotation ?? 0, false);
  } else {
    const k = kinds[f.kind];
    if (!k) throw new Error('Unknown flag kind ' + f.kind);
    c = await eda.sch_PrimitiveComponent.createNetFlag(k, f.net, f.x, f.y, f.rotation ?? 0, false);
  }
  if (!c) throw new Error('EasyEDA did not place the ' + f.kind + ' flag for ' + f.net);
  made.push(S.schPart(c));
}
return made;
`;

export const DELETE_SCH = String.raw`
await S.sch();
const kinds = [eda.sch_PrimitiveComponent, eda.sch_PrimitiveWire, eda.sch_PrimitiveText, eda.sch_PrimitiveBus];
let deleted = 0;
for (const id of A.ids) {
  for (const k of kinds) {
    if (k && await k.get(id)) { if (await k.delete(id)) deleted++; break; }
  }
}
return { deleted, requested: A.ids.length };
`;

export const RUN_ERC = String.raw`
await S.sch();
const r = await eda.sch_Drc.check(A.strict !== false, false, true);
const list = (r || []).map(e => ({ type: e.type, rule: e.rule, net: e.net, message: e.message || e.msg, primitives: (e.primitives || []).map(p => p.primitiveId || p.id || p.designator || p) }));
return { errors: list.filter(e => e.type !== 'warn').length, warnings: list.filter(e => e.type === 'warn').length, items: list.slice(0, A.limit ?? 200) };
`;

export const LIST_NETS = String.raw`
if (A.side === 'pcb') {
  await S.pcb();
  const nets = await eda.pcb_Net.getAllNets();
  return (nets || []).map(n => ({ net: n.net, length_mm: n.length == null ? null : S.mm(n.length) }));
}
await S.sch();
const nets = S.plain(await eda.sch_Net.getAllNets()) || [];
if (nets.length) return nets;
const names = new Set();
for (const w of (await eda.sch_PrimitiveWire.getAll()) || []) if (w.getState_Net()) names.add(w.getState_Net());
for (const c of (await eda.sch_PrimitiveComponent.getAll(undefined, true)) || []) { const n = c.getState_Net && c.getState_Net(); if (n) names.add(n); }
return [...names].sort().map(net => ({ net, source: 'wire and flag names' }));
`;

export const NETLIST = String.raw`
if (A.side === 'pcb') { await S.pcb(); return await eda.pcb_Net.getNetlist(); }
await S.sch();
try { return await eda.sch_Netlist.getNetlist(); } catch (e) {
  return { error: 'EasyEDA could not build the schematic netlist (' + e.message + '). Use list_nets and get_component_pins instead; if the project has a PCB, import_changes_to_pcb and get_netlist with side pcb.' };
}
`;

export const LINK_BOARD = String.raw`
const before = await eda.dmt_Board.getAllBoardsInfo();
const name = await eda.dmt_Board.createBoard(A.schematic_uuid, A.pcb_uuid);
if (!name) throw new Error('EasyEDA did not link them. In the Project panel, drag the PCB onto the board that holds the schematic, or create a new board with both.');
const after = await eda.dmt_Board.getAllBoardsInfo();
return { board: name, boards: (after || []).map(b => ({ name: b.name, schematic: b.schematic ? b.schematic.uuid : null, pcb: b.pcb ? b.pcb.uuid : null })), before: (before || []).length };
`;

export const IMPORT_CHANGES = String.raw`
await S.pcb();
const ok = await eda.pcb_Document.importChanges();
return { dialog_opened: ok, next: ok ? 'EasyEDA shows "Confirm Importing changes": the user (or computer use) clicks Apply Changes. Then check nets with list_nets side pcb.' : 'EasyEDA could not import: open the Log panel; "lacks property Footprint" means the schematic parts have no footprints (repair_imported_project fixes boards imported from KiCad).', components: (await eda.pcb_PrimitiveComponent.getAll()).length };
`;

export const BOARD_INFO = String.raw`
await S.pcb();
const outline = S.layer('outline');
const ids = [];
for (const k of [eda.pcb_PrimitiveLine, eda.pcb_PrimitivePolyline, eda.pcb_PrimitiveArc]) {
  try { ids.push(...(await k.getAllPrimitiveId(undefined, outline)) || []); } catch (e) {}
}
const box = ids.length ? await eda.pcb_Primitive.getPrimitivesBBox(ids) : undefined;
const layers = await eda.pcb_Layer.getAllLayers();
const copper = (layers || []).filter(l => { const n = S.layerName(l.layerId ?? l.id); return n === 'top' || n === 'bottom' || /^inner_\d+$/.test(String(n)); });
const parts = await eda.pcb_PrimitiveComponent.getAll();
return {
  outline: box ? { min_x: S.mm(box.minX), min_y: S.mm(box.minY), max_x: S.mm(box.maxX), max_y: S.mm(box.maxY), width_mm: S.mm(box.maxX - box.minX), height_mm: S.mm(box.maxY - box.minY) } : null,
  copper_layers: copper.length || null,
  layers: S.plain(copper),
  stackup: await eda.pcb_Layer.getCurrentPhysicalStackingConfigurationName(),
  rules: await eda.pcb_Drc.getCurrentRuleConfigurationName(),
  components: parts.length,
  top: parts.filter(p => S.layerName(p.getState_Layer()) === 'top').length,
  bottom: parts.filter(p => S.layerName(p.getState_Layer()) === 'bottom').length,
  nets: ((await eda.pcb_Net.getAllNetsName()) || []).length
};
`;

export const LIST_PCB_COMPONENTS = String.raw`
await S.pcb();
const all = await eda.pcb_PrimitiveComponent.getAll(A.layer ? S.layer(A.layer) : undefined);
return all.map(S.pcbPart);
`;

export const SET_PLACEMENTS = String.raw`
await S.pcb();
const all = await eda.pcb_PrimitiveComponent.getAll();
const byRef = new Map(all.map(c => [c.getState_Designator(), c]));
const moved = [], missing = [];
for (const p of A.placements) {
  const c = byRef.get(p.designator);
  if (!c) { missing.push(p.designator); continue; }
  const q = {};
  if (p.x !== undefined) q.x = S.mil(p.x);
  if (p.y !== undefined) q.y = S.mil(p.y);
  if (p.rotation !== undefined) q.rotation = p.rotation;
  if (p.layer !== undefined) q.layer = S.layer(p.layer);
  if (p.locked !== undefined) q.primitiveLock = p.locked;
  const m = await eda.pcb_PrimitiveComponent.modify(c.getState_PrimitiveId(), q);
  if (!m) throw new Error('EasyEDA refused to move ' + p.designator);
  moved.push(S.pcbPart(m));
}
return { moved, missing };
`;

export const ADD_TRACK = String.raw`
await S.pcb();
const layer = S.layer(A.layer);
const ids = [];
for (let i = 1; i < A.points.length; i++) {
  const [x1, y1] = A.points[i - 1], [x2, y2] = A.points[i];
  const t = await eda.pcb_PrimitiveLine.create(A.net ?? '', layer, S.mil(x1), S.mil(y1), S.mil(x2), S.mil(y2), S.mil(A.width_mm ?? 0.25), false);
  if (!t) throw new Error('EasyEDA did not draw segment ' + i);
  ids.push(t.getState_PrimitiveId());
}
return { segments: ids };
`;

export const ADD_VIA = String.raw`
await S.pcb();
const ids = [];
for (const v of A.vias) {
  const p = await eda.pcb_PrimitiveVia.create(v.net ?? A.net ?? '', S.mil(v.x), S.mil(v.y), S.mil(v.drill_mm ?? A.drill_mm ?? 0.3), S.mil(v.diameter_mm ?? A.diameter_mm ?? 0.6));
  if (!p) throw new Error('EasyEDA did not place the via at ' + v.x + ', ' + v.y);
  ids.push(p.getState_PrimitiveId());
}
return { vias: ids };
`;

export const ADD_POUR = String.raw`
await S.pcb();
let pts = A.points;
if (!pts) {
  const outline = S.layer('outline');
  const ids = [];
  for (const k of [eda.pcb_PrimitiveLine, eda.pcb_PrimitivePolyline, eda.pcb_PrimitiveArc]) {
    try { ids.push(...(await k.getAllPrimitiveId(undefined, outline)) || []); } catch (e) {}
  }
  const b = ids.length ? await eda.pcb_Primitive.getPrimitivesBBox(ids) : undefined;
  if (!b) throw new Error('No board outline found; pass points for the pour.');
  const i = S.mil(A.inset_mm ?? 0.3);
  pts = [[b.minX + i, b.minY + i], [b.maxX - i, b.minY + i], [b.maxX - i, b.maxY - i], [b.minX + i, b.maxY - i]].map(([x, y]) => [S.mm(x), S.mm(y)]);
}
const src = [S.mil(pts[0][0]), S.mil(pts[0][1]), 'L'];
for (const [x, y] of pts.slice(1)) src.push(S.mil(x), S.mil(y));
src.push(S.mil(pts[0][0]), S.mil(pts[0][1]));
const poly = eda.pcb_MathPolygon.createPolygon(src);
if (!poly) throw new Error('Invalid pour outline');
const p = await eda.pcb_PrimitivePour.create(A.net, S.layer(A.layer), poly, undefined, true, A.name ?? (A.net + '_' + A.layer), A.priority ?? 1, S.mil(0.25), false);
if (!p) throw new Error('EasyEDA did not create the pour');
return { pour: p.getState_PrimitiveId(), points_mm: pts };
`;

export const ADD_BOARD_TEXT = String.raw`
await S.pcb();
const E = globalThis.EPCB_PrimitiveStringAlignMode || {};
const align = { center: E.CENTER ?? 5, left: E.LEFT_MIDDLE ?? 2, right: E.RIGHT_MIDDLE ?? 8 }[A.align ?? 'center'];
const made = [];
for (const t of A.texts) {
  const layer = S.layer(t.layer ?? A.layer ?? 'top_silk');
  const bottom = String(t.layer ?? A.layer ?? 'top_silk').startsWith('bottom');
  const size = t.size_mm ?? A.size_mm ?? 1.0;
  const s = await eda.pcb_PrimitiveString.create(layer, S.mil(t.x), S.mil(t.y), t.text, t.font ?? A.font ?? 'default', S.mil(size), S.mil(t.stroke_mm ?? Math.max(0.15, size / 6)), align, t.rotation ?? 0, false, 0, bottom, false);
  if (!s) throw new Error('EasyEDA did not place "' + t.text + '"');
  made.push(s.getState_PrimitiveId());
}
return { texts: made };
`;

export const DELETE_PCB = String.raw`
await S.pcb();
const kinds = [eda.pcb_PrimitiveLine, eda.pcb_PrimitiveVia, eda.pcb_PrimitiveArc, eda.pcb_PrimitivePolyline, eda.pcb_PrimitivePour, eda.pcb_PrimitiveFill, eda.pcb_PrimitiveString, eda.pcb_PrimitiveRegion, eda.pcb_PrimitiveComponent];
let deleted = 0;
const ids = [...(A.ids || [])];
if (A.net) {
  ids.push(...((await eda.pcb_PrimitiveLine.getAllPrimitiveId(A.net)) || []));
  ids.push(...((await eda.pcb_PrimitiveVia.getAllPrimitiveId(A.net)) || []));
  try { ids.push(...((await eda.pcb_PrimitiveArc.getAllPrimitiveId(A.net)) || [])); } catch (e) {}
}
for (const id of ids) {
  for (const k of kinds) {
    if (k && await k.get(id)) { if (await k.delete(id)) deleted++; break; }
  }
}
return { deleted, requested: ids.length };
`;

export const RUN_DRC = String.raw`
await S.pcb();
const r = await eda.pcb_Drc.check(A.strict !== false, false, true);
const flat = [];
const walk = (v, path) => {
  if (Array.isArray(v)) { v.forEach(x => walk(x, path)); return; }
  if (v && typeof v === 'object' && (v.errorType || v.rule || v.type || v.message)) { flat.push(Object.assign({ group: path }, S.plain(v))); return; }
  if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], path ? path + '/' + k : k);
};
walk(r, '');
return { violations: flat.length, items: flat.slice(0, A.limit ?? 200) };
`;

export const AUTO_ROUTE = String.raw`
await S.pcb();
const M = globalThis.EPCB_AutoRoutingExistingPrimitiveMode || {};
const O = globalThis.EPCB_AutoRoutingOptimization || {};
const props = { existingPrimitiveMode: A.keep_existing === false ? (M.REMOVE ?? 'remove') : (M.KEEP ?? 'keep'), optimization: A.priority === 'speed' ? (O.FASTER ?? 0) : (O.COMPLETION ?? 1) };
if (A.nets) props.RoutingNets = A.nets;
if (A.ignore_nets) props.ignoreNets = A.ignore_nets;
if (A.layers) props.layers = A.layers.map(S.layer);
return S.plain(await eda.pcb_Document.autoRouting(props));
`;

export const AUTO_PLACE = String.raw`
await S.pcb();
return S.plain(await eda.pcb_Document.autoLayout());
`;

export const SET_COPPER_LAYERS = String.raw`
await S.pcb();
return { ok: await eda.pcb_Layer.setTheNumberOfCopperLayers(A.count) };
`;

export const DESIGN_RULES = String.raw`
await S.pcb();
return {
  configuration: await eda.pcb_Drc.getCurrentRuleConfigurationName(),
  rules: S.plain(await eda.pcb_Drc.getCurrentRuleConfiguration()),
  net_classes: S.plain(await eda.pcb_Drc.getAllNetClasses()),
  differential_pairs: S.plain(await eda.pcb_Drc.getAllDifferentialPairs()),
  net_rules: S.plain(await eda.pcb_Drc.getNetRules())
};
`;

export const NET_CLASS = String.raw`
await S.pcb();
const existing = (await eda.pcb_Drc.getAllNetClasses()) || [];
if (existing.some(c => (c.name || c.netClassName) === A.name)) return { added: await eda.pcb_Drc.addNetToNetClass(A.name, A.nets) };
return { created: await eda.pcb_Drc.createNetClass(A.name, A.nets, null) };
`;

export const DIFF_PAIR = String.raw`
await S.pcb();
return { created: await eda.pcb_Drc.createDifferentialPair(A.name, A.positive, A.negative) };
`;

export const SCREENSHOT = String.raw`
const view = A.view ?? 'pcb';
if (view === 'pcb') { await S.pcb(); await eda.pcb_Document.zoomToBoardOutline(); }
if (view === 'schematic') { await S.sch(); await eda.dmt_EditorControl.zoomToAllPrimitives(); }
await new Promise(r => (typeof setTimeout === 'function' ? setTimeout(r, 600) : r()));
const d = await S.doc();
const img = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(d && d.tabId);
if (!img) throw new Error('EasyEDA returned no image');
return { mime: img.type || 'image/png', base64: await S.b64(img) };
`;

export const EXPORT_MANUFACTURING = String.raw`
await S.pcb();
const name = A.name || 'board';
const want = new Set(A.formats || ['gerber', 'bom', 'pick_and_place']);
const files = [];
if (want.has('gerber')) files.push(await S.file(await eda.pcb_ManufactureData.getGerberFile(name + '-gerber'), name + '-gerber.zip'));
if (want.has('bom')) files.push(await S.file(await eda.pcb_ManufactureData.getBomFile(name + '-bom', 'csv'), name + '-bom.csv'));
if (want.has('pick_and_place')) files.push(await S.file(await eda.pcb_ManufactureData.getPickAndPlaceFile(name + '-pick-and-place', 'csv', 'mm'), name + '-pick-and-place.csv'));
if (want.has('ipc2581')) files.push(await S.file(await eda.pcb_ManufactureData.getIpc2581CFile(name + '-ipc2581'), name + '-ipc2581.xml'));
if (want.has('odb')) files.push(await S.file(await eda.pcb_ManufactureData.getOpenDatabaseDoublePlusFile(name + '-odb'), name + '-odb.zip'));
if (want.has('step')) files.push(await S.file(await eda.pcb_ManufactureData.get3DFile(name, 'step'), name + '.step'));
if (want.has('netlist')) files.push(await S.file(await eda.pcb_ManufactureData.getNetlistFile(name + '-netlist'), name + '-netlist.enet'));
if (want.has('pdf')) files.push(await S.file(await eda.pcb_ManufactureData.getPdfFile(name), name + '.pdf'));
if (want.has('dxf')) files.push(await S.file(await eda.pcb_ManufactureData.getDxfFile(name), name + '.dxf'));
return { files };
`;

export const EXPORT_SCHEMATIC = String.raw`
await S.sch();
const name = A.name || 'schematic';
const f = A.format === 'png' ? await eda.sch_ManufactureData.getPngFile(name) : await eda.sch_ManufactureData.getSvgFile(name);
return { files: [await S.file(f, name + '.' + (A.format === 'png' ? 'png' : 'svg'))] };
`;

export const PROJECT_BACKUP = String.raw`
const p = await eda.dmt_Project.getCurrentProjectInfo();
const name = (A.name || (p && (p.friendlyName || p.name)) || 'project').replace(/[^A-Za-z0-9 _.-]/g, '_');
const f = await eda.sys_FileManager.getProjectFile(name, undefined, 'epro');
return { files: [await S.file(f, name + '.epro')] };
`;

export const BOARD_OUTLINE = String.raw`
await S.pcb();
const outline = S.layer('outline');
let removed = 0;
if (A.replace !== false) {
  for (const k of [eda.pcb_PrimitiveLine, eda.pcb_PrimitivePolyline, eda.pcb_PrimitiveArc]) {
    try { const ids = (await k.getAllPrimitiveId(undefined, outline)) || []; if (ids.length && await k.delete(ids)) removed += ids.length; } catch (e) {}
  }
}
const x = A.x_mm ?? 0, y = A.y_mm ?? 0, w = A.width_mm, h = A.height_mm;
const r = Math.min(A.corner_radius_mm ?? 0, w / 2, h / 2);
const pts = [];
const corner = (cx, cy, a0) => { for (let i = 0; i <= 8; i++) { const a = (a0 + i * 90 / 8) * Math.PI / 180; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } };
if (r > 0) { corner(x + w - r, y + r, 270); corner(x + w - r, y + h - r, 0); corner(x + r, y + h - r, 90); corner(x + r, y + r, 180); }
else pts.push([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
const src = [S.mil(pts[0][0]), S.mil(pts[0][1]), 'L'];
for (const [px, py] of pts.slice(1)) src.push(S.mil(px), S.mil(py));
src.push(S.mil(pts[0][0]), S.mil(pts[0][1]));
const poly = eda.pcb_MathPolygon.createPolygon(src);
const p = await eda.pcb_PrimitivePolyline.create('', outline, poly, S.mil(0.1), false);
if (!p) throw new Error('EasyEDA did not draw the outline');
return { outline: p.getState_PrimitiveId(), width_mm: w, height_mm: h, corner_radius_mm: r, replaced: removed };
`;

export const MOUNTING_HOLES = String.raw`
await S.pcb();
const SH = globalThis.EPCB_PrimitivePadShapeType || {};
const HT = globalThis.EPCB_PrimitivePadHoleType || {};
const made = [];
for (const hole of A.holes) {
  const drill = hole.drill_mm ?? A.drill_mm ?? 3.2;
  const plated = hole.plated ?? A.plated ?? true;
  const pad = plated ? (hole.pad_mm ?? A.pad_mm ?? 6) : drill;
  const p = await eda.pcb_PrimitivePad.create(S.layer('multi'), hole.number ?? '', S.mil(hole.x), S.mil(hole.y), 0, [SH.ELLIPSE ?? 'ELLIPSE', S.mil(pad), S.mil(pad)], hole.net ?? A.net ?? '', [HT.ROUND ?? 'ROUND', S.mil(drill)], 0, 0, 0, plated);
  if (!p) throw new Error('EasyEDA did not place the hole at ' + hole.x + ', ' + hole.y);
  made.push(p.getState_PrimitiveId());
}
return { holes: made };
`;

export const SCH_TEXT = String.raw`
await S.sch();
const made = [];
for (const t of A.texts) {
  const p = await eda.sch_PrimitiveText.create(t.x, t.y, t.text, t.rotation ?? 0, t.color ?? null, null, t.size ?? null, !!t.bold, false, false);
  if (!p) throw new Error('EasyEDA did not place "' + t.text + '"');
  made.push(p.getState_PrimitiveId());
}
return { texts: made };
`;

export const READ_BOARD = String.raw`
await S.pcb();
const outline = S.layer('outline');
const ids = [];
for (const k of [eda.pcb_PrimitiveLine, eda.pcb_PrimitivePolyline, eda.pcb_PrimitiveArc]) {
  try { ids.push(...(await k.getAllPrimitiveId(undefined, outline)) || []); } catch (e) {}
}
const ob = ids.length ? await eda.pcb_Primitive.getPrimitivesBBox(ids) : undefined;
const box = b => b ? { minX: S.mm(b.minX), minY: S.mm(b.minY), maxX: S.mm(b.maxX), maxY: S.mm(b.maxY) } : null;
const parts = [];
for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
  const p = S.pcbPart(c);
  let b;
  try { b = await eda.pcb_Primitive.getPrimitivesBBox([p.id]); } catch (e) {}
  p.bbox = box(b);
  let pins = [];
  try { pins = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(p.id)) || []; } catch (e) {}
  const raw = pins.length ? pins.map(x => ({ net: x.getState_Net ? x.getState_Net() : x.net, number: x.getState_PadNumber ? x.getState_PadNumber() : x.padNumber, x: x.getState_X ? x.getState_X() : x.x, y: x.getState_Y ? x.getState_Y() : x.y, pad: x.getState_Pad ? x.getState_Pad() : x.pad })) : (c.getState_Pads() || []).map(x => ({ net: x.net, number: x.padNumber }));
  p.pads = raw.map(x => ({ net: x.net || '', number: x.number }));
  const pts = raw.filter(x => typeof x.x === 'number');
  if (pts.length) {
    const r = x => (Array.isArray(x.pad) ? Math.max(Number(x.pad[1]) || 0, Number(x.pad[2]) || 0) : 0) / 2;
    p.copper = { minX: S.mm(Math.min(...pts.map(x => x.x - r(x)))), maxX: S.mm(Math.max(...pts.map(x => x.x + r(x)))), minY: S.mm(Math.min(...pts.map(x => x.y - r(x)))), maxY: S.mm(Math.max(...pts.map(x => x.y + r(x)))) };
  }
  parts.push(p);
}
return { board: box(ob), parts };
`;

export const REBUILD_POURS = String.raw`
await S.pcb();
const poured = [];
for (const p of (await eda.pcb_PrimitivePour.getAll()) || []) { try { const x = await p.rebuildCopperRegion(); if (x) poured.push(x); } catch (e) {} }
let islands = 0;
if (A.remove_islands !== false && poured.length) {
  const r = await eda.pcb_Drc.check(true, false, true);
  const free = new Set();
  const walk = v => { if (Array.isArray(v)) return v.forEach(walk); if (v && typeof v === 'object' && v.errorType) { if (v.isFree && v.objs) v.objs.forEach(o => free.add(o)); return; } if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(r);
  for (const x of poured) {
    const mine = ((x.getState_PourFills && x.getState_PourFills()) || []).map(f => f.id).filter(id => free.has(id));
    if (mine.length && await x.deletePourFills(mine)) islands += mine.length;
  }
}
return { pours: poured.length, rebuilt: poured.length, islands_removed: islands };
`;

export const SET_RULES = String.raw`
await S.pcb();
const cur = S.plain(await eda.pcb_Drc.getCurrentRuleConfiguration()) || {};
const base = cur.config || cur;
const merge = (t, s) => { for (const k of Object.keys(s)) { if (s[k] && typeof s[k] === 'object' && !Array.isArray(s[k]) && t[k] && typeof t[k] === 'object') merge(t[k], s[k]); else t[k] = s[k]; } return t; };
const done = {};
if (A.patch) {
  merge(base, A.patch.config || A.patch);
  if (!(await eda.pcb_Drc.overwriteCurrentRuleConfiguration(base))) throw new Error('EasyEDA refused the rule change');
  done.rules = true;
}
if (A.net_rules) {
  const rules = S.plain(await eda.pcb_Drc.getNetRules()) || [];
  const missing = Object.keys(A.net_rules).filter(n => !rules.some(r => r.name === n));
  for (const r of rules) if (A.net_rules[r.name]) Object.assign(r, A.net_rules[r.name]);
  if (!(await eda.pcb_Drc.overwriteNetRules(rules))) throw new Error('EasyEDA refused the net rules');
  done.net_rules = rules.filter(r => A.net_rules[r.name]).map(r => r.name);
  if (missing.length) done.unknown_nets = missing;
}
return Object.assign(done, { configuration: await eda.pcb_Drc.getCurrentRuleConfigurationName() });
`;
export const REPAIR_IMPORT = String.raw`
const out = { steps: [] };
const boards = S.plain(await eda.dmt_Board.getAllBoardsInfo()) || [];
const pcbs = S.plain(await eda.dmt_Pcb.getAllPcbsInfo()) || [];
const schs = S.plain(await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
const loosePcb = pcbs.find(p => !p.parentBoardName);
if (loosePcb) {
  const sch = A.schematic_uuid || (schs[0] && schs[0].uuid);
  const name = await eda.dmt_Board.createBoard(sch, loosePcb.uuid);
  out.steps.push(name ? 'linked PCB ' + loosePcb.name + ' with its schematic as board ' + name : 'could not link the PCB: drag it onto the board in the Project panel');
}
await S.pcb();
const fps = new Map((await eda.pcb_PrimitiveComponent.getAll()).map(c => [c.getState_Designator(), S.plain(c.getState_Footprint())]));
await S.sch();
const parts = await eda.sch_PrimitiveComponent.getAll(undefined, true);
let linked = 0; const nofp = [];
for (const c of parts.filter(c => c.getState_ComponentType() === 'part')) {
  if ((S.plain(c.getState_Footprint()) || {}).uuid) continue;
  const fp = fps.get(c.getState_Designator());
  if (!fp) { nofp.push(c.getState_Designator()); continue; }
  if (await eda.sch_PrimitiveComponent.modify(c.getState_PrimitiveId(), { otherProperty: { Footprint: fp.uuid } })) linked++;
}
out.steps.push('gave ' + linked + ' schematic parts the footprint their PCB part uses');
if (nofp.length) out.parts_without_pcb_footprint = nofp;
const flags = parts.filter(c => c.getState_ComponentType() === 'netflag' && /PWR_FLAG/i.test(c.getState_Net() || ''));
if (flags.length && await eda.sch_PrimitiveComponent.delete(flags.map(c => c.getState_PrimitiveId()))) out.steps.push('removed ' + flags.length + ' KiCad PWR_FLAG markers, which EasyEDA turns into one global net that shorts every rail they touch');
await eda.sch_Document.save();
await S.pcb();
out.import_dialog = await eda.pcb_Document.importChanges();
out.next = out.import_dialog ? 'EasyEDA shows "Confirm Importing changes": click Apply Changes, then list_nets side pcb and run_drc. Netless vias and pours left from the import show up there; give stitching vias the GND net or delete them, and re-pour.' : 'Import Changes did not open: read the EasyEDA Log panel.';
return out;
`;

export const READ_COPPER = String.raw`
await S.pcb();
const L = id => String(S.layerName(id));
const layers = ((await eda.pcb_Layer.getAllLayers()) || []).map(l => L(l.layerId ?? l.id)).filter(n => n === 'top' || n === 'bottom' || /^inner_\d+$/.test(n));
const order = ['top', ...layers.filter(n => n.startsWith('inner_')).sort((a, b) => Number(a.slice(6)) - Number(b.slice(6))), 'bottom'];
const tracks = [];
for (const t of (await eda.pcb_PrimitiveLine.getAll()) || []) {
  const layer = L(t.getState_Layer());
  if (!order.includes(layer)) continue;
  tracks.push({ id: t.getState_PrimitiveId(), net: t.getState_Net() || '', layer, x1: S.mm(t.getState_StartX()), y1: S.mm(t.getState_StartY()), x2: S.mm(t.getState_EndX()), y2: S.mm(t.getState_EndY()), width: S.mm(t.getState_LineWidth()) });
}
try {
  for (const a of (await eda.pcb_PrimitiveArc.getAll()) || []) {
    const layer = L(a.getState_Layer());
    if (!order.includes(layer)) continue;
    tracks.push({ id: a.getState_PrimitiveId(), net: a.getState_Net() || '', layer, x1: S.mm(a.getState_StartX()), y1: S.mm(a.getState_StartY()), x2: S.mm(a.getState_EndX()), y2: S.mm(a.getState_EndY()), width: S.mm(a.getState_LineWidth()) });
  }
} catch (e) {}
const vias = ((await eda.pcb_PrimitiveVia.getAll()) || []).map(v => ({ id: v.getState_PrimitiveId(), net: v.getState_Net() || '', x: S.mm(v.getState_X()), y: S.mm(v.getState_Y()), d: S.mm(v.getState_Diameter()), drill: S.mm(v.getState_HoleDiameter()) }));
const padOf = (x, ref) => {
  const g = k => (x['getState_' + k] ? x['getState_' + k]() : x[k.charAt(0).toLowerCase() + k.slice(1)]);
  const shape = g('Pad') || [];
  const lay = Number(g('Layer'));
  const w = typeof shape[1] === 'number' ? S.mm(shape[1]) : 0.5;
  const h = typeof shape[2] === 'number' ? S.mm(shape[2]) : w;
  return { id: g('PrimitiveId'), ref, number: String(g('PadNumber') ?? ''), net: g('Net') || '', layers: lay === 12 ? 'all' : [L(lay)], x: S.mm(g('X')), y: S.mm(g('Y')), w, h, rotation: Number(g('Rotation')) || 0 };
};
const pads = [];
const parts = [];
for (const c of (await eda.pcb_PrimitiveComponent.getAll()) || []) {
  const id = c.getState_PrimitiveId();
  const ref = c.getState_Designator();
  let pins = [];
  try { pins = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id)) || []; } catch (e) {}
  for (const p of pins) pads.push(padOf(p, ref));
  let b;
  try { b = await eda.pcb_Primitive.getPrimitivesBBox([id]); } catch (e) {}
  parts.push({ ref, x: S.mm(c.getState_X()), y: S.mm(c.getState_Y()), layer: L(c.getState_Layer()), value: c.getState_Name(), footprint: (c.getState_Footprint() || {}).name, lcsc: c.getState_SupplierId() || '', mpn: c.getState_ManufacturerId() || '', in_bom: c.getState_AddIntoBom(), bbox: b ? { minX: S.mm(b.minX), minY: S.mm(b.minY), maxX: S.mm(b.maxX), maxY: S.mm(b.maxY) } : null });
}
const seen = new Set(pads.map(p => p.id));
try { for (const p of (await eda.pcb_PrimitivePad.getAll()) || []) { const f = padOf(p, 'FREE'); if (!seen.has(f.id)) pads.push(f); } } catch (e) {}
const pours = new Map();
for (const p of (await eda.pcb_PrimitivePour.getAll()) || []) pours.set(p.getState_PrimitiveId(), { net: p.getState_Net() || '', layer: L(p.getState_Layer()) });
const fills = [];
for (const x of (await eda.pcb_PrimitivePoured.getAll()) || []) {
  const owner = pours.get(x.getState_PourPrimitiveId()) || { net: '', layer: '' };
  for (const f of x.getState_PourFills() || []) if (f.fill !== false) fills.push({ id: f.id, net: owner.net, layer: owner.layer, path: S.plain(f.path) });
}
return { units: 'mil-paths', layers: order, tracks, vias, pads, parts, fills };
`;

export const READ_PINS = String.raw`
await S.sch();
const out = [];
for (const c of (await eda.sch_PrimitiveComponent.getAll(undefined, true)) || []) {
  if (c.getState_ComponentType() !== 'part') continue;
  let pins = [];
  try { pins = (await c.getAllPins()) || []; } catch (e) { try { pins = (await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId())) || []; } catch (e2) {} }
  const g = (p, k) => (p['getState_' + k] ? p['getState_' + k]() : p[k.charAt(0).toLowerCase() + k.slice(1)]);
  out.push({ ref: c.getState_Designator(), pins: pins.map(p => ({ number: String(g(p, 'PinNumber') ?? ''), name: String(g(p, 'PinName') ?? '') })) });
}
return out;
`;

export const APPLY_STITCH = String.raw`
await S.pcb();
let vias = 0, segs = 0;
for (const s of A.plan) {
  const v = await eda.pcb_PrimitiveVia.create(s.net, S.mil(s.via.x), S.mil(s.via.y), S.mil(s.via.drill_mm), S.mil(s.via.diameter_mm));
  if (v) vias++;
  const [[x1, y1], [x2, y2]] = s.track.points;
  const t = await eda.pcb_PrimitiveLine.create(s.net, S.layer(s.track.layer === 'top' || s.track.layer === 'bottom' ? s.track.layer : s.track.layer.replace('_', '')), S.mil(x1), S.mil(y1), S.mil(x2), S.mil(y2), S.mil(s.track.width_mm), false);
  if (t) segs++;
}
for (const p of (await eda.pcb_PrimitivePour.getAll()) || []) { try { await p.rebuildCopperRegion(); } catch (e) {} }
return { vias, tracks: segs };
`;

export const PROJECT_ID = String.raw`
const p = await eda.dmt_Project.getCurrentProjectInfo();
return p ? { uuid: p.uuid, name: p.friendlyName || p.name } : null;
`;
