/* =========================================================
PLOT OUTLINE — the real boundary of the land (pure functions)
---------------------------------------------------------
Rectangle / square / trapezoid / L-shape / free polygon
(irregular) -> one polygon in plot coordinates:
origin = top-left corner of the plot's bounding box,
x to the right, y downwards, in the plot's unit.

The subdivision layouts (rows, roads, grid ...) are first built
on the bounding box and are then trimmed to this outline, so an
irregular plot can use the same big layouts as a rectangle.
========================================================= */

import type { Corner, Pt } from "./subdivisionTypes";
import { polygonArea, polygonBBox, rectPlot, simplifyPolygon } from "./subdivisionEngine";
import { completeQuadSides, lShapeFromDims, quadFromDims } from "../construction-plan/engine/plotShapeFit";

export interface OutlineInput {
  shape: string; // RECTANGLE | SQUARE | TRAPEZOIDAL | L-SHAPE | POLYGON | IRREGULAR | ""
  A: number; // front (bottom) width
  B: number; // rear (top) width
  C: number; // left depth
  D: number; // right depth
  E?: number; // L-shape: notch width
  F?: number; // L-shape: notch depth
  notchCorner?: Corner;
  points?: Pt[]; // POLYGON / IRREGULAR: corners in order
}

export interface PlotOutline {
  /** Polygon, shifted so that its bounding box starts at (0, 0). */
  polygon: Pt[];
  /** Bounding box size — the rectangle that the layouts are first built on. */
  width: number;
  depth: number;
  area: number;
  /** True when the outline is just the bounding rectangle. */
  isRect: boolean;
}

const r4 = (n: number) => Number(n.toFixed(4));
const n0 = (v: unknown) => Math.max(0, Number(v) || 0);

export const isFreeShape = (shape: string) => {
  const s = (shape || "").toUpperCase();
  return s === "POLYGON" || s === "IRREGULAR";
};

/** Default four corners for a new free-shape plot (a slightly skewed quadrilateral). */
export const defaultFreePoints = (w = 60, d = 40): Pt[] => [
  { x: 0, y: 0 },
  { x: r4(w), y: 0 },
  { x: r4(w), y: r4(d) },
  { x: 0, y: r4(d) },
];

function normalise(poly: Pt[]): PlotOutline | null {
  const clean = simplifyPolygon(poly.map((p) => ({ x: Number(p.x) || 0, y: Number(p.y) || 0 })));
  if (clean.length < 3) return null;
  const bb = polygonBBox(clean);
  const shifted = clean.map((p) => ({ x: r4(p.x - bb.minX), y: r4(p.y - bb.minY) }));
  const area = polygonArea(shifted);
  if (bb.w <= 0 || bb.h <= 0 || area <= 0) return null;
  const isRect = shifted.length === 4 && Math.abs(area - bb.w * bb.h) < 1e-3;
  return { polygon: shifted, width: r4(bb.w), depth: r4(bb.h), area: r4(area), isRect };
}

/** Builds the outline. Returns null while the dimensions are still incomplete. */
export function buildPlotOutline(input: OutlineInput): PlotOutline | null {
  const shape = (input.shape || "RECTANGLE").toUpperCase();
  const A = n0(input.A);
  const B = n0(input.B) || A;
  const C = n0(input.C);
  const D = n0(input.D) || C;

  if (isFreeShape(shape)) {
    const pts = input.points || [];
    return pts.length >= 3 ? normalise(pts) : null;
  }

  // Same geometry as the construction plan:
  //  A = front (road side, bottom) width, B = rear (top) width, C = left depth, D = right depth.
  //  One blank side is calculated from the other three.
  if (shape === "TRAPEZOIDAL") {
    const q = completeQuadSides(n0(input.A), n0(input.B), n0(input.C), n0(input.D));
    if (!(q.A > 0 && q.B > 0 && q.C > 0 && q.D > 0)) return null;
    return normalise(quadFromDims(q.A, q.B, q.C, q.D));
  }

  // L-SHAPE (plain or TYPE 1-6): A front width, B right short side, C top width, D left full height, E / F notch
  if (shape.includes("L-SHAPE")) {
    const g = lShapeFromDims({ A: input.A, B: input.B, C: input.C, D: input.D, E: input.E, F: input.F }, shape);
    return g ? normalise(g.poly) : null;
  }

  if (A <= 0 || C <= 0) return null;
  return normalise(rectPlot(A, C));
}

