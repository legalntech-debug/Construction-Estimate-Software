// Screen space layout of map labels: a name that fits inside a polygon, and boundary texts placed outside the edges of
// the plot without overlapping each other. Works on pixel coordinates (x to the right, y downwards); no DOM access.

export interface PxPoint {
  x: number;
  y: number;
}

// Centre and size of a label box in pixels
export interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const rectsOverlap = (a: LabelRect, b: LabelRect, margin = 1) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 + margin && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + margin;

export const pxCentroid = (ring: PxPoint[]): PxPoint => {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const cross = p.x * q.y - q.x * p.y;
    a += cross;
    cx += (p.x + q.x) * cross;
    cy += (p.y + q.y) * cross;
  }
  if (Math.abs(a) < 1e-9) return { x: ring.reduce((s, p) => s + p.x, 0) / ring.length, y: ring.reduce((s, p) => s + p.y, 0) / ring.length };
  return { x: cx / (3 * a), y: cy / (3 * a) };
};

export interface FittedLabel {
  // Centre of the text and its turn in degrees (clockwise, screen space)
  x: number;
  y: number;
  angleDeg: number;
  fontPx: number;
}

// Turns an angle into the range (-90, 90] so text never runs upside down
export const readableAngle = (deg: number) => {
  let r = ((deg % 180) + 180) % 180;
  if (r > 90) r -= 180;
  return r;
};

// Largest font (up to maxFont) at which a text of the given width (pixels at a font size of 1 px) fits inside the ring.
// The text runs along the longest edge. Returns null when even minFont does not fit (the label is hidden then).
export const fitLabelInRing = (
  ring: PxPoint[],
  textWidthPerPx: number,
  options: { maxFont: number; minFont: number; fill?: number; lines?: number }
): FittedLabel | null => {
  if (ring.length < 3) return null;
  const fill = options.fill ?? 0.9;

  // Direction of the longest edge
  let bestLen = 0;
  let angle = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len > bestLen) {
      bestLen = len;
      angle = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
    }
  }
  const textAngle = readableAngle(angle);
  const rad = (textAngle * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);

  // Extent of the ring along and across the text direction
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  ring.forEach((p) => {
    const u = p.x * ux + p.y * uy;
    const v = -p.x * uy + p.y * ux;
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  });
  const extentU = maxU - minU;
  const extentV = maxV - minV;

  // A text of several lines is taller: its height is shared by the lines
  const lines = options.lines ?? 1;
  const fontPx = Math.min(options.maxFont, (extentU * fill) / textWidthPerPx, extentV * (lines === 1 ? 0.7 : 0.8 / lines));
  if (fontPx < options.minFont) return null;
  const c = pxCentroid(ring);
  return { x: c.x, y: c.y, angleDeg: textAngle, fontPx };
};

export interface PlotEdge {
  mid: PxPoint;
  // Unit normal pointing out of the polygon
  normal: PxPoint;
  length: number;
  // Direction of the edge on screen in degrees (clockwise), in the readable range so text along it never runs upside down
  angleDeg: number;
}

// The edge of the ring that faces a compass direction (dir = unit vector on screen: north (0,-1), east (1,0) ...)
export const edgeFacing = (ring: PxPoint[], dir: PxPoint): PlotEdge | null => {
  if (ring.length < 3) return null;
  const c = pxCentroid(ring);
  let best: PlotEdge | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) continue;
    const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    let normal = { x: dy / length, y: -dx / length };
    // Make the normal point away from the centre of the ring
    if (normal.x * (mid.x - c.x) + normal.y * (mid.y - c.y) < 0) normal = { x: -normal.x, y: -normal.y };
    // Facing the direction matters most; among equal candidates the longer edge wins
    const score = normal.x * dir.x + normal.y * dir.y + length * 1e-4;
    if (score > bestScore) {
      bestScore = score;
      best = { mid, normal, length, angleDeg: readableAngle((Math.atan2(dy, dx) * 180) / Math.PI) };
    }
  }
  return best;
};

export interface BoundaryLabelRequest {
  key: string;
  edge: PlotEdge;
  // Size of the text block (width along the edge, height across it)
  w: number;
  h: number;
}

export interface PlacedLabel {
  // Centre of the text block, its turn (parallel to the plot edge) and the size of the unturned block
  x: number;
  y: number;
  angleDeg: number;
  textW: number;
  textH: number;
  // Box around the turned block (used for the overlap test)
  box: LabelRect;
}

