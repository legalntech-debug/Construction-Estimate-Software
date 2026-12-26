// Drawing objects of the layout editor (the small CAD toolkit): LINE, POLYLINE, RECTANGLE, CIRCLE, TEXT, with their style
// (colour, line thickness, line type, hatching), and the commands that work on them: OFFSET, TRIM, MOVE, hit testing and
// snapping. Pure TypeScript without DOM access. Distances are in metres; every command works on a flat map around the
// object (accurate for the few hundred metres of a location plan).
import type { LatLng } from "./routeMapGeo";
import { METERS_PER_DEGREE_LAT, toRad } from "./routeMapGeo";
import { rectAround } from "./plotShape";

export type CadKind = "line" | "polyline" | "rect" | "circle" | "text";
export type LineType = "solid" | "dashed" | "dotted" | "center";
// none = empty, diag / diag2 = lines at 45 / 135 degrees, cross = both, solid = filled, water = wavy blue lines (pond, lake)
export type HatchKind = "none" | "diag" | "diag2" | "cross" | "solid" | "water";

export interface CadStyle {
  color: string;
  // Line thickness in millimetres on the printed sheet
  weightMm: number;
  lineType: LineType;
  hatch: HatchKind;
  hatchColor: string;
}

export interface CadObject {
  id: string;
  kind: CadKind;
  // line: 2 points, polyline: any number, rect: its 4 corners, circle: the centre, text: where it is written
  pts: LatLng[];
  // A polyline that is closed (the last point joins the first)
  closed?: boolean;
  radiusM?: number;
  // Text of a text object, or the text written inside a closed shape (rectangle, circle, closed polyline)
  text?: string;
  // Text height in pixels (96 per inch), the width after which a text is wrapped to the next line (0 = no wrapping), and turn in degrees
  textSizePx?: number;
  wrapPx?: number;
  font?: string;
  bold?: boolean;
  angleDeg?: number;
  style: CadStyle;
}

export const DEFAULT_CAD_STYLE: CadStyle = { color: "#000000", weightMm: 0.35, lineType: "solid", hatch: "none", hatchColor: "#000000" };

// Line thicknesses offered to the user (mm), like the line weights of a CAD program
export const LINE_WEIGHTS_MM = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1.0, 1.4];
export const CAD_COLORS = ["#000000", "#e11d1d", "#1d4ed8", "#16a34a", "#f59e0b", "#7c3aed", "#0891b2", "#6b7280"];
export const CAD_FONTS = ["Arial", "Times New Roman", "Courier New", "Verdana"];
export const TEXT_SIZES_PX = [9, 11, 13, 16, 20, 26, 34];

const MM_TO_PX = 96 / 25.4;
export const lineWeightPx = (mm: number) => Math.max(0.6, mm * MM_TO_PX);

// Dash pattern of a line type (SVG dasharray), scaled with the thickness so it stays visible
export const dashArrayFor = (type: LineType, weightPx: number): string | undefined => {
  const u = Math.max(weightPx, 1);
  if (type === "dashed") return `${(u * 6).toFixed(1)} ${(u * 3.5).toFixed(1)}`;
  if (type === "dotted") return `${u.toFixed(1)} ${(u * 2.5).toFixed(1)}`;
  if (type === "center") return `${(u * 9).toFixed(1)} ${(u * 2.5).toFixed(1)} ${(u * 1.5).toFixed(1)} ${(u * 2.5).toFixed(1)}`;
  return undefined;
};

// ---------------------------------------------------------------------------
// Flat map around an origin
// ---------------------------------------------------------------------------

type XY = [number, number];

const frameAt = (origin: LatLng) => {
  const kx = METERS_PER_DEGREE_LAT * Math.cos(toRad(origin.lat));
  return {
    toXY: (p: LatLng): XY => [(p.lng - origin.lng) * kx, (p.lat - origin.lat) * METERS_PER_DEGREE_LAT],
    toLL: ([x, y]: XY): LatLng => ({ lat: origin.lat + y / METERS_PER_DEGREE_LAT, lng: origin.lng + x / kx }),
  };
};

