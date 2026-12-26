// Finds the closest zoom level at which the satellite pictures (Esri World Imagery) exist for a place.
//
// Esri does not answer "no picture" with an error: where a zoom level has no pictures it returns a grey tile that says
// "Map data not yet available". The service can tell beforehand which tiles exist (its tilemap resource), so the highest
// level that has a picture is used as the native zoom; closer views then enlarge that picture instead of showing grey tiles.
import { SATELLITE_TILEMAP_URL } from "./constants";

// Zoom levels that are tried, closest first
const CANDIDATE_ZOOMS = [19, 18, 17];
// Used when the service cannot be asked: a level that has pictures nearly everywhere
const SAFE_ZOOM = 17;
const REQUEST_TIMEOUT_MS = 4000;

const tileXY = (lat: number, lng: number, zoom: number) => {
  const n = 2 ** zoom;
  const latRad = (lat * Math.PI) / 180;
  return {
    x: Math.floor(((lng + 180) / 360) * n),
    y: Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n),
  };
};

const cache = new Map<string, number>();

type Fetcher = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json: () => Promise<any> }>;

// Whether a picture exists for the tile that holds the place: true / false, or null when the service gave no clear answer
const tileExists = async (lat: number, lng: number, zoom: number, fetcher: Fetcher): Promise<boolean | null> => {
  const { x, y } = tileXY(lat, lng, zoom);
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
  try {
    const res = await fetcher(`${SATELLITE_TILEMAP_URL}/${zoom}/${y}/${x}/1/1?f=json`, controller ? { signal: controller.signal } : undefined);
    if (!res.ok) return null;
    const body = await res.json();
    const first = Array.isArray(body?.data) ? body.data[0] : undefined;
    if (first === undefined) return null;
    return first === 1 || first === true;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
};

// Highest zoom level (19, 18 or 17) that has satellite pictures for the place
export const bestSatelliteZoom = async (lat: number, lng: number, fetcher: Fetcher = fetch as unknown as Fetcher): Promise<number> => {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const known = cache.get(key);
  if (known !== undefined) return known;

  let result = SAFE_ZOOM;
  for (const zoom of CANDIDATE_ZOOMS) {
    const exists = await tileExists(lat, lng, zoom, fetcher);
    if (exists === true) {
      result = zoom;
      break;
    }
    // No clear answer: the safe level is used instead of guessing
    if (exists === null) break;
  }
  cache.set(key, result);
  return result;
};
