/* =========================================================
BAND LAYOUT — rows of plots, roads, gardens and remaining land
---------------------------------------------------------
The land is cut into BANDS that are stacked one after another:

  ROW OF PLOTS  (e.g. 10 plots of 20 x 50)
  ROAD          (e.g. 20 ft)
  ROW OF PLOTS  (facing row)
  ROW OF PLOTS  (back to back)
  ROAD
  REMAINING     (garden / open land, or plots of 20 x <remaining depth>)

Every band has its own depth. A band with depth 0 is AUTO: it takes
whatever depth is left (the remaining land). Every plot in a row has
its own name and width (and optionally its own depth).

ROWS    : bands are stacked top -> bottom, plots run left -> right.
COLUMNS : bands are stacked left -> right, plots run top -> bottom.

Pure functions, no React / DOM.
========================================================= */

export type BandKind = "PLOTS" | "ROAD" | "OPEN";
export type BandRestMode = "OPEN" | "PLOT" | "NONE";
export type BandDirection = "ROWS" | "COLUMNS";

export interface BandPlot {
  label: string; // "" = automatic name
  widthFt: number; // size along the row
  depthFt: number; // 0 = same as the band depth
}

export interface BandDef {
  uid: string;
  kind: BandKind;
  label: string; // row name / road name / garden name
  depthFt: number; // thickness of the band, 0 = AUTO (remaining land)
  count: number; // PLOTS: number of plots in the row
  plotWidthFt: number; // PLOTS: default plot width
  namePrefix: string; // PLOTS: "A" -> A1, A2 ... ("" = PLOT n)
  restMode: BandRestMode; // PLOTS: what happens to the width that is left over
  restLabel: string;
  plots: BandPlot[]; // PLOTS: one entry per plot
}

export interface BandsConfig {
  direction: BandDirection;
  bands: BandDef[];
}

export interface BandRect {
  label: string;
  kind: "PLOT" | "REMAINDER";
  x: number;
  y: number;
  w: number;
  d: number;
}

export const MAX_BAND_PLOTS = 100;
export const MAX_BANDS = 40;

const r2 = (n: number) => Number(n.toFixed(2));
const num = (v: unknown) => Math.max(0, Number(v) || 0);

export const newBandUid = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Length of a band along the plot (the width of a row). */
export const bandRowLength = (plotW: number, plotD: number, dir: BandDirection) => (dir === "COLUMNS" ? plotD : plotW);
/** Total length available for stacking the bands. */
export const bandStackLength = (plotW: number, plotD: number, dir: BandDirection) => (dir === "COLUMNS" ? plotW : plotD);

export function makePlots(count: number, width: number, old: BandPlot[] = []): BandPlot[] {
  const n = Math.max(0, Math.min(MAX_BAND_PLOTS, Math.round(count) || 0));
  const out: BandPlot[] = [];
  for (let i = 0; i < n; i++) out.push(old[i] ? { ...old[i] } : { label: "", widthFt: r2(width), depthFt: 0 });
  return out;
}

export function newPlotsBand(rowLen: number, depth: number, unit: "FEET" | "METERS" = "FEET", label = ""): BandDef {
  const typical = unit === "METERS" ? 6 : 20;
  const count = Math.max(1, Math.min(MAX_BAND_PLOTS, Math.round(rowLen / typical) || 1));
  const width = r2(rowLen / count);
  return {
    uid: newBandUid(),
    kind: "PLOTS",
    label,
    depthFt: r2(depth),
    count,
    plotWidthFt: width,
    namePrefix: "",
    restMode: "OPEN",
    restLabel: "OPEN LAND",
    plots: makePlots(count, width),
  };
}

export function newRoadBand(width: number): BandDef {
  return { uid: newBandUid(), kind: "ROAD", label: "", depthFt: r2(width), count: 0, plotWidthFt: 0, namePrefix: "", restMode: "NONE", restLabel: "", plots: [] };
}

export function newOpenBand(depth: number, label = "GARDEN"): BandDef {
  return { uid: newBandUid(), kind: "OPEN", label, depthFt: r2(depth), count: 0, plotWidthFt: 0, namePrefix: "", restMode: "NONE", restLabel: "", plots: [] };
}

/** Starting layout: row of plots, road, row of plots. */
export function defaultBands(plotW: number, plotD: number, unit: "FEET" | "METERS" = "FEET"): BandsConfig {
  const road = unit === "METERS" ? 3 : 10;
  const rowD = Math.max(0, (plotD - road) / 2);
  return {
    direction: "ROWS",
    bands: [newPlotsBand(plotW, rowD, unit, "FRONT ROW"), newRoadBand(road), newPlotsBand(plotW, rowD, unit, "BACK ROW")],
  };
}