const sub = (a: XY, b: XY): XY => [a[0] - b[0], a[1] - b[1]];
const cross = (a: XY, b: XY) => a[0] * b[1] - a[1] * b[0];
const dot = (a: XY, b: XY) => a[0] * b[0] + a[1] * b[1];
const len = (a: XY) => Math.hypot(a[0], a[1]);
const same = (a: XY, b: XY) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

// Corners of a rectangle drawn from two opposite corners. The rectangle is turned by angleDeg (clockwise), so a
// rectangle can follow the road; 0 gives a rectangle with its sides north-south and east-west.
export const rectCorners = (a: LatLng, b: LatLng, angleDeg = 0): LatLng[] => {
  const f = frameAt(a);
  const d = f.toXY(b);
  const th = toRad(angleDeg);
  // Components of the diagonal along the turned axes (x along "east" turned clockwise by the angle, y along "north")
  const ux: XY = [Math.cos(th), -Math.sin(th)];
  const uy: XY = [Math.sin(th), Math.cos(th)];
  const w = dot(d, ux);
  const h = dot(d, uy);
  const at = (i: number, j: number): XY => [ux[0] * w * i + uy[0] * h * j, ux[1] * w * i + uy[1] * h * j];
  return [at(0, 0), at(1, 0), at(1, 1), at(0, 1)].map((q) => f.toLL(q));
};

export const circlePolygon = (center: LatLng, radiusM: number, steps = 72): LatLng[] => {
  const f = frameAt(center);
  return Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    return f.toLL([Math.cos(a) * radiusM, Math.sin(a) * radiusM]);
  });
};

export const isClosedShape = (o: CadObject) => o.kind === "rect" || o.kind === "circle" || (o.kind === "polyline" && !!o.closed);

// The outline of an object as a polyline (closed shapes return to their first point); text has none
export const objectPolyline = (o: CadObject): LatLng[] => {
  if (o.kind === "text") return [];
  if (o.kind === "circle") {
    const ring = circlePolygon(o.pts[0], o.radiusM ?? 0);
    return [...ring, ring[0]];
  }
  if (o.kind === "rect" || (o.kind === "polyline" && o.closed)) return [...o.pts, o.pts[0]];
  return o.pts;
};

export const translateObject = (o: CadObject, dLat: number, dLng: number): CadObject => ({
  ...o,
  pts: o.pts.map((p) => ({ lat: p.lat + dLat, lng: p.lng + dLng })),
});

// ---------------------------------------------------------------------------
// Picking
// ---------------------------------------------------------------------------

const distanceToPolylineXY = (pts: XY[], q: XY) => {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const ab = sub(b, a);
    const l2 = dot(ab, ab);
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(q, a), ab) / l2));
    best = Math.min(best, len(sub(q, [a[0] + ab[0] * t, a[1] + ab[1] * t])));
  }
  return best;
};

// Size (metres) of a text as it is drawn: about 0.62 of the text height per letter, lines typed or wrapped
const textBoxM = (o: CadObject, metersPerPx: number) => {
  const size = o.textSizePx ?? 13;
  const perLine = (o.text || "").split("\n");
  const widthPx = Math.max(1, ...perLine.map((l) => l.length * size * 0.62));
  const wrapped = o.wrapPx && o.wrapPx > 0 ? perLine.reduce((n, l) => n + Math.max(1, Math.ceil((l.length * size * 0.62) / o.wrapPx!)), 0) : perLine.length;
  const w = (o.wrapPx && o.wrapPx > 0 ? Math.min(widthPx, o.wrapPx) : widthPx) + 8;
  return { w: w * metersPerPx, h: (wrapped * size * 1.25 + 6) * metersPerPx };
};

