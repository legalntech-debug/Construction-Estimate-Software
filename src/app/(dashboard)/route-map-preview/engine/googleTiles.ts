// Google satellite pictures through the official Google Maps Platform "Map Tiles API" (2D tiles).
//
// Google's pictures may only be used through its own services: this module asks Google for a session with the API key of
// the user's own Google Cloud project and gives the address of the tiles of that session. Nothing is used without a key.
// Setup: enable "Map Tiles API" in the Google Cloud project, create an API key (restrict it to this site), and put it in
// .env.local as NEXT_PUBLIC_GOOGLE_MAPS_API_KEY. Google bills and limits the use, and its terms apply to what is printed.
import type { SatelliteSource } from "./types";

// Written exactly like this so that Next.js can put the value of the variable into the browser code at build time
export const GOOGLE_MAPS_KEY: string = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";

const API = "https://tile.googleapis.com/v1";
const STORAGE_PREFIX = "routeMapGoogleSession:";
// A saved session is used again while it is valid for at least this long (seconds)
const MIN_REMAINING_S = 3600;

type Fetcher = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

interface StoredSession {
  session: string;
  expiry: number;
}

const inflight = new Map<string, Promise<StoredSession>>();

const requestSession = async (key: string, fetcher: Fetcher): Promise<StoredSession> => {
  // The satellite picture with the road and place names on it (like the hybrid view of Google Maps)
  const res = await fetcher(`${API}/createSession?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mapType: "satellite", language: "en-US", region: "IN", layerTypes: ["layerRoadmap"] }),
  });
  if (!res.ok) throw new Error(`GOOGLE ANSWERED ${res.status}`);
  const body = await res.json();
  if (!body?.session) throw new Error("GOOGLE GAVE NO SESSION");
  return { session: String(body.session), expiry: Number(body.expiry) || Math.floor(Date.now() / 1000) + 6 * 3600 };
};

// Address of the Google satellite tiles (with {z} {x} {y} for the map) and the text that must be shown with them
export const googleSatelliteTiles = async (
  key: string = GOOGLE_MAPS_KEY,
  fetcher: Fetcher = fetch as unknown as Fetcher,
  storage?: { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void }
): Promise<{ url: string; attribution: string }> => {
  if (!key) throw new Error("NO GOOGLE API KEY");
  const now = Math.floor(Date.now() / 1000);

  let stored: StoredSession | null = null;
  try {
    const raw = storage?.getItem(STORAGE_PREFIX + key);
    if (raw) stored = JSON.parse(raw);
  } catch {
    stored = null;
  }
  if (!stored || stored.expiry - now < MIN_REMAINING_S) {
    let pending = inflight.get(key);
    if (!pending) {
      pending = requestSession(key, fetcher);
      inflight.set(key, pending);
    }
    try {
      stored = await pending;
    } finally {
      inflight.delete(key);
    }
    try {
      storage?.setItem(STORAGE_PREFIX + key, JSON.stringify(stored));
    } catch {
      // The session is just not kept
    }
  }
  return { url: `${API}/2dtiles/{z}/{x}/{y}?session=${stored.session}&key=${encodeURIComponent(key)}`, attribution: "Map data © Google" };
};

export const isGoogleSource = (source?: SatelliteSource) => source === "google";
