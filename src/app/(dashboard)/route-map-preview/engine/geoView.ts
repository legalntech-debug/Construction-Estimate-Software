// Map view calculations (Web Mercator): the view that shows a set of points, used to frame the location plan
// automatically so that the site, the route and the main road are all on the sheet.
import type { LatLng } from "./routeMapGeo";
import type { MapViewState } from "./types";

const TILE = 256;

const worldX = (lng: number) => (lng + 180) / 360;
const worldY = (lat: number) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};
const lngOf = (x: number) => x * 360 - 180;
const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

interface FitOptions {
  // Space kept free around the points (pixels)
  padding?: number;
  minZoom?: number;
  maxZoom?: number;
}

// The view (centre and zoom level in quarter steps) in which all points fit into a box of the given size in pixels
export const fitView = (points: LatLng[], box: { w: number; h: number }, options: FitOptions = {}): MapViewState => {
  const { padding = 40, minZoom = 15, maxZoom = 19 } = options;
  const xs = points.map((p) => worldX(p.lng));
  const ys = points.map((p) => worldY(p.lat));
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  // World size in pixels at zoom z is TILE * 2^z, so the zoom that just fits a span is log2(pixels / (TILE * span))
  const fitX = spanX > 0 ? Math.log2(Math.max(box.w - 2 * padding, 10) / (TILE * spanX)) : Infinity;
  const fitY = spanY > 0 ? Math.log2(Math.max(box.h - 2 * padding, 10) / (TILE * spanY)) : Infinity;
  // The zoom is smooth (quarter steps), so the view fits closely
  const zoom = Math.max(minZoom, Math.min(maxZoom, Math.floor(Math.min(fitX, fitY) * 4) / 4));
  return { lat: latOf((minY + maxY) / 2), lng: lngOf((minX + maxX) / 2), zoom };
};