// Distance (metres) from a point to an object. A text counts as the box that it covers on the map (metersPerPx: size of a pixel).
export const distanceToObject = (o: CadObject, p: LatLng, metersPerPx = 0.3): number => {
  const f = frameAt(o.pts[0]);
  const q = f.toXY(p);
  if (o.kind === "text") {
    const box = textBoxM(o, metersPerPx);
    const th = toRad(o.angleDeg ?? 0);
    // The click in the frame of the text (the text is turned clockwise by its angle)
    const x = q[0] * Math.cos(th) - q[1] * Math.sin(th);
    const y = q[0] * Math.sin(th) + q[1] * Math.cos(th);
    return Math.hypot(Math.max(Math.abs(x) - box.w / 2, 0), Math.max(Math.abs(y) - box.h / 2, 0));
  }
  if (o.kind === "circle") return Math.abs(len(q) - (o.radiusM ?? 0));
  return distanceToPolylineXY(objectPolyline(o).map(f.toXY), q);
};

const insidePolygonXY = (pts: XY[], q: XY) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > q[1] !== yj > q[1] && q[0] < ((xj - xi) * (q[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

// The object nearest to a point, when it is within tolM metres. When no edge is that near, a click inside a filled
// (hatched) shape picks the smallest such shape.
export const hitTest = (objects: CadObject[], p: LatLng, tolM: number, metersPerPx = 0.3): CadObject | null => {
  let best: CadObject | null = null;
  let bestD = tolM;
  objects.forEach((o) => {
    const d = distanceToObject(o, p, metersPerPx);
    if (d <= bestD) {
      bestD = d;
      best = o;
    }
  });
  if (best) return best;
  let inside: CadObject | null = null;
  let smallest = Infinity;
  objects.forEach((o) => {
    if (!isClosedShape(o) || o.style.hatch === "none") return;
    const f = frameAt(o.pts[0]);
    const q = f.toXY(p);
    const ring = (o.kind === "circle" ? circlePolygon(o.pts[0], o.radiusM ?? 0) : o.pts).map(f.toXY);
    if (!insidePolygonXY(ring, q)) return;
    const xs = ring.map((r) => r[0]);
    const ys = ring.map((r) => r[1]);
    const size = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    if (size < smallest) {
      smallest = size;
      inside = o;
    }
  });
  return inside;
};

// The nearest of the given points when it is within tolM metres, otherwise the point itself (object snap)
export const snapPoint = (p: LatLng, candidates: LatLng[], tolM: number): LatLng => {
  const f = frameAt(p);
  let best: LatLng | null = null;
  let bestD = tolM;
  candidates.forEach((c) => {
    const d = len(f.toXY(c));
    if (d <= bestD) {
      bestD = d;
      best = c;
    }
  });
  return best ?? p;
};

// Every point that a new point can snap to: the corners and ends of the objects (and the centre of circles)
export const snapCandidates = (objects: CadObject[]): LatLng[] => objects.filter((o) => o.kind !== "text").flatMap((o) => o.pts);

// ---------------------------------------------------------------------------
// OFFSET
// ---------------------------------------------------------------------------

const lineIntersection = (p: XY, d: XY, q: XY, e: XY): XY | null => {
  const den = cross(d, e);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(sub(q, p), e) / den;
  return [p[0] + d[0] * t, p[1] + d[1] * t];
};

// Parallel copy of a polyline at distance d (metres) on its left side (negative d: right side), corners joined sharply
const offsetPolylineXY = (pts: XY[], d: number, closed: boolean): XY[] => {
  const n = pts.length;
  const segs = closed ? n : n - 1;
  const dirs: XY[] = [];
  const norms: XY[] = [];
  for (let i = 0; i < segs; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const l = len(sub(b, a)) || 1;
    const dir: XY = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    dirs.push(dir);
    norms.push([-dir[1], dir[0]]);
  }
  const shifted = (i: number, k: number): XY => [pts[k][0] + norms[i][0] * d, pts[k][1] + norms[i][1] * d];
  const out: XY[] = [];
  for (let k = 0; k < n; k++) {
    const prev = closed ? (k - 1 + segs) % segs : k - 1;
    const next = closed ? k % segs : k;
    if (!closed && k === 0) out.push(shifted(0, 0));
    else if (!closed && k === n - 1) out.push(shifted(segs - 1, k));
    else {
      const join = lineIntersection(shifted(prev, k), dirs[prev], shifted(next, k), dirs[next]);
      // A very sharp corner would shoot far away: the corner is then simply moved sideways
      out.push(join && len(sub(join, pts[k])) <= Math.abs(d) * 6 + 1e-6 ? join : shifted(next, k));
    }
  }
  return out;
};

// On which side of the polyline a point lies: +1 left, -1 right (measured against the nearest segment)
const sideOf = (pts: XY[], q: XY): number => {
  let best = Infinity;
  let side = 1;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const ab = sub(b, a);
    const l2 = dot(ab, ab);
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(q, a), ab) / l2));
    const d = len(sub(q, [a[0] + ab[0] * t, a[1] + ab[1] * t]));
    if (d < best) {
      best = d;
      side = cross(ab, sub(q, a)) >= 0 ? 1 : -1;
    }
  }
  return side;
};

