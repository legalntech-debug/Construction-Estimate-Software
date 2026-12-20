"use client";
// Everything the location plan editor calculates from the form and from the road data:
// property position, plot outline, plot angle, main road, route, landmark outlines. The result is written back into the
// layout, so the final view only has to draw it.
import { useEffect, useMemo, useState } from "react";
import { analyzeMainRoad, pointAlongWays, plotRotationDeg } from "../../route-map-preview/engine/routeMapGeo";
import type { LatLng, MainRoadResult, RoadWay } from "../../route-map-preview/engine/routeMapGeo";
import type { Boundaries, LayoutData, MainRoadLabel, MainRoadSummary } from "../../route-map-preview/engine/types";
import { readableAngle } from "../../route-map-preview/engine/labelLayout";
import { findRoadSide } from "../../route-map-preview/engine/helpers";
import { plotSidesFt, quadRing, rectAround, ringCenter } from "../../route-map-preview/engine/plotShape";
import type { LandmarkShape } from "../../route-map-preview/components/LeafletMap";
import { isValidLatitude, isValidLongitude } from "../formHelpers";
import { useMapFeatures } from "./useMapFeatures";

// The main road name is put this far (metres) along the road from the plot, so it does not sit on the plot texts
const MAIN_ROAD_LABEL_OFFSET_M = 45;

interface LocationPlanInputs {
  latitude: string;
  longitude: string;
  boundaries: Boundaries;
  sideDims: Boundaries;
  plotArea: string;
  layout: LayoutData;
  setLayout: (update: (prev: LayoutData) => LayoutData) => void;
}

export function useLocationPlan({ latitude, longitude, boundaries, sideDims, plotArea, layout, setLayout }: LocationPlanInputs) {
  const lat = parseFloat(latitude);
  const lng = parseFloat(longitude);
  const valid = isValidLatitude(latitude) && isValidLongitude(longitude);
  const enteredSite = useMemo<LatLng | null>(() => (valid ? { lat, lng } : null), [valid, lat, lng]);

  // Roads around the entered coordinate (for the main road search)
  const { features, status, reload } = useMapFeatures(enteredSite);

  // When the OpenStreetMap server cannot be reached, the roads that the topo map has drawn are used instead:
  // the plot still turns parallel to the road and the main road search still works
  const [tileRoads, setTileRoads] = useState<RoadWay[]>([]);
  const roads = features.roads.length > 0 ? features.roads : tileRoads;
  const usingMapRoads = features.roads.length === 0 && tileRoads.length > 0;

  // Plot outline: built from the side lengths and turned to follow the street, unless it was moved, drawn or fitted to a
  // building by hand
  const sides = useMemo(() => plotSidesFt(sideDims, plotArea), [sideDims, plotArea]);
  const manualRing = layout.plot_polygon && layout.plot_polygon.length >= 3 ? layout.plot_polygon : null;

  // Position of the property: the entered coordinate, or the centre of the plot when it was adjusted by hand
  const site = useMemo<LatLng | null>(() => (manualRing ? ringCenter(manualRing) : enteredSite), [manualRing, enteredSite]);

  const roadSide = findRoadSide(boundaries);
  const autoPlotAngle = useMemo(
    () => (site ? plotRotationDeg(site, roads, roadSide) : 0),
    [site, roads, roadSide]
  );
  const plotAngle = layout.plot_angle_override ?? autoPlotAngle;

  const plotRing = useMemo<LatLng[]>(() => manualRing ?? (site ? quadRing(site, sides, plotAngle) : []), [manualRing, site, sides, plotAngle]);

  // Main road search over the loaded roads
  const analysis = useMemo<MainRoadResult | null>(() => {
    if (!site || roads.length === 0) return null;
    return analyzeMainRoad(site, roads, { forceWayId: layout.main_road_override });
  }, [site, roads, layout.main_road_override]);

  // Lines of the main road and its name (kept in the layout so the final view needs no search)
  const mainRoad = useMemo<{ lines: LatLng[][]; label: MainRoadLabel | null } | null>(() => {
    if (!analysis) return null;
    const ids = new Set(analysis.wayIds);
    const lines = roads.filter((r) => ids.has(r.id)).map((r) => r.geometry);
    const along = pointAlongWays(roads, ids, analysis.junction, MAIN_ROAD_LABEL_OFFSET_M);
    const text = (analysis.name ? `${analysis.name} (MAIN ROAD)` : "MAIN ROAD").toUpperCase();
    const label: MainRoadLabel = along
      ? { text, at: along.point, angleDeg: readableAngle(along.bearing - 90) }
      : { text, at: analysis.junction, angleDeg: 0 };
    return { lines, label };
  }, [analysis, roads]);

  // Landmarks as outlines: the real building shape when known, otherwise a box turned like the plot
  const landmarkShapes = useMemo<LandmarkShape[]>(
    () =>
      (layout.landmarks || []).map((lm) => ({
        id: lm.id,
        name: lm.name,
        ring:
          lm.ring && lm.ring.length >= 3
            ? lm.ring
            : rectAround({ lat: lm.lat, lng: lm.lng }, Math.max(lm.width_ft, 1), Math.max(lm.height_ft, 1), plotAngle),
      })),
    [layout.landmarks, plotAngle]
  );

  // Keep the saved summary, main road lines and the automatic route in step with the analysis.
  // A route drawn by hand is never replaced.
  useEffect(() => {
    if (!analysis || !mainRoad) return;
    const summary: MainRoadSummary = {
      name: analysis.name || analysis.ref || "",
      highway: analysis.highway,
      distance_m: Math.round(analysis.distanceM),
      direction: analysis.direction,
      on_main_road: analysis.onMainRoad,
    };
    setLayout((prev) => {
      const manualRoute = prev.route_source === "manual" || (!prev.route_source && (prev.route_points?.length ?? 0) > 0);
      const same =
        JSON.stringify(prev.main_road_summary) === JSON.stringify(summary) &&
        JSON.stringify(prev.main_road_lines) === JSON.stringify(mainRoad.lines) &&
        JSON.stringify(prev.main_road_label) === JSON.stringify(mainRoad.label) &&
        (manualRoute || JSON.stringify(prev.route_points) === JSON.stringify(analysis.path));
      if (same) return prev;
      return {
        ...prev,
        main_road_summary: summary,
        main_road_lines: mainRoad.lines,
        main_road_label: mainRoad.label,
        ...(manualRoute ? {} : { route_points: analysis.path, route_source: "auto" as const }),
      };
    });
  }, [analysis, mainRoad, setLayout]);

  return { valid, enteredSite, site, roads, usingMapRoads, setTileRoads, status, reload, manualRing, plotRing, plotAngle, autoPlotAngle, analysis, mainRoad, landmarkShapes };
}

export type LocationPlan = ReturnType<typeof useLocationPlan>;
