/* =========================================================
BAND CONVERT — turns ready-made pieces (any layout) into the
"rows + roads" bands, so every layout can be edited with
free names, sizes and any number of plots.
Returns null when the pieces do not form clean rows / columns
(the caller then falls back to the MANUAL editor).
Pure functions, no React / DOM.
========================================================= */

import type { PieceInfo } from "./subdivisionTypes";
import { BandDef, BandPlot, BandsConfig, newBandUid, newOpenBand, newRoadBand } from "./bandLayout";

interface R {
  label: string;
  kind: "PLOT" | "REMAINDER";
  x: number;
  y: number;
  w: number;
  d: number;
}

const r2 = (n: number) => Number(n.toFixed(2));
const TOL = 0.02;
const isRoadLike = (label: string) => /^(ROAD|PASSAGE)/i.test((label || "").trim());
const autoLabel = (label: string) => /^PLOT\s+[A-Z0-9]+$/i.test((label || "").trim());

function tryRows(rects: R[], rowLen: number): BandDef[] | null {
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const groups: R[][] = [];
  for (const r of sorted) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g[0].y - r.y) < TOL) g.push(r);
    else groups.push([r]);
  }

  const bands: BandDef[] = [];
  let v = 0;
  for (const g of groups) {
    const top = g[0].y;
    if (top < v - TOL) return null; // rows overlap
    if (top > v + TOL) bands.push({ ...newOpenBand(r2(top - v), "OPEN LAND") });
    const depth = Math.max(...g.map((r) => r.d));
    g.sort((a, b) => a.x - b.x);

    if (g.length === 1 && g[0].kind === "REMAINDER" && Math.abs(g[0].w - rowLen) < TOL) {
      const lab = g[0].label;
      if (isRoadLike(lab)) bands.push({ ...newRoadBand(r2(depth)), label: /^ROAD\s*\(/i.test(lab) ? "" : lab });
      else bands.push({ ...newOpenBand(r2(depth), lab) });
    } else {
      let cursor = 0;
      const plots: BandPlot[] = [];
      let restMode: BandDef["restMode"] = "NONE";
      let restLabel = "";
      for (let i = 0; i < g.length; i++) {
        const r = g[i];
        if (Math.abs(r.x - cursor) > TOL) return null; // gap inside the row
        if (r.kind === "REMAINDER") {
          if (i !== g.length - 1) return null; // only at the end of the row
          restMode = "OPEN";
          restLabel = r.label;
        } else {
          plots.push({ label: autoLabel(r.label) ? "" : r.label, widthFt: r2(r.w), depthFt: Math.abs(r.d - depth) < TOL ? 0 : r2(r.d) });
        }
        cursor += r.w;
      }
      if (plots.length === 0) return null;
      bands.push({
        uid: newBandUid(),
        kind: "PLOTS",
        label: "",
        depthFt: r2(depth),
        count: plots.length,
        plotWidthFt: plots[0].widthFt,
        namePrefix: "",
        restMode,
        restLabel,
        plots,
      });
    }
    v = top + depth;
  }
  return bands.length ? bands : null;
}

/** Rows (stacked top -> bottom) first, then columns (stacked left -> right). */
export function piecesToBands(pieces: PieceInfo[], plotW: number, plotD: number): BandsConfig | null {
  if (pieces.length === 0 || pieces.some((p) => !p.isRect)) return null;
  const rects: R[] = pieces.map((p) => ({ label: p.label, kind: p.kind, x: p.bbox.minX, y: p.bbox.minY, w: p.bbox.w, d: p.bbox.h }));

  const rows = tryRows(rects, plotW);
  if (rows) return { direction: "ROWS", bands: rows };

  // columns = rows of the transposed layout
  const t: R[] = rects.map((r) => ({ label: r.label, kind: r.kind, x: r.y, y: r.x, w: r.d, d: r.w }));
  const cols = tryRows(t, plotD);
  if (cols) return { direction: "COLUMNS", bands: cols };
  return null;
}