// Copy of an object at distance distM, on the side of the point `towards` (like OFFSET of a CAD program).
// Lines, polylines, rectangles and circles can be offset; null for anything else.
export const offsetObject = (o: CadObject, distM: number, towards: LatLng, newId: string): CadObject | null => {
  if (distM <= 0 || o.kind === "text") return null;
  const f = frameAt(o.pts[0]);
  const q = f.toXY(towards);
  if (o.kind === "circle") {
    const inside = len(sub(q, f.toXY(o.pts[0]))) < (o.radiusM ?? 0);
    const r = (o.radiusM ?? 0) + (inside ? -distM : distM);
    return r > 0.01 ? { ...o, id: newId, radiusM: r } : null;
  }
  const closed = isClosedShape(o);
  const xy = o.pts.map(f.toXY);
  const side = sideOf(closed ? [...xy, xy[0]] : xy, q);
  const moved = offsetPolylineXY(xy, side * distM, closed).map(f.toLL);
  return { ...o, id: newId, pts: moved };
};

// ---------------------------------------------------------------------------
// TRIM
// ---------------------------------------------------------------------------

const segmentIntersection = (a: XY, b: XY, c: XY, d: XY): { t: number; point: XY } | null => {
  const r = sub(b, a);
  const s = sub(d, c);
  const den = cross(r, s);
  if (Math.abs(den) < 1e-12) return null;
  const t = cross(sub(c, a), s) / den;
  const u = cross(sub(c, a), r) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return { t: Math.max(0, Math.min(1, t)), point: [a[0] + r[0] * t, a[1] + r[1] * t] };
};

const dedupe = (pts: XY[]): XY[] => pts.filter((p, i) => i === 0 || !same(p, pts[i - 1]));

// Cuts away the part of a line, polyline or rectangle that lies under the click, between the two nearest places where
// other lines cross it (like TRIM of a CAD program). Returns the pieces that remain (they are separate polylines), an
// empty list when nothing remains, or null when no other line crosses it.
export const trimObject = (o: CadObject, click: LatLng, cutters: LatLng[][], newId: () => string): CadObject[] | null => {
  if (o.kind === "text" || o.kind === "circle") return null;
  const f = frameAt(o.pts[0]);
  const pts = objectPolyline(o).map(f.toXY);
  const cut = cutters.map((c) => c.map(f.toXY));

  const hits: { param: number; point: XY }[] = [];
  for (let i = 1; i < pts.length; i++) {
    cut.forEach((line) => {
      for (let j = 1; j < line.length; j++) {
        const hit = segmentIntersection(pts[i - 1], pts[i], line[j - 1], line[j]);
        if (hit) hits.push({ param: i - 1 + hit.t, point: hit.point });
      }
    });
  }
  if (hits.length === 0) return null;
  hits.sort((a, b) => a.param - b.param);

  // Where along the polyline the click is
  const q = f.toXY(click);
  let clickParam = 0;
  let bestD = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const ab = sub(pts[i], pts[i - 1]);
    const l2 = dot(ab, ab);
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(q, pts[i - 1]), ab) / l2));
    const d = len(sub(q, [pts[i - 1][0] + ab[0] * t, pts[i - 1][1] + ab[1] * t]));
    if (d < bestD) {
      bestD = d;
      clickParam = i - 1 + t;
    }
  }

  const before = [...hits].reverse().find((h) => h.param < clickParam - 1e-9);
  const after = hits.find((h) => h.param > clickParam + 1e-9);

  const pieces: XY[][] = [];
  if (before) pieces.push(dedupe([...pts.slice(0, Math.floor(before.param) + 1), before.point]));
  if (after) pieces.push(dedupe([after.point, ...pts.slice(Math.floor(after.param) + 1)]));

  return pieces
    .filter((p) => p.length >= 2)
    .map((p) => ({ ...o, id: newId(), kind: "polyline" as const, closed: false, pts: p.map(f.toLL), style: { ...o.style, hatch: "none" as const } }));
};