// Box around a w x h block turned by angleDeg
export const turnedBox = (x: number, y: number, w: number, h: number, angleDeg: number): LabelRect => {
  const a = (angleDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  return { x, y, w: w * c + h * s, h: w * s + h * c };
};

// Puts every text outside its edge, parallel to it, and pushes it outwards until it touches no obstacle and no earlier
// text. Returns the text centres in the same coordinates as the edges.
// Places the four boundary texts, one for each edge of the plot, in a fixed order: right beside the middle of its edge
// (parallel to the edge); when that place is taken by another text or crossed by a line (road, route, drawn line), the text
// slides along the edge and then moves further out, the same way every time. The edge is joined to a text that had to move.
export const placeBoundaryLabels = (
  requests: BoundaryLabelRequest[],
  obstacles: LabelRect[],
  gap = 2,
  step = 3,
  maxSteps = 80,
  blocked?: (box: LabelRect) => boolean
): Record<string, PlacedLabel> => {
  const placed: LabelRect[] = [...obstacles];
  const result: Record<string, PlacedLabel> = {};
  requests.forEach(({ key, edge, w, h }) => {
    const rad = (edge.angleDeg * Math.PI) / 180;
    const along = { x: Math.cos(rad), y: Math.sin(rad) };
    const slide = Math.max(8, w * 0.35);
    // Slides along the edge: none, then right / left in growing steps
    const slides = [0, 1, -1, 2, -2, 3, -3];
    const at = (dist: number, shift: number) => {
      const x = edge.mid.x + edge.normal.x * dist + along.x * shift * slide;
      const y = edge.mid.y + edge.normal.y * dist + along.y * shift * slide;
      return { x, y, box: turnedBox(x, y, w, h, edge.angleDeg) };
    };

    let chosen: { x: number; y: number; box: LabelRect } | null = null;
    // First choice: touching no text and no line
    for (let i = 0; i < maxSteps && !chosen; i++) {
      const dist = gap + h / 2 + i * step;
      for (const shift of slides) {
        const c = at(dist, shift);
        if (!placed.some((p) => rectsOverlap(c.box, p)) && !(blocked && blocked(c.box))) {
          chosen = c;
          break;
        }
      }
    }
    // Otherwise the nearest place that touches no other text
    for (let i = 0; i < maxSteps && !chosen; i++) {
      const c = at(gap + h / 2 + i * step, 0);
      if (!placed.some((p) => rectsOverlap(c.box, p))) chosen = c;
    }
    const final = chosen ?? at(gap + h / 2, 0);
    placed.push(final.box);
    result[key] = { x: final.x, y: final.y, angleDeg: edge.angleDeg, textW: w, textH: h, box: final.box };
  });
  return result;
};

// Whether a box touches any of the already placed boxes
export const touchesAny = (box: LabelRect, placed: LabelRect[], margin = 1) => placed.some((p) => rectsOverlap(box, p, margin));

// Whether a line (with half of its thickness) touches a box: used to keep texts off roads, routes and drawn lines
export const lineTouchesBox = (line: { x: number; y: number }[], half: number, box: LabelRect): boolean => {
  const minX = box.x - box.w / 2 - half;
  const maxX = box.x + box.w / 2 + half;
  const minY = box.y - box.h / 2 - half;
  const maxY = box.y + box.h / 2 + half;
  for (let i = 1; i < line.length; i++) {
    // Liang-Barsky: does the segment cross the enlarged box?
    let t0 = 0;
    let t1 = 1;
    const dx = line[i].x - line[i - 1].x;
    const dy = line[i].y - line[i - 1].y;
    const p = [-dx, dx, -dy, dy];
    const q = [line[i - 1].x - minX, maxX - line[i - 1].x, line[i - 1].y - minY, maxY - line[i - 1].y];
    let crosses = true;
    for (let k = 0; k < 4; k++) {
      if (p[k] === 0) {
        if (q[k] < 0) crosses = false;
      } else {
        const r = q[k] / p[k];
        if (p[k] < 0) t0 = Math.max(t0, r);
        else t1 = Math.min(t1, r);
      }
    }
    if (crosses && t0 <= t1) return true;
  }
  return false;
};

// Whether a box lies completely inside the visible area
export const insideArea = (box: LabelRect, area: LabelRect) =>
  Math.abs(box.x - area.x) + box.w / 2 <= area.w / 2 && Math.abs(box.y - area.y) + box.h / 2 <= area.h / 2;

// First candidate that touches nothing that is already placed and lies inside the visible area; null when every
// candidate is taken (the label is then left out instead of covering something)
export const firstFreeCandidate = <T extends { box: LabelRect }>(
  candidates: T[],
  placed: LabelRect[],
  area: LabelRect,
  blocked?: (box: LabelRect) => boolean
): T | null => candidates.find((c) => insideArea(c.box, area) && !touchesAny(c.box, placed) && !(blocked && blocked(c.box))) ?? null;

// A w x h label beside a box (above first, then below, right, left); when all four sides are taken the label is pushed
// further out, so a name that must be shown always finds a place
export const placeAround = (
  target: LabelRect,
  w: number,
  h: number,
  placed: LabelRect[],
  gap = 3,
  step = 10,
  maxSteps = 12,
  blocked?: (box: LabelRect) => boolean
): LabelRect => {
  const sides = [
    (d: number): LabelRect => ({ x: target.x, y: target.y - target.h / 2 - h / 2 - gap - d, w, h }),
    (d: number): LabelRect => ({ x: target.x, y: target.y + target.h / 2 + h / 2 + gap + d, w, h }),
    (d: number): LabelRect => ({ x: target.x + target.w / 2 + w / 2 + gap + d, y: target.y, w, h }),
    (d: number): LabelRect => ({ x: target.x - target.w / 2 - w / 2 - gap - d, y: target.y, w, h }),
  ];
  for (let i = 0; i <= maxSteps; i++) {
    for (const side of sides) {
      const box = side(i * step);
      if (!touchesAny(box, placed) && !(blocked && blocked(box))) return box;
    }
  }
  // Every place near the box touches a line: the first place that touches no other text is taken
  for (let i = 0; i <= maxSteps; i++) {
    for (const side of sides) {
      const box = side(i * step);
      if (!touchesAny(box, placed)) return box;
    }
  }
  return sides[0](maxSteps * step);
};

// A text split in two lines of about the same length (at a space); null when it has no space
export const splitInTwoLines = (text: string): [string, string] | null => {
  const words = text.trim().split(/\s+/);
  if (words.length < 2) return null;
  let best: [string, string] | null = null;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ");
    const b = words.slice(i).join(" ");
    const diff = Math.abs(a.length - b.length);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = [a, b];
    }
  }
  return best;
};
