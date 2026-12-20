// Roads taken from what the topo map has drawn (vector tiles), as a second source of roads.
//
// The OpenStreetMap server (Overpass) is sometimes not reachable. The topo map itself still loads, so the roads that it
// drew can be read back and used for the same jobs: the angle of the plot (parallel to the road) and the main road search.
// Pure TypeScript without DOM access.
import type { LatLng, RoadWay } from "./routeMapGeo";
import { METERS_PER_DEGREE_LAT, toRad } from "./routeMapGeo";

// A feature as MapLibre returns it from queryRenderedFeatures (GeoJSON geometry in longitude / latitude)
export interface RenderedFeature {
  geometry: { type: string; coordinates: any };
  properties?: Record<string, any> | null;
}

// A road name is taken from a label line that runs within this distance (metres) of the road
const NAME_MATCH_M = 14;

// Road class of the vector tiles -> highway value that the main road search understands
const CLASS_TO_HIGHWAY: Record<string, string> = {
  motorway: "motorway",
  trunk: "trunk",
  primary: "primary",
  secondary: "secondary",
  tertiary: "tertiary",
  minor: "residential",
  service: "service",
  track: "track",
  path: "path",
};

const featureLines = (f: RenderedFeature): number[][][] => {
  const g = f.geometry;
  if (g.type === "LineString") return [g.coordinates];
  if (g.type === "MultiLineString") return g.coordinates;
  return [];
};

const nameOf = (f: RenderedFeature): string | undefined => {
  const p = f.properties || {};
  return p["name:en"] || p["name_en"] || p["name:latin"] || p["name"] || undefined;
};

// Distance (metres) from a point to a line, on a small flat map around the point
const distanceToLine = (p: LatLng, line: number[][]): number => {
  const kx = METERS_PER_DEGREE_LAT * Math.cos(toRad(p.lat));
  const toXY = ([lng, lat]: number[]) => [(lng - p.lng) * kx, (lat - p.lat) * METERS_PER_DEGREE_LAT];
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = toXY(line[i - 1]);
    const [bx, by] = toXY(line[i]);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (-ax * dx - ay * dy) / len2));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
};

// Converts the road lines and the road name lines drawn by the map into roads. The same road is returned by several
// map tiles, so identical lines are kept once. Ids are negative, so they never clash with OpenStreetMap way ids.
export const roadsFromFeatures = (roadFeatures: RenderedFeature[], nameFeatures: RenderedFeature[]): RoadWay[] => {
  const names: { name: string; line: number[][] }[] = [];
  nameFeatures.forEach((f) => {
    const name = nameOf(f);
    if (name) featureLines(f).forEach((line) => names.push({ name, line }));
  });

  const seen = new Set<string>();
  const roads: RoadWay[] = [];
  roadFeatures.forEach((f) => {
    const highway = CLASS_TO_HIGHWAY[String(f.properties?.class)];
    if (!highway) return;
    featureLines(f).forEach((line) => {
      if (line.length < 2) return;
      const key = line.map(([x, y]) => `${x.toFixed(6)},${y.toFixed(6)}`).join(";");
      if (seen.has(key)) return;
      seen.add(key);

      // Name: the nearest label line, when it runs along this road
      const mid = line[Math.floor(line.length / 2)];
      const midPoint: LatLng = { lat: mid[1], lng: mid[0] };
      let name: string | undefined;
      let bestDist = NAME_MATCH_M;
      names.forEach((n) => {
        const d = distanceToLine(midPoint, n.line);
        if (d <= bestDist) {
          bestDist = d;
          name = n.name;
        }
      });

      roads.push({ id: -(roads.length + 1), geometry: line.map(([lng, lat]) => ({ lat, lng })), highway, name });
    });
  });
  return roads;
};