// Lines of records made before the CAD tools existed, as polylines with the default style
export const linesToCadObjects = (lines: LatLng[][]): CadObject[] =>
  lines.filter((l) => l.length >= 2).map((pts, i) => ({ id: `line-${i}`, kind: "polyline" as const, pts, style: { ...DEFAULT_CAD_STYLE, weightMm: 0.5 } }));

// ---------------------------------------------------------------------------
// Handles (grips) to adjust an object with the mouse or a finger
// ---------------------------------------------------------------------------

// vertex = a corner or end (drag to reshape), mid = middle of a side (drag to add a corner), move = moves the whole object,
// radius = size of a circle. apply() gives the object as it looks when the handle is dragged to p.
export interface Grip {
  kind: "vertex" | "mid" | "move" | "radius" | "rotate";
  pos: LatLng;
  apply: (p: LatLng) => CadObject;
}

const meanPoint = (pts: LatLng[]): LatLng => ({
  lat: pts.reduce((sum, p) => sum + p.lat, 0) / pts.length,
  lng: pts.reduce((sum, p) => sum + p.lng, 0) / pts.length,
});

// Turn (degrees, clockwise) of a rectangle made by rectCorners, from its first side
export const rectAngleDeg = (pts: LatLng[]): number => {
  const f = frameAt(pts[0]);
  const d = f.toXY(pts[1]);
  return (Math.atan2(-d[1], d[0]) * 180) / Math.PI;
};

// Turns an object clockwise by deg degrees around its centre (a circle stays as it is; a text turns itself)
export const rotateObject = (o: CadObject, deg: number): CadObject => {
  if (o.kind === "circle") return o;
  if (o.kind === "text") return { ...o, angleDeg: (((o.angleDeg ?? 0) + deg + 180) % 360 + 360) % 360 - 180 };
  const centre = meanPoint(o.pts);
  const f = frameAt(centre);
  const th = toRad(deg);
  const cos = Math.cos(th);
  const sin = Math.sin(th);
  // Clockwise on the map: east -> south, so x' = x cos + y sin, y' = -x sin + y cos
  return { ...o, pts: o.pts.map((p) => { const [x, y] = f.toXY(p); return f.toLL([x * cos + y * sin, -x * sin + y * cos]); }) };
};

// Compass bearing (degrees clockwise from north) of a point as seen from another point
const bearingBetween = (from: LatLng, to: LatLng) => {
  const [x, y] = frameAt(from).toXY(to);
  return (Math.atan2(x, y) * 180) / Math.PI;
};

