// Adds the satellite picture layers to a Leaflet map: Google (with the user's API key), Esri Clarity or Esri World Imagery, with
// the road and place names. Used by the satellite view and by the satellite picture under the location plan.
import { SATELLITE_PLACE_NAMES_TILES, SATELLITE_ROAD_NAMES_TILES, SATELLITE_TILES, SATELLITE_TILES_CLARITY } from "./constants";
import { GOOGLE_MAPS_KEY, googleSatelliteTiles } from "./googleTiles";
import type { LatLng } from "./routeMapGeo";
import { bestSatelliteZoom } from "./satelliteZoom";
import type { SatelliteSource } from "./types";

interface Options {
  // Pane of the layers (the picture under the plan is in a pane of its own)
  pane?: string;
  maxZoom: number;
  isCancelled: () => boolean;
  // Called with the reason when Google cannot be used and Esri is shown instead
  onFallback?: (reason: string) => void;
}

// Returns the layers that were added, so that the caller can remove them again
export const addSatelliteLayers = async (L: any, map: any, source: SatelliteSource | undefined, site: LatLng, options: Options): Promise<any[]> => {
  const layers: any[] = [];
  const base = options.pane ? { pane: options.pane } : {};

  if (source === "google") {
    try {
      const store = typeof window !== "undefined" ? window.sessionStorage : undefined;
      const { url, attribution } = await googleSatelliteTiles(GOOGLE_MAPS_KEY, undefined, store);
      if (options.isCancelled()) return layers;
      // Google's pictures go down to about zoom 20; closer views enlarge the picture
      layers.push(L.tileLayer(url, { ...base, maxZoom: options.maxZoom, maxNativeZoom: 20, attribution }).addTo(map));
      return layers;
    } catch (e: any) {
      options.onFallback?.(String(e?.message || e));
    }
  }

  // Esri has no pictures at the closest zoom levels in every place; the closest level that has them is used, and closer views
  // enlarge that picture instead of showing grey "Map data not yet available" tiles
  const nativeZoom = await bestSatelliteZoom(site.lat, site.lng);
  if (options.isCancelled()) return layers;
  const common = { ...base, maxZoom: options.maxZoom, maxNativeZoom: nativeZoom };
  layers.push(L.tileLayer(source === "clarity" ? SATELLITE_TILES_CLARITY : SATELLITE_TILES, { ...common, attribution: "Tiles © Esri" }).addTo(map));
  // Road names and place names over the picture
  layers.push(L.tileLayer(SATELLITE_ROAD_NAMES_TILES, { ...common, maxNativeZoom: Math.min(nativeZoom, 18) }).addTo(map));
  layers.push(L.tileLayer(SATELLITE_PLACE_NAMES_TILES, { ...common, maxNativeZoom: Math.min(nativeZoom, 18) }).addTo(map));
  return layers;
};