/** Length of every edge of a polygon (edge i = point i -> point i+1). */
export function edgeLengths(poly: Pt[]): number[] {
  return poly.map((p, i) => {
    const q = poly[(i + 1) % poly.length];
    return Math.hypot(q.x - p.x, q.y - p.y);
  });
}

/** True when two non-neighbouring edges of the polygon cross each other (a "bow-tie"). */
export function selfIntersects(poly: Pt[]): boolean {
  const n = poly.length;
  if (n < 4) return false;
  const ccw = (a: Pt, b: Pt, c: Pt) => (c.y - a.y) * (b.x - a.x) - (b.y - a.y) * (c.x - a.x);
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue;
      const c = poly[j];
      const d = poly[(j + 1) % n];
      if (ccw(a, c, d) * ccw(b, c, d) < 0 && ccw(a, b, c) * ccw(a, b, d) < 0) return true;
    }
  }
  return false;
}

/**
 * Corners of a four-sided plot from its four sides and ONE diagonal
 * (the way a survey sketch is usually given).
 *   front   : bottom-left  -> bottom-right
 *   right   : bottom-right -> top-right
 *   rear    : top-right    -> top-left
 *   left    : top-left     -> bottom-left
 *   diagonal: bottom-left  -> top-right
 * Returns the corners in drawing order (top-left, top-right, bottom-right,
 * bottom-left), y downwards, shifted so the bounding box starts at (0, 0);
 * null when the sides cannot form such a plot.
 */
export function quadFromSides(front: number, right: number, rear: number, left: number, diagonal: number): Pt[] | null {
  const [s1, s2, s3, s4, dg] = [front, right, rear, left, diagonal].map((v) => Number(v) || 0);
  if ([s1, s2, s3, s4, dg].some((v) => v <= 0)) return null;
  // triangle BL, BR, TR
  const trx = (s1 * s1 + dg * dg - s2 * s2) / (2 * s1);
  const try2 = dg * dg - trx * trx;
  if (try2 <= 1e-9) return null;
  const tr = { x: trx, y: Math.sqrt(try2) };
  const bl = { x: 0, y: 0 };
  const br = { x: s1, y: 0 };
  // triangle BL, TR, TL  (TL is on the opposite side of the diagonal from BR)
  const a = (s4 * s4 - s3 * s3 + dg * dg) / (2 * dg);
  const h2 = s4 * s4 - a * a;
  if (h2 <= 1e-9) return null;
  const h = Math.sqrt(h2);
  const ux = (tr.x - bl.x) / dg;
  const uy = (tr.y - bl.y) / dg;
  const cand = [
    { x: bl.x + a * ux - h * uy, y: bl.y + a * uy + h * ux },
    { x: bl.x + a * ux + h * uy, y: bl.y + a * uy - h * ux },
  ];
  const side = (p: Pt) => (tr.x - bl.x) * (p.y - bl.y) - (tr.y - bl.y) * (p.x - bl.x);
  const brSide = side(br);
  const tl = cand.find((c) => side(c) * brSide < 0) || cand[0];
  const pts = [tl, tr, br, bl];
  const maxY = Math.max(...pts.map((p) => p.y));
  const flipped = pts.map((p) => ({ x: p.x, y: maxY - p.y })); // y down
  const bb = polygonBBox(flipped);
  return flipped.map((p) => ({ x: r4(p.x - bb.minX), y: r4(p.y - bb.minY) }));
}
