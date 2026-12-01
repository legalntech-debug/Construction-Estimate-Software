/* =========================================================
SUBDIVISION GENERATE — one place that turns the input-form
configuration into pieces (used by the live previews AND by
the final preview / print page, so both always agree).
---------------------------------------------------------
Modes:  SIMPLE · CORNER · WITH_ROAD · CUSTOM_GRID · TEMPLATE · MANUAL
Every layout is first built on the plot's bounding rectangle and
is then trimmed to the real outline (L-shape, trapezoid, free
polygon), so irregular land can use the same layouts.
Pure functions, no React / DOM.
========================================================= */

import type { PieceInfo } from "./subdivisionTypes";
import {
  MeasurementUnit,
  OutlineLike,
  PolySpec,
  clipSpecsToOutline,
  TemplateConfig,
  buildTemplateResult,
  generateCustomLayoutPieces,
  polysToPieceInfos,
  checkLayout,
  LayoutCheck,
} from "./subdivisionLayouts";

export const MAX_SIMPLE_PIECES = 100;
export const MAX_GRID_SIDE = 40;

const num = (v: unknown) => Math.max(0, Number(v) || 0);
const rect = (x: number, y: number, w: number, d: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + d },
  { x, y: y + d },
];
const alphaLabel = (i: number) => {
  // A..Z, then AA, AB ...
  let n = i;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
};

export interface GenerateResult {
  pieces: PieceInfo[];
  /** information (pieces trimmed to the outline ...) */
  notes: string[];
  /** problems (a row wider than the plot ...) */
  issues: string[];
  check: LayoutCheck;
}

/** Builds the un-trimmed polygons for the four "classic" modes. */
function classicSpecs(W: number, D: number, config: any, unit: MeasurementUnit): PolySpec[] {
  const mode = config?.mode || "SIMPLE";
  const u = unit === "METERS" ? "m" : "ft";
  const specs: PolySpec[] = [];

  if (mode === "SIMPLE") {
    const { count, direction, splitBy, customPieces } = config;
    if (splitBy === "CUSTOM" && Array.isArray(customPieces) && customPieces.length > 0) {
      let cursor = 0;
      customPieces.forEach((cp: any, i: number) => {
        const w = num(cp.widthFt);
        const d = num(cp.depthFt);
        const label = String(cp.label || "").trim().toUpperCase() || `PLOT ${i + 1}`;
        if (direction === "HORIZONTAL") {
          // strips from top to bottom: depth comes from the row, width is the full plot width
          const dd = d > 0 ? d : 0;
          if (dd > 0) specs.push({ label, kind: "PLOT", polygon: rect(0, cursor, W, dd) });
          cursor += dd;
        } else {
          const ww = w > 0 ? w : 0;
          if (ww > 0) specs.push({ label, kind: "PLOT", polygon: rect(cursor, 0, ww, D) });
          cursor += ww;
        }
      });
      return specs;
    }
    const n = Math.max(1, Math.min(MAX_SIMPLE_PIECES, Math.round(Number(count)) || 1));
    for (let i = 0; i < n; i++) {
      if (direction === "HORIZONTAL") specs.push({ label: `PLOT ${i + 1}`, kind: "PLOT", polygon: rect(0, (D / n) * i, W, D / n) });
      else specs.push({ label: `PLOT ${i + 1}`, kind: "PLOT", polygon: rect((W / n) * i, 0, W / n, D) });
    }
    return specs;
  }

  if (mode === "CORNER" || mode === "CUSTOM_GRID") {
    const corner = config.corner || { side1Pieces: 3, side2Pieces: 2 };
    const cols = Math.max(1, Math.min(MAX_GRID_SIDE, Math.round(Number(corner.side1Pieces)) || 3));
    const rows = Math.max(1, Math.min(MAX_GRID_SIDE, Math.round(Number(corner.side2Pieces)) || 2));
    const pw = W / cols;
    const ph = D / rows;
    let idx = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        specs.push({ label: `PLOT ${alphaLabel(idx)}`, kind: "PLOT", polygon: rect(c * pw, r * ph, pw, ph) });
        idx++;
      }
    }
    return specs;
  }

  if (mode === "WITH_ROAD") {
    const road = config.road || { roadSide: "TOP", roadWidthFt: 10 };
    const roadW = Math.min(num(road.roadWidthFt) || 10, Math.max(W, D));
    const side = road.roadSide || "TOP";
    let x0 = 0, y0 = 0, x1 = W, y1 = D;
    let roadPoly;
    if (side === "TOP") { roadPoly = rect(0, 0, W, Math.min(roadW, D)); y0 = Math.min(roadW, D); }
    else if (side === "BOTTOM") { roadPoly = rect(0, Math.max(0, D - roadW), W, Math.min(roadW, D)); y1 = Math.max(0, D - roadW); }
    else if (side === "LEFT") { roadPoly = rect(0, 0, Math.min(roadW, W), D); x0 = Math.min(roadW, W); }
    else { roadPoly = rect(Math.max(0, W - roadW), 0, Math.min(roadW, W), D); x1 = Math.max(0, W - roadW); }
    specs.push({ label: `ROAD (${roadW} ${u})`, kind: "REMAINDER", polygon: roadPoly });

    const rw = x1 - x0;
    const rh = y1 - y0;
    const n = Math.max(1, Math.min(MAX_SIMPLE_PIECES, Math.round(Number(config.count)) || 1));
    const direction = config.direction || "VERTICAL";
    for (let i = 0; i < n; i++) {
      if (direction === "HORIZONTAL") specs.push({ label: `PLOT ${i + 1}`, kind: "PLOT", polygon: rect(x0, y0 + (rh / n) * i, rw, rh / n) });
      else specs.push({ label: `PLOT ${i + 1}`, kind: "PLOT", polygon: rect(x0 + (rw / n) * i, y0, rw / n, rh) });
    }
    return specs;
  }
  return specs;
}

/**
 * Pieces for any mode. (plotW, plotD) is the bounding box of the land;
 * `outline` (optional) is the real boundary used to trim the pieces.
 */
export function generateSubdivision(
  plotW: number,
  plotD: number,
  config: any,
  unit: MeasurementUnit = "FEET",
  outline: OutlineLike | null = null
): GenerateResult {
  const W = num(plotW);
  const D = num(plotD);
  const mode = config?.mode || "SIMPLE";
  let pieces: PieceInfo[] = [];
  let notes: string[] = [];
  let issues: string[] = [];

  if (config && W > 0 && D > 0) {
    if (mode === "TEMPLATE" && config.template) {
      const t = buildTemplateResult(W, D, config.template as TemplateConfig, unit, outline);
      pieces = t.pieces;
      notes = t.notes;
      issues = t.issues;
    } else if (mode === "MANUAL") {
      pieces = generateCustomLayoutPieces(W, D, config, unit, outline);
    } else {
      const clipped = clipSpecsToOutline(classicSpecs(W, D, config, unit), outline);
      pieces = polysToPieceInfos(clipped.specs);
      notes = clipped.notes;
    }
  }
  const check = checkLayout(W, D, pieces, unit, outline);
  issues = [...issues, ...check.issues];
  return { pieces, notes, issues, check };
}

export const generateSubdivisionPieces = (plotW: number, plotD: number, config: any, unit: MeasurementUnit = "FEET", outline: OutlineLike | null = null) =>
  generateSubdivision(plotW, plotD, config, unit, outline).pieces;