// metersPerPx: size of one screen pixel, to keep the turn handle a fixed distance (in pixels) outside the object
export const gripsOf = (o: CadObject, metersPerPx = 0.3): Grip[] => {
  const centre = o.kind === "circle" || o.kind === "text" ? o.pts[0] : meanPoint(o.pts);
  const move: Grip = {
    kind: "move",
    pos: centre,
    apply: (p) => translateObject(o, p.lat - centre.lat, p.lng - centre.lng),
  };
  // The turn handle sits above the object; dragging it around the centre turns the object (a text turns itself)
  const f0 = frameAt(centre);
  const reach = o.kind === "circle" ? (o.radiusM ?? 0) : Math.max(0, ...o.pts.map((p) => len(f0.toXY(p))));
  const rotate: Grip = {
    kind: "rotate",
    pos: f0.toLL([0, reach + 24 * metersPerPx]),
    apply: (p) => rotateObject(o, bearingBetween(centre, p)),
  };
  if (o.kind === "text") return [move, rotate];

  if (o.kind === "circle") {
    const f = frameAt(o.pts[0]);
    return [
      { kind: "radius", pos: f.toLL([o.radiusM ?? 0, 0]), apply: (p) => ({ ...o, radiusM: Math.max(0.05, len(f.toXY(p))) }) },
      move,
    ];
  }

  if (o.kind === "rect") {
    const angle = rectAngleDeg(o.pts);
    // A corner is dragged against the opposite corner; the rectangle keeps its turn
    const corners: Grip[] = o.pts.map((pos, i) => ({
      kind: "vertex" as const,
      pos,
      apply: (p: LatLng) => ({ ...o, pts: rectCorners(o.pts[(i + 2) % 4], p, angle) }),
    }));
    return [...corners, move, rotate];
  }

  const closed = isClosedShape(o);
  const vertices: Grip[] = o.pts.map((pos, i) => ({
    kind: "vertex" as const,
    pos,
    apply: (p: LatLng) => ({ ...o, pts: o.pts.map((q, k) => (k === i ? p : q)) }),
  }));
  // A new corner is added by dragging the middle of a side (not on a plain line, which has one side only)
  const mids: Grip[] =
    o.pts.length > 2 || closed
      ? o.pts.flatMap((a, i) => {
          if (!closed && i === o.pts.length - 1) return [];
          const b = o.pts[(i + 1) % o.pts.length];
          return [
            {
              kind: "mid" as const,
              pos: { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 },
              apply: (p: LatLng) => ({ ...o, pts: [...o.pts.slice(0, i + 1), p, ...o.pts.slice(i + 1)] }),
            },
          ];
        })
      : [];
  return [...vertices, ...mids, move, rotate];
};

// Two texts joined into one: the second text goes under the first one (like MERGE of a CAD program)
export const mergeTexts = (first: CadObject, second: CadObject): CadObject => ({ ...first, text: [first.text, second.text].filter(Boolean).join("\n") });

// Landmarks and names written by hand in older records become drawn objects (a hatched box with its name, a text), so that
// they can be adjusted like everything else
export const legacyToCadObjects = (
  landmarks: { id: string; name: string; lat: number; lng: number; width_ft: number; height_ft: number; ring?: LatLng[] }[],
  texts: { id: string; text: string; at: LatLng }[],
  plotAngle: number
): CadObject[] => [
  ...landmarks.map(
    (lm): CadObject => ({
      id: `landmark-${lm.id}`,
      kind: lm.ring && lm.ring.length >= 3 ? "polyline" : "rect",
      closed: !!(lm.ring && lm.ring.length >= 3),
      pts: lm.ring && lm.ring.length >= 3 ? lm.ring : rectAround({ lat: lm.lat, lng: lm.lng }, Math.max(lm.width_ft, 1), Math.max(lm.height_ft, 1), plotAngle),
      text: lm.name,
      textSizePx: 11,
      font: "Arial",
      bold: true,
      style: { ...DEFAULT_CAD_STYLE, weightMm: 0.25, hatch: "diag", hatchColor: "#16a34a" },
    })
  ),
  ...texts.map((t): CadObject => ({ id: `text-${t.id}`, kind: "text", pts: [t.at], text: t.text, textSizePx: 13, font: "Arial", bold: true, angleDeg: 0, style: DEFAULT_CAD_STYLE })),
];

// The object as it would be made if the next click came at `cursor`: it follows the cursor while the user draws (rubber
// band). `points` are the points that were already clicked. Null when there is nothing to show yet.
export const previewObject = (
  kind: "line" | "polyline" | "rect" | "circle",
  points: LatLng[],
  cursor: LatLng,
  style: CadStyle,
  rectAngle = 0
): CadObject | null => {
  if (points.length === 0) return null;
  const id = "preview";
  if (kind === "line") return { id, kind: "line", pts: [points[0], cursor], style };
  if (kind === "polyline") return { id, kind: "polyline", pts: [...points, cursor], style };
  if (kind === "rect") return { id, kind: "rect", pts: rectCorners(points[0], cursor, rectAngle), style };
  const radiusM = len(frameAt(points[0]).toXY(cursor));
  return radiusM > 0.01 ? { id, kind: "circle", pts: [points[0]], radiusM, style } : null;
};
