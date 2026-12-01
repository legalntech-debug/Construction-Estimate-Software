/* =========================================================
PLOT CLIP — trims rectangular pieces to the real plot outline
---------------------------------------------------------
Every layout (rows, roads, grid, template, bands ...) is first
built on the plot's bounding rectangle. For an irregular plot
(L-shape, trapezoid, free polygon) the rectangles are then cut
with the outline so each piece follows the real boundary.

Pure functions, no React / DOM — easy to unit test.
========================================================= */

import type { Pt } from "./subdivisionTypes";
import { horizontalCut, polygonArea, polygonBBox, splitPolygonByLine, verticalCut } from "./subdivisionEngine";

export interface RectLike {
  x: number;
  y: number;
  w: number;
  d: number;
}

const TOL = 1e-3;
/** Slivers smaller than this (plot units²) are ignored. */
export const MIN_PIECE_AREA = 0.05;

/** True when the point lies inside the polygon or on its boundary. */
export function pointInOrOnPolygon(p: Pt, poly: Pt[], eps = 1e-6): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    let t = l2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
    t = Math.max(0, Math.min(1, t));
    if (Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)) <= eps) return true;
  }
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Part(s) of the outline that lie inside the rectangle.
 * A concave outline can give more than one part for a single rectangle.
 *
 * The outline is cut by the 4 infinite lines of the rectangle; every resulting
 * cell then lies completely inside or completely outside the rectangle.
 */
export function clipRectToOutline(r: RectLike, outline: Pt[]): Pt[][] {
  const x0 = r.x;
  const x1 = r.x + r.w;
  const y0 = r.y;
  const y1 = r.y + r.d;
  if (r.w <= 0 || r.d <= 0 || outline.length < 3) return [];

  let cells: Pt[][] = [outline];
  const lines = [verticalCut(x0), verticalCut(x1), horizontalCut(y0), horizontalCut(y1)];
  for (const ln of lines) cells = cells.flatMap((c) => splitPolygonByLine(c, ln.a, ln.b));

  return cells.filter((c) => {
    const b = polygonBBox(c);
    const inside = b.minX >= x0 - TOL && b.maxX <= x1 + TOL && b.minY >= y0 - TOL && b.maxY <= y1 + TOL;
    return inside && polygonArea(c) >= MIN_PIECE_AREA;
  });
}

/** Rectangle fully inside the outline (no clipping needed)? */
export function rectInsideOutline(r: RectLike, outline: Pt[]): boolean {
  const corners: Pt[] = [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.d },
    { x: r.x, y: r.y + r.d },
  ];
  if (!corners.every((c) => pointInOrOnPolygon(c, outline))) return false;
  // all four corners inside is not enough for a concave outline: compare areas
  const parts = clipRectToOutline(r, outline);
  const got = parts.reduce((s, p) => s + polygonArea(p), 0);
  return Math.abs(got - r.w * r.d) < 0.02;
}