/** Depth of every band (AUTO bands share the land that is left). */
export function resolveBandDepths(bands: BandDef[], stackLen: number): number[] {
  const fixed = bands.reduce((s, b) => s + (num(b.depthFt) > 0 ? num(b.depthFt) : 0), 0);
  const autos = bands.filter((b) => num(b.depthFt) <= 0).length;
  const each = autos > 0 ? Math.max(0, (stackLen - fixed) / autos) : 0;
  return bands.map((b) => (num(b.depthFt) > 0 ? num(b.depthFt) : each));
}

export interface BandsBuild {
  rects: BandRect[];
  usedDepth: number;
  balanceDepth: number;
  plotCount: number;
  issues: string[];
}

/** Rectangles for every plot / road / open piece, in plot coordinates. */
export function buildBandRects(plotW: number, plotD: number, cfg: BandsConfig, unit: "FEET" | "METERS" = "FEET"): BandsBuild {
  const u = unit === "METERS" ? "m" : "ft";
  const dir: BandDirection = cfg.direction === "COLUMNS" ? "COLUMNS" : "ROWS";
  const rowLen = bandRowLength(plotW, plotD, dir);
  const stackLen = bandStackLength(plotW, plotD, dir);
  const bands = cfg.bands || [];
  const depths = resolveBandDepths(bands, stackLen);
  const issues: string[] = [];
  const rects: BandRect[] = [];

  // local coordinates: u along the band, v along the stacking direction
  const push = (label: string, kind: "PLOT" | "REMAINDER", uPos: number, vPos: number, uLen: number, vLen: number) => {
    if (uLen <= 0 || vLen <= 0) return;
    if (dir === "ROWS") rects.push({ label, kind, x: uPos, y: vPos, w: uLen, d: vLen });
    else rects.push({ label, kind, x: vPos, y: uPos, w: vLen, d: uLen });
  };

  let v = 0;
  let plotNo = 0;
  bands.forEach((b, bi) => {
    const depth = depths[bi];
    const name = (b.label || "").trim().toUpperCase();
    const rowName = name || `ROW ${bi + 1}`;

    if (b.kind === "ROAD") {
      push(name || `ROAD (${r2(depth)} ${u})`, "REMAINDER", 0, v, rowLen, depth);
    } else if (b.kind === "OPEN") {
      push(name || "OPEN LAND", "REMAINDER", 0, v, rowLen, depth);
    } else {
      const prefix = (b.namePrefix || "").trim().toUpperCase();
      const plots = b.plots || [];
      let cursor = 0;
      for (let i = 0; i < plots.length; i++) {
        const p = plots[i];
        const w = num(p.widthFt);
        const d = num(p.depthFt) > 0 ? num(p.depthFt) : depth;
        plotNo++;
        const label = (p.label || "").trim().toUpperCase() || (prefix ? `${prefix}${i + 1}` : `PLOT ${plotNo}`);
        if (w <= 0 || d <= 0) continue;
        push(label, "PLOT", cursor, v, w, d);
        cursor += w;
        if (d > depth + 0.01) issues.push(`"${label}" (${r2(d)} ${u}) is deeper than its band "${rowName}" (${r2(depth)} ${u}).`);
      }
      const left = rowLen - cursor;
      if (left < -0.01) {
        issues.push(`${rowName}: plots add up to ${r2(cursor)} ${u}, which is more than the available ${r2(rowLen)} ${u}.`);
      } else if (left > 0.05) {
        if (b.restMode === "PLOT") {
          plotNo++;
          push(prefix ? `${prefix}${plots.length + 1}` : `PLOT ${plotNo}`, "PLOT", cursor, v, left, depth);
        } else if (b.restMode !== "NONE") {
          push((b.restLabel || "").trim().toUpperCase() || "OPEN LAND", "REMAINDER", cursor, v, left, depth);
        }
      }
      if (plots.length === 0) issues.push(`${rowName}: this row has no plots.`);
    }
    v += depth;
  });

  if (v > stackLen + 0.01) issues.push(`Bands add up to ${r2(v)} ${u}, which is more than the plot ${dir === "ROWS" ? "depth" : "width"} (${r2(stackLen)} ${u}).`);

  return {
    rects,
    usedDepth: r2(v),
    balanceDepth: r2(Math.max(0, stackLen - v)),
    plotCount: rects.filter((r) => r.kind === "PLOT").length,
    issues,
  };
}
