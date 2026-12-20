"use client";
// Loads the roads around the property (OpenStreetMap) for the main road search, and keeps the status text of the load.
import { useCallback, useEffect, useRef, useState } from "react";
import { EMPTY_FEATURES, loadAround } from "../../route-map-preview/engine/routeMapGeo";
import type { LatLng, LoadOutcome, MapFeatures } from "../../route-map-preview/engine/routeMapGeo";

// Message after a load finished
const finishMessage = (outcome: LoadOutcome) => {
  if (!outcome.ok) return `MAIN ROAD SEARCH UNAVAILABLE (${outcome.error || "NO RESPONSE"}) - RELOAD, OR DRAW THE ROUTE BY HAND`;
  if (outcome.features.roads.length === 0) return "NO ROAD DATA FOR THE MAIN ROAD SEARCH - DRAW THE ROUTE BY HAND";
  return "";
};

export interface MapStatus {
  busy: boolean;
  message: string;
}

// site: the coordinate entered on the form (null while it is not valid); the roads are loaded around it
export function useMapFeatures(site: LatLng | null) {
  const [features, setFeatures] = useState<MapFeatures>(EMPTY_FEATURES);
  const [status, setStatus] = useState<MapStatus>({ busy: false, message: "" });
  const loadedKeyRef = useRef("");

  const load = useCallback(async (center: LatLng, skipCache: boolean) => {
    setStatus({ busy: true, message: "LOADING ROADS…" });
    const outcome = await loadAround(
      center,
      EMPTY_FEATURES,
      (merged, message) => {
        setFeatures(merged);
        setStatus({ busy: true, message });
      },
      { findMainRoad: true, skipCache }
    );
    setFeatures(outcome.features);
    setStatus({ busy: false, message: finishMessage(outcome) });
  }, []);

  const lat = site?.lat;
  const lng = site?.lng;

  // Roads are loaded once for a coordinate (and again when the coordinate changes)
  useEffect(() => {
    if (lat === undefined || lng === undefined) return;
    const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    if (loadedKeyRef.current === key) return;
    loadedKeyRef.current = key;
    load({ lat, lng }, false);
  }, [lat, lng, load]);

  const reload = useCallback(() => {
    if (lat === undefined || lng === undefined) return;
    load({ lat, lng }, true);
  }, [lat, lng, load]);

  return { features, status, reload };
}
