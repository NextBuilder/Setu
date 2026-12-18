import { calc } from "../tools/engineering.mjs";

const MIL = 0.0254;
export const OZ_MM = 0.035;

export function ipc2152AreaMil2(i, rise) {
  return (117.555 * rise ** -0.913 + 1.15) * i ** (0.84 * rise ** -0.108 + 1.159);
}

export function ipc2152WidthMm(i, rise, thicknessMm) {
  return (ipc2152AreaMil2(i, rise) / (thicknessMm / MIL)) * MIL;
}

export function ipc2152RiseC(i, widthMm, thicknessMm) {
  const area = (widthMm / MIL) * (thicknessMm / MIL);
  let lo = 0.5;
  let hi = 400;
  if (ipc2152AreaMil2(i, hi) > area) return hi;
  for (let k = 0; k < 80; k++) {
    const mid = (lo + hi) / 2;
    if (ipc2152AreaMil2(i, mid) > area) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export const ipc2221WidthMm = (i, rise, thicknessMm, external) => calc.ipc2221WidthMm(i, rise, thicknessMm, external);

export function viaCurrentA(drillMm, platingMm = 0.018, rise = 20) {
  return calc.ipc2221K(true) * rise ** 0.44 * (calc.viaBarrelArea(drillMm, platingMm) / (MIL * MIL)) ** 0.725;
}

export const IPC_BASIS =
  "Track widths: IPC-2152 baseline chart (Brooks & Adam curve fit, no adjacent planes, so conservative) for PASS, and IPC-2221 (I = k·ΔT^0.44·A^0.725) as the hard minimum. Vias: IPC-2221 external constant applied to the plated barrel.";
