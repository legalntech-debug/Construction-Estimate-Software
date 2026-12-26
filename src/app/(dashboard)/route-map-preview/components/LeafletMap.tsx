"use client";
// Leaflet map used twice: the satellite view and the location plan (topography drawing).
//
// Location plan base layers (BaseMode):
//   topo   vector topo map drawn by MapLibre GL inside Leaflet (roads with their width, houses with their outline,
//          names). MapStyle "layout" is the schematic drawing, "lines" the black line drawing with every house,
//          "colour" the coloured map.
//   tiles  plain street map, used automatically when the topo map cannot be loaded
// The plot outline, landmarks, CAD objects, main road highlight and route are Leaflet overlays on top of the base layer.
// In the editor (interactive) the plot outline can be moved, reshaped and drawn by hand; in the final view nothing moves.
import { useEffect, useRef, useState } from "react";
import { bearingDeg, haversineMeters, pointInRing, routeLengthMeters } from "../engine/routeMapGeo";
import type { LatLng, RoadWay } from "../engine/routeMapGeo";
import { roadsFromFeatures } from "../engine/tileRoads";
import type { BaseMode, Boundaries, MainRoadLabel, MapStyle, MapText, MapViewState, SatelliteSource } from "../engine/types";
import {
  GREEN_HATCH_ID, LABEL_YELLOW, MAP_FONT_PX, OSM_ATTRIBUTION, PLOT_LABEL_SHORT, PRINT_PREPARE_EVENT, ROUTE_COLOR,
  STREET_TILES,
} from "../engine/constants";
import {
  TEXT_HALO_BLACK, TEXT_HALO_WHITE, addHtmlMarker, ensureHatchPattern, ensurePattern, loadLeaflet, mapLabelHtml,
  toLL,
} from "../engine/leafletSupport";
import { escapeHtml, measureText, wrapByWidth } from "../engine/helpers";
import { HATCH_IMAGE_ID, WATER_IMAGE_ID, createTopoLayer, hatchImage, waterImage } from "../engine/topoStyle";
import { addSatelliteLayers } from "../engine/satelliteLayers";
import { circlePolygon, dashArrayFor, gripsOf, lineWeightPx, objectPolyline, previewObject, snapCandidates, snapPoint } from "../engine/cad";
import type { CadObject, CadStyle } from "../engine/cad";
import { ringCenter, simplifyRing } from "../engine/plotShape";
import { edgeFacing, firstFreeCandidate, fitLabelInRing, lineTouchesBox, placeAround, placeBoundaryLabels, readableAngle, splitInTwoLines, turnedBox } from "../engine/labelLayout";
import type { LabelRect, PxPoint } from "../engine/labelLayout";

// Boundary labels around the plot are shown from this zoom level on
const BOUNDARY_LABEL_MIN_ZOOM = 16;
const BOUNDARY_LABEL_MAX_WIDTH = 110;
const BOUNDARY_LABEL_LINE_HEIGHT = 11;
// A route shorter than this (plot on the main road) gets no distance text
const MIN_ROUTE_LABEL_M = 15;
// The text of a label is wider on the screen than the measure says (heavier letters): a little room is kept
const LABEL_WIDTH_SAFETY = 1.12;

// Deepest zoom: the pictures of the maps are enlarged beyond their own detail
const MAX_MAP_ZOOM = 21;
// Border of the proposed site: yellow, with a thin black edge under it so that it can be seen on white and on pictures
const PLOT_BORDER = "#ffd400";
// Width (pixels at zoom 14 of the topo map) of the road classes, as drawn by the style; texts keep off the roads by this width
const ROAD_WIDTH_AT_14: Record<string, number> = { motorway: 2.4, trunk: 2.4, primary: 2.4, secondary: 1.4, tertiary: 1.4, minor: 0.7, service: 0.5, track: 0.5 };
const ROAD_LAYER_IDS = ["road-fill-service", "road-fill-minor", "road-fill-mid", "road-fill-major"];

// Lines of a text: the lines typed by the user, each wrapped to wrapPx (0 = not wrapped)
const textLines = (text: string, wrapPx: number | undefined, size: number): string[] =>
  text.split("\n").flatMap((paragraph) => (wrapPx && wrapPx > 0 && paragraph.trim() ? wrapByWidth(paragraph, wrapPx, size, 99) : [paragraph]));
const textBlockSize = (lines: string[], size: number) => ({
  w: Math.max(1, ...lines.map((l) => measureText(l, size))) + 8,
  h: lines.length * size * 1.25 + 6,
});

// A touch or click this close (pixels) to the plot outline, or inside it, takes the plot
const PLOT_GRAB_PX = 16;

// Distance (pixels) from a point to a polygon; 0 inside
const distanceToPolygonPx = (pt: PxPoint, ring: PxPoint[]): number => {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j];
    const b = ring[i];
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2));
    best = Math.min(best, Math.hypot(pt.x - (a.x + dx * t), pt.y - (a.y + dy * t)));
  }
  return inside ? 0 : best;
};

// Layers of the topo map that hide the satellite picture; they turn transparent while the picture is shown under the drawing
const UNDERLAY_PAINT: [string, string][] = [
  ["bg", "background-opacity"],
  ["water", "fill-opacity"],
  ["buildings-ml", "fill-opacity"],
  ["buildings-osm", "fill-opacity"],
  ["landuse-residential", "fill-opacity"],
  ["landuse-institution", "fill-opacity"],
  ["landcover-green", "fill-opacity"],
  ["park", "fill-opacity"],
  ["road-fill-service", "line-opacity"],
  ["road-fill-minor", "line-opacity"],
  ["road-fill-mid", "line-opacity"],
  ["road-fill-major", "line-opacity"],
];
const applyUnderlayPaint = (gl: any, on: boolean, schematic: boolean) =>
  UNDERLAY_PAINT.forEach(([id, property]) => {
    if (!gl.getLayer(id)) return;
    // The schematic look keeps houses invisible
    const normal = schematic && id.startsWith("buildings-") ? 0 : 1;
    gl.setPaintProperty(id, property, on ? 0 : normal);
  });

// Every text that the map adds gets a white plate, so it stays readable over the drawing
const LABEL_PLATE = "background:rgba(255,255,255,0.92);padding:0 2px";
// Texts along a line sit this many pixels beside it
const LINE_LABEL_GAP_PX = 8;
// The red dot that marks the site is shown up to this zoom level (the outline itself is too small to see)
const SITE_DOT_MAX_ZOOM = 16;
// Names inside the plot / landmark outlines grow with the zoom up to this size and disappear below the minimum
const NAME_MAX_FONT = 28;
const NAME_MIN_FONT = 5;
// Distance (pixels) within which a click on the first point closes the polygon that is being drawn
const CLOSE_POLYGON_PX = 14;
// Footprints found within this distance (pixels) of the site are offered when the site is not exactly on a building
const FOOTPRINT_SEARCH_PX = 8;

// Main road: its lines are drawn as a highlight over the map, its name runs along it
export interface MainRoadData {
  lines: LatLng[][];
  label: MainRoadLabel | null;
  // Editor: a click on the map picks the road nearest to the click as the main road
  picking?: boolean;
  onPick?: (p: LatLng) => void;
}

export interface LandmarkShape {
  id: string;
  name: string;
  ring: LatLng[];
}

// Functions the page can call on a map
export interface MapApi {
  // Outline of the building (house footprint of the topo map) under a point, or null when there is none
  footprintAt: (p: LatLng) => LatLng[] | null;
  // Moves the map to a view (centre and zoom)
  setView: (view: MapViewState) => void;
  // Zooms to a level (smooth, any quarter level) around the centre of the map
  setZoom: (zoom: number) => void;
  // Roads (with names where the map has them) that the topo map shows now
  collectRoads: () => RoadWay[];
}

interface LeafletMapProps {
  site: LatLng;
  tile: "satellite" | "street";
  base?: BaseMode;
  mapStyle?: MapStyle;
  defaultZoom: number;
  initialView?: MapViewState | null;
  markerKind: "pin" | "none";
  // false = final view: the map cannot be moved or zoomed and has no buttons
  interactive?: boolean;
  // Plot outline (street map only) with its name and the four boundary texts
  plot?: {
    ring: LatLng[];
    label: string;
    boundaries?: Boundaries;
    // Handles to move the plot, drag its corners, add / delete corners
    edit?: { active: boolean; onChange: (ring: LatLng[]) => void };
    // Click corner by corner to draw the outline by hand; a click on the first point closes it
    draw?: { active: boolean; draft: LatLng[]; onAddPoint: (p: LatLng) => void; onFinish: () => void };
  };
  landmarks?: { items: LandmarkShape[]; adding: boolean; onAdd: (p: LatLng) => void };
  mainRoad?: MainRoadData;
  // Names written on the map by hand (a click puts a new one)
  texts?: { items: MapText[]; adding: boolean; onAdd: (p: LatLng) => void };
  // Called once the topo map is drawn (the roads can be read back from it)
  onTopoReady?: () => void;
  // Areas of the map that the sheet covers with its own blocks (centre and size in pixels from the top left corner of
  // the map box); map texts keep away from them
  keepOut?: LabelRect[];
  // Editor: the next click on the map is handed to onPick (used to put the plot at a place)
  // metersPerPx tells how far one pixel of the screen is, so that picking and snapping work the same at every zoom level
  pointPick?: { active: boolean; onPick: (p: LatLng, context: { metersPerPx: number }) => void };
  // Called when the user moves or zooms the map himself (not when the program does)
  onUserView?: () => void;
  // Objects drawn with the CAD tools: the finished ones, the selected ones, and the one that is being drawn (preview with the
  // points clicked so far)
  // edit: the selected object, which gets handles that can be dragged with the mouse or a finger to adjust it
  cad?: {
    objects: CadObject[];
    selectedIds?: string[];
    // kind, style and rectAngle let the map show the object following the cursor while it is drawn (rubber band)
    draft?: { preview: CadObject | null; points: LatLng[]; kind?: "line" | "polyline" | "rect" | "circle"; style?: CadStyle; rectAngle?: number } | null;
    edit?: { object: CadObject | null; onChange: (o: CadObject) => void };
  };
  // Size of the texts that the plan makes by itself (1 = normal)
  textScale?: number;
  // Where the satellite pictures come from
  satelliteSource?: SatelliteSource;
  // Called with the reason when Google cannot be used (no key, key refused) and Esri is shown instead
  onSatelliteFallback?: (reason: string) => void;
  // Editor: a picture of the user (screenshot of Google Maps) shown under the plan instead of the satellite tiles, placed by its corners
  underlayPicture?: { src: string; bounds: [[number, number], [number, number]]; opacity: number } | null;
  // Editor: the satellite picture is shown under the drawing, so the drawing can be checked and traced against it (not printed)
  underlay?: boolean;
  // Message shown on the map while data loads or when it is unavailable (screen only)
  statusChip?: string;
  // Called when the vector topo map cannot be created (libraries or style could not be loaded)
  onTopoFailed?: (reason: string) => void;
  onViewChange?: (view: MapViewState) => void;
  route?: {
    points: LatLng[];
    drawing: boolean;
    onAddPoint: (p: LatLng) => void;
  };
  apiRef?: { current: MapApi | null };
}

// Square / circular handles of the plot editor (screen only: "no-print" hides them when printing)
const handleHtml = (kind: "vertex" | "mid" | "move") => {
  if (kind === "vertex") {
    return `<div class="rm-h-vertex" style="width:16px;height:16px;margin:-8px 0 0 -8px;background:#fff;border:2px solid #1d4ed8;box-sizing:border-box;cursor:move"></div>`;
  }
  if (kind === "mid") {
    return `<div class="rm-h-mid" style="width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:rgba(29,78,216,0.35);border:1.5px solid #1d4ed8;box-sizing:border-box;cursor:copy" title="Add a corner"></div>`;
  }
  return `<div class="rm-h-move" style="width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;background:#1d4ed8;color:#fff;font:700 18px/30px Arial,sans-serif;text-align:center;cursor:move;box-shadow:0 0 0 2px #fff" title="Drag to move the plot">✥</div>`;
};

const geoJsonRing = (coords: number[][]): LatLng[] => coords.map(([lng, lat]) => ({ lat, lng }));

export default function LeafletMap({
  site, tile, base = "topo", mapStyle = "layout", defaultZoom, initialView, markerKind, interactive = true, plot, landmarks, mainRoad, texts, cad, underlay, textScale, satelliteSource, onSatelliteFallback, underlayPicture,
  keepOut, pointPick, onUserView, statusChip, onTopoFailed, onTopoReady, onViewChange, route, apiRef,
}: LeafletMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const pinRef = useRef<any>(null);
  const routeLayerRef = useRef<any>(null);
  const shapesLayerRef = useRef<any>(null);
  const overlayLayerRef = useRef<any>(null);
  const streetTileRef = useRef<any>(null);
  const glLayerRef = useRef<any>(null);
  const glStyleRef = useRef<MapStyle | null>(null);
  const glRequestRef = useRef(0);
  const [ready, setReady] = useState(false);
  const [glStatus, setGlStatus] = useState<"idle" | "loading" | "ready">("idle");

  // Latest callbacks / flags are read through refs so the map is created only once
  const onViewChangeRef = useRef(onViewChange);
  const onTopoFailedRef = useRef(onTopoFailed);
  const onTopoReadyRef = useRef(onTopoReady);
  const textsRef = useRef(texts);
  const pointPickRef = useRef(pointPick);
  const routeRef = useRef(route);
  const landmarksRef = useRef(landmarks);
  const mainRoadRef = useRef(mainRoad);
  const onUserViewRef = useRef(onUserView);
  const cadEditRef = useRef(cad?.edit);
  const onSatelliteFallbackRef = useRef(onSatelliteFallback);
  // The label routine of the current drawing; the topo map calls it when it has drawn new roads, so that texts keep off them
  const relabelRef = useRef<(() => void) | null>(null);
  const plotRef = useRef(plot);
  onViewChangeRef.current = onViewChange;
  onTopoFailedRef.current = onTopoFailed;
  onTopoReadyRef.current = onTopoReady;
  textsRef.current = texts;
  pointPickRef.current = pointPick;
  routeRef.current = route;
  landmarksRef.current = landmarks;
  mainRoadRef.current = mainRoad;
  onUserViewRef.current = onUserView;
  cadEditRef.current = cad?.edit;
  onSatelliteFallbackRef.current = onSatelliteFallback;
  plotRef.current = plot;

  // Map creation
  useEffect(() => {
    let cancelled = false;

    loadLeaflet()
      .then((L) => {
        if (cancelled || !containerRef.current || mapRef.current) return;

        const startView = initialView || { lat: site.lat, lng: site.lng, zoom: defaultZoom };
        const map = L.map(containerRef.current, {
          center: [startView.lat, startView.lng],
          zoom: startView.zoom,
          maxZoom: MAX_MAP_ZOOM,
          // Smooth zoom: the + / - buttons step half a level, the wheel and two fingers any quarter level
          zoomSnap: 0.25,
          zoomDelta: 0.5,
          wheelPxPerZoomLevel: 110,
          zoomControl: false,
          attributionControl: true,
          // A double click on a corner of the plot deletes it; it must not zoom the map
          doubleClickZoom: false,
          // The final view is a fixed picture
          ...(interactive
            ? {}
            : { dragging: false, touchZoom: false, scrollWheelZoom: false, boxZoom: false, keyboard: false, tap: false }),
        });
        if (interactive) L.control.zoom({ position: "bottomright" }).addTo(map);
        map.attributionControl.setPrefix(false);

        // Stacking order: main road < plot / landmark outlines and hand drawn lines < route line (default overlay pane)
        map.createPane("rmRoads").style.zIndex = "350";
        map.createPane("rmShapes").style.zIndex = "390";

        if (tile !== "satellite") {
          map.attributionControl.addAttribution(OSM_ATTRIBUTION);
          overlayLayerRef.current = L.layerGroup();
        }

        if (markerKind === "pin") {
          const pinHtml = `<svg width="26" height="36" viewBox="0 0 26 36" style="display:block;transform:translate(-13px,-34px)"><path d="M13 1C6.4 1 1 6.2 1 12.7 1 21.5 13 35 13 35s12-13.5 12-22.3C25 6.2 19.6 1 13 1z" fill="#e11d1d" stroke="#7f1d1d" stroke-width="1.5"/><circle cx="13" cy="12.5" r="4.5" fill="#fff"/></svg>`;
          pinRef.current = addHtmlMarker(L, map, site, pinHtml);
        }

        shapesLayerRef.current = L.layerGroup().addTo(map);
        routeLayerRef.current = L.layerGroup().addTo(map);

        map.on("moveend", () => {
          const c = map.getCenter();
          onViewChangeRef.current?.({ lat: c.lat, lng: c.lng, zoom: map.getZoom() });
        });
        map.on("click", (e: any) => {
          const p = { lat: e.latlng.lat, lng: e.latlng.lng };
          const r = routeRef.current;
          if (r?.drawing) r.onAddPoint(p);
          const lm = landmarksRef.current;
          if (lm?.adding) lm.onAdd(p);
          const tx = textsRef.current;
          if (tx?.adding) tx.onAdd(p);
          const pk = pointPickRef.current;
          if (pk?.active) {
            const metersPerPx = (156543.03392 * Math.cos((e.latlng.lat * Math.PI) / 180)) / 2 ** map.getZoom();
            pk.onPick(p, { metersPerPx });
          }
          const mr = mainRoadRef.current;
          if (mr?.picking) mr.onPick?.(p);

          // Drawing the plot outline: a click on the first point closes the polygon
          const draw = plotRef.current?.draw;
          if (draw?.active) {
            const first = draw.draft[0];
            if (first && draw.draft.length >= 3) {
              const a = map.latLngToContainerPoint([first.lat, first.lng]);
              const b = map.latLngToContainerPoint(e.latlng);
              if (Math.hypot(a.x - b.x, a.y - b.y) <= CLOSE_POLYGON_PX) {
                draw.onFinish();
                return;
              }
            }
            draw.onAddPoint(p);
          }
        });

        // With a saved route but no saved view, frame the whole route together with the site
        const pts = routeRef.current?.points || [];
        if (!initialView && pts.length > 0) {
          map.fitBounds(L.latLngBounds([[site.lat, site.lng], ...pts.map((p) => [p.lat, p.lng])]), { padding: [30, 30] });
        }

        mapRef.current = map;
        // Moves made by the user (drag, wheel, buttons, two fingers) switch off the automatic framing of the view
        const userMoved = () => onUserViewRef.current?.();
        map.on("dragstart", userMoved);
        const mapElement: HTMLElement = map.getContainer();
        mapElement.addEventListener("wheel", userMoved, { passive: true });
        mapElement.addEventListener("touchstart", (ev: TouchEvent) => ev.touches.length > 1 && userMoved(), { passive: true });
        mapElement.querySelector(".leaflet-control-zoom")?.addEventListener("click", userMoved);
        setReady(true);
        const first = map.getCenter();
        onViewChangeRef.current?.({ lat: first.lat, lng: first.lng, zoom: map.getZoom() });
      })
      .catch((err) => console.error("Map initialisation failed:", err));

    return () => {
      cancelled = true;
      glRequestRef.current += 1;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      pinRef.current = null;
      routeLayerRef.current = null;
      shapesLayerRef.current = null;
      overlayLayerRef.current = null;
      streetTileRef.current = null;
      glLayerRef.current = null;
      setReady(false);
    };
    // The map is intentionally created once per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The site pin follows the property when its position is adjusted
  useEffect(() => {
    pinRef.current?.setLatLng([site.lat, site.lng]);
  }, [ready, site.lat, site.lng]);

  // Functions for the page: the building outline under a point (from the rendered house footprints)
  useEffect(() => {
    if (!apiRef) return;
    apiRef.current = {
      setView: (view: MapViewState) => mapRef.current?.setView([view.lat, view.lng], view.zoom, { animate: false }),
      setZoom: (zoom: number) => mapRef.current?.setZoom(zoom, { animate: false }),
      collectRoads: () => {
        const gl = glLayerRef.current?.getMaplibreMap?.();
        if (!gl) return [];
        const roadLayers = ["road-fill-service", "road-fill-minor", "road-fill-mid", "road-fill-major"].filter((id) => gl.getLayer(id));
        if (roadLayers.length === 0) return [];
        const roadFeatures = gl.queryRenderedFeatures({ layers: roadLayers });
        const nameFeatures = gl.getLayer("road-names") ? gl.queryRenderedFeatures({ layers: ["road-names"] }) : [];
        return roadsFromFeatures(roadFeatures, nameFeatures);
      },
      footprintAt: (p: LatLng) => {
        const gl = glLayerRef.current?.getMaplibreMap?.();
        if (!gl) return null;
        const layers = ["buildings-ml", "buildings-osm"].filter((id) => gl.getLayer(id));
        if (layers.length === 0) return null;

        const pt = gl.project([p.lng, p.lat]);
        let features = gl.queryRenderedFeatures([pt.x, pt.y], { layers });
        if (features.length === 0) {
          const r = FOOTPRINT_SEARCH_PX;
          features = gl.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]], { layers });
        }

        const rings: LatLng[][] = [];
        features.forEach((f: any) => {
          const g = f.geometry;
          if (g?.type === "Polygon") rings.push(geoJsonRing(g.coordinates[0]));
          else if (g?.type === "MultiPolygon") g.coordinates.forEach((poly: number[][][]) => rings.push(geoJsonRing(poly[0])));
        });
        if (rings.length === 0) return null;

        // The outline that contains the point, otherwise the nearest one
        const inside = rings.find((r) => pointInRing(p, r));
        const best =
          inside ||
          rings.reduce((a, b) => (haversineMeters(p, ringCenter(a)) <= haversineMeters(p, ringCenter(b)) ? a : b));
        return simplifyRing(best, 0.3);
      },
    };
    return () => {
      apiRef.current = null;
    };
  }, [apiRef]);

  // Location plan base layer: vector topo map (line drawing or colour) or plain street map
  useEffect(() => {
    const L = window.L;
    const map = mapRef.current;
    const overlay = overlayLayerRef.current;
    if (!ready || !L || !map || !overlay || tile !== "street") return;

    // Plain street map
    if (base === "tiles") {
      if (!streetTileRef.current) {
        streetTileRef.current = L.tileLayer(STREET_TILES, { maxZoom: MAX_MAP_ZOOM, attribution: OSM_ATTRIBUTION });
      }
      streetTileRef.current.addTo(map);
    } else if (streetTileRef.current) {
      map.removeLayer(streetTileRef.current);
    }
    overlay.addTo(map);

    // Vector topo map (MapLibre GL inside Leaflet)
    if (base !== "topo") {
      glRequestRef.current += 1; // cancels a creation that is still running
      if (glLayerRef.current) map.removeLayer(glLayerRef.current);
      setGlStatus("idle");
      return;
    }

    // Another look (line drawing <-> colour) needs a new layer
    if (glLayerRef.current && glStyleRef.current !== mapStyle) {
      map.removeLayer(glLayerRef.current);
      glLayerRef.current = null;
    }
    if (glLayerRef.current) {
      glLayerRef.current.addTo(map);
      return;
    }
    const request = ++glRequestRef.current;
    setGlStatus("loading");
    createTopoLayer(L, mapStyle)
      .then((layer) => {
        if (request !== glRequestRef.current || !mapRef.current) return;
        glLayerRef.current = layer;
        glStyleRef.current = mapStyle;
        layer.addTo(mapRef.current);
        const gl = layer.getMaplibreMap?.();
        if (gl) {
          gl.on("styleimagemissing", (ev: any) => {
            if (ev.id === HATCH_IMAGE_ID && !gl.hasImage(HATCH_IMAGE_ID)) gl.addImage(HATCH_IMAGE_ID, hatchImage());
            if (ev.id === WATER_IMAGE_ID && !gl.hasImage(WATER_IMAGE_ID)) gl.addImage(WATER_IMAGE_ID, waterImage());
          });
          gl.on("idle", () => relabelRef.current?.());
          gl.once("idle", () => {
            setGlStatus("ready");
            onTopoReadyRef.current?.();
          });
          gl.on("error", (e: any) => console.warn("Topo map warning:", e?.error?.message || e));
        } else {
          setGlStatus("ready");
        }
      })
      .catch((err) => {
        if (request !== glRequestRef.current) return;
        console.error("Topo map could not be created:", err);
        setGlStatus("idle");
        onTopoFailedRef.current?.(String(err?.message || err));
      });
  }, [ready, base, mapStyle, tile]);

  // Main road: its name and a highlight over the map, drawn from the saved lines (no search at this point)
  useEffect(() => {
    const L = window.L;
    const layer = overlayLayerRef.current;
    if (!ready || !L || !layer) return;

    layer.clearLayers();
    if (!mainRoad) return;

    // Highlighted road: black edge lines around an orange core
    mainRoad.lines.forEach((line) => {
      const pts = line.map(toLL);
      const common = { opacity: 1, lineCap: "round", lineJoin: "round", interactive: false, pane: "rmRoads" } as const;
      L.polyline(pts, { color: "#000", weight: 9, ...common }).addTo(layer);
      L.polyline(pts, { color: "#ee6b3b", weight: 6, ...common }).addTo(layer);
    });

  }, [ready, base, mainRoad?.lines]);

  // Plot and landmark outlines, their names, the boundary texts around the plot and the plot editor handles.
  // Outlines are geographic polygons, so they scale with the map exactly like the real ground.
  useEffect(() => {
    const L = window.L;
    const map = mapRef.current;
    const layer = shapesLayerRef.current;
    if (!ready || !L || !map || !layer) return;

    layer.clearLayers();

    const plotRing = plot && plot.ring.length >= 3 ? plot.ring : null;
    // labels: names to try, longest first (the first one that fits into the outline at the current zoom is shown)
    const items: { ring: LatLng[]; labels: string[]; outline: string; isPlot: boolean }[] = [];
    if (plotRing && plot) items.push({ ring: plotRing, labels: [plot.label, PLOT_LABEL_SHORT], outline: "#000000", isPlot: true });
    (landmarks?.items || []).forEach((lm) => lm.ring.length >= 3 && items.push({ ring: lm.ring, labels: [lm.name], outline: "#000", isPlot: false }));

    // Outlines with hatching
    const polygons: any[] = items.map((it) => {
      // A thin black edge under the yellow border keeps it visible on white and on pictures
      if (it.isPlot) L.polygon(it.ring.map(toLL), { color: "#000", weight: 5.6, fill: false, interactive: false, pane: "rmShapes" }).addTo(layer);
      const poly = L.polygon(it.ring.map(toLL), {
        color: it.isPlot ? PLOT_BORDER : it.outline,
        weight: it.isPlot ? 3 : 1.6,
        fillOpacity: 1,
        interactive: false,
        pane: "rmShapes",
      }).addTo(layer);
      const el: SVGElement | undefined = poly.getElement();
      if (el) {
        // The proposed site is hatched in red, landmark areas in green (like on a hand drawn location plan)
        if (it.isPlot) {
          el.setAttribute("fill", `url(#${ensurePattern(el.ownerSVGElement, "diag", "#dc2626")})`);
        } else {
          ensureHatchPattern(el.ownerSVGElement);
          el.setAttribute("fill", `url(#${GREEN_HATCH_ID})`);
        }
      }
      return poly;
    });

    // Names written on the map by hand
    (texts?.items || []).forEach((t) => {
      const html = mapLabelHtml(t.text, {
        shift: "translate(-50%,-50%)",
        font: `800 ${MAP_FONT_PX.small + 1}px/1.2 Arial,sans-serif`,
        halo: TEXT_HALO_WHITE,
        extraStyle: LABEL_PLATE,
      });
      addHtmlMarker(L, layer, t.at, html);
    });

    // Objects drawn with the CAD tools
    const drawCad = (o: CadObject, preview = false) => {
      const weight = lineWeightPx(o.style.weightMm);
      const selected = !preview && (cad?.selectedIds || []).includes(o.id);
      const color = o.style.color;
      const dash = preview ? "6 4" : dashArrayFor(o.style.lineType, weight);

      if (o.kind === "text") {
        const size = o.textSizePx ?? 13;
        const html = mapLabelHtml(textLines(o.text || "", o.wrapPx, size).join("\n"), {
          shift: `translate(-50%,-50%) rotate(${(o.angleDeg ?? 0).toFixed(1)}deg)`,
          font: `${o.bold ? 800 : 400} ${size}px/1.2 '${o.font || "Arial"}',sans-serif`,
          color,
          halo: TEXT_HALO_WHITE,
          extraStyle: `background:#fff;padding:1px 3px;white-space:pre;text-align:center;${selected ? "outline:1.5px dashed #2563eb" : ""}`,
        });
        addHtmlMarker(L, layer, o.pts[0], html);
        return;
      }

      const closed = o.kind === "rect" || o.kind === "circle" || (o.kind === "polyline" && !!o.closed);
      const options = { color, weight, dashArray: dash, lineCap: "butt", lineJoin: "miter", interactive: false, pane: "rmShapes", fill: closed && o.style.hatch !== "none", fillOpacity: 1 };
      const outline = o.kind === "circle" ? [] : o.pts.map(toLL);
      if (selected) {
        const halo = { color: "#2563eb", weight: weight + 7, opacity: 0.35, interactive: false, pane: "rmShapes", className: "no-print", fill: false };
        if (o.kind === "circle") L.circle(toLL(o.pts[0]), { ...halo, radius: o.radiusM ?? 0 }).addTo(layer);
        else if (closed) L.polygon(outline, halo).addTo(layer);
        else L.polyline(outline, halo).addTo(layer);
      }
      const shape =
        o.kind === "circle"
          ? L.circle(toLL(o.pts[0]), { ...options, radius: o.radiusM ?? 0 })
          : closed
          ? L.polygon(outline, options)
          : L.polyline(outline, options);
      shape.addTo(layer);

      // Hatching: lines at an angle, crossed lines or a solid fill
      const hatch = o.style.hatch;
      const element = shape.getElement?.() as SVGElement | undefined;
      if (closed && hatch !== "none" && element) {
        if (hatch === "solid") {
          element.setAttribute("fill", o.style.hatchColor);
          element.setAttribute("fill-opacity", "0.35");
        } else {
          const id = ensurePattern(element.ownerSVGElement, hatch, o.style.hatchColor);
          element.setAttribute("fill", `url(#${id})`);
        }
      }
    };
    (cad?.objects || []).forEach((o) => drawCad(o));
    if (cad?.draft) {
      if (cad.draft.preview) drawCad(cad.draft.preview, true);
      cad.draft.points.forEach((p, i, all) =>
        L.circleMarker([p.lat, p.lng], {
          radius: i === all.length - 1 ? 5 : 3,
          color: "#000",
          fillColor: i === all.length - 1 ? "#16a34a" : "#fff",
          fillOpacity: 1,
          weight: 2,
          interactive: false,
          className: "no-print",
        }).addTo(layer)
      );
    }

    // Polygon that is being drawn by hand
    const draft = plot?.draw?.active ? plot.draw.draft : [];
    if (draft.length > 0) {
      if (draft.length >= 2) L.polyline(draft.map(toLL), { color: "#e11d1d", weight: 2, dashArray: "6 4", interactive: false, pane: "rmShapes" }).addTo(layer);
      draft.forEach((p, i) =>
        L.circleMarker([p.lat, p.lng], {
          radius: i === 0 ? 7 : 4,
          color: i === 0 ? "#16a34a" : "#e11d1d",
          fillColor: "#fff",
          fillOpacity: 1,
          weight: 2,
          interactive: false,
          className: "no-print",
        }).addTo(layer)
      );
    }

    // Plot editor: drag the whole plot (centre handle), drag a corner, click a mid point to add a corner,
    // double click a corner to delete it. Works with mouse and touch.
    if (plot?.edit?.active && plotRing) {
      const ring = plotRing;
      const onChange = plot.edit.onChange;
      const plotPoly = polygons[0];
      const handleIcon = (kind: "vertex" | "mid" | "move") =>
        L.divIcon({ className: "no-print", html: handleHtml(kind), iconSize: [0, 0] });
      const toPlain = (m: any): LatLng => ({ lat: m.getLatLng().lat, lng: m.getLatLng().lng });

      const vertexMarkers = ring.map((p, i) => {
        const m = L.marker([p.lat, p.lng], { draggable: true, icon: handleIcon("vertex"), zIndexOffset: 1000 }).addTo(layer);
        m.on("drag", () => plotPoly.setLatLngs(vertexMarkers.map((x: any) => x.getLatLng())));
        m.on("dragend", () => onChange(vertexMarkers.map(toPlain)));
        // Delete a corner: double click with a mouse, a tap (with confirmation) on a touch screen
        m.on("dblclick", (e: any) => {
          L.DomEvent.stop(e);
          if (ring.length > 3) onChange(ring.filter((_, j) => j !== i));
        });
        m.on("click", () => {
          if (window.matchMedia("(pointer: coarse)").matches && ring.length > 3 && window.confirm("Delete this corner?")) {
            onChange(ring.filter((_, j) => j !== i));
          }
        });
        return m;
      });

      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length];
        const mid = { lat: (p.lat + q.lat) / 2, lng: (p.lng + q.lng) / 2 };
        L.marker([mid.lat, mid.lng], { icon: handleIcon("mid"), zIndexOffset: 900 })
          .addTo(layer)
          .on("click", (e: any) => {
            L.DomEvent.stop(e);
            onChange([...ring.slice(0, i + 1), mid, ...ring.slice(i + 1)]);
          });
      });

      const c = ringCenter(ring);
      let start: { lat: number; lng: number } | null = null;
      const mover = L.marker([c.lat, c.lng], { draggable: true, icon: handleIcon("move"), zIndexOffset: 1100 }).addTo(layer);
      mover.on("dragstart", () => {
        start = mover.getLatLng();
      });
      mover.on("drag", () => {
        if (!start) return;
        const now = mover.getLatLng();
        const dLat = now.lat - start.lat;
        const dLng = now.lng - start.lng;
        plotPoly.setLatLngs(ring.map((p) => [p.lat + dLat, p.lng + dLng]));
        vertexMarkers.forEach((m: any, i: number) => m.setLatLng([ring[i].lat + dLat, ring[i].lng + dLng]));
      });
      mover.on("dragend", () => {
        if (!start) return;
        const now = mover.getLatLng();
        const dLat = now.lat - start.lat;
        const dLng = now.lng - start.lng;
        onChange(ring.map((p) => ({ lat: p.lat + dLat, lng: p.lng + dLng })));
      });
    }

    // Every text that this map adds is placed by one routine, in this order of importance: plot name, the four boundary
    // texts, landmark names, names written by hand, route distance, main road name. A text is never put on another text, on
    // an outline or on a block of the sheet; a text that finds no free place is left out (only the names of the plot and of
    // landmarks are pushed further out, because they must always be shown). All sizes are in pixels, so this runs again after
    // every zoom.
    const nameGroup = L.layerGroup().addTo(layer);
    const boundaryGroup = L.layerGroup().addTo(layer);
    const leaderGroup = L.layerGroup().addTo(layer);

    const toPx = (ring: LatLng[]): PxPoint[] =>
      ring.map((p) => {
        const pt = map.latLngToLayerPoint([p.lat, p.lng]);
        return { x: pt.x, y: pt.y };
      });
    const toLatLng = (x: number, y: number): LatLng => {
      const p = map.layerPointToLatLng([x, y]);
      return { lat: p.lat, lng: p.lng };
    };
    const boundsOf = (px: PxPoint[]): LabelRect => {
      const xs = px.map((p) => p.x);
      const ys = px.map((p) => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY };
    };
    // Points along a polyline (pixels), every `every` pixels, with the direction of the line at that point
    const samplesAlong = (line: PxPoint[], every: number) => {
      const out: { x: number; y: number; dx: number; dy: number }[] = [];
      for (let i = 1; i < line.length; i++) {
        const dx = line[i].x - line[i - 1].x;
        const dy = line[i].y - line[i - 1].y;
        const len = Math.hypot(dx, dy);
        if (len < 1) continue;
        for (let d = every / 2; d < len; d += every) out.push({ x: line[i - 1].x + (dx / len) * d, y: line[i - 1].y + (dy / len) * d, dx: dx / len, dy: dy / len });
      }
      return out;
    };

    const rebuildLabels = () => {
      nameGroup.clearLayers();
      boundaryGroup.clearLayers();
      leaderGroup.clearLayers();
      const fs = (px: number) => px * (textScale ?? 1);

      // Visible part of the map, in the same pixel system as the outlines
      const size = map.getSize();
      const origin = map.containerPointToLayerPoint([0, 0]);
      const area: LabelRect = { x: origin.x + size.x / 2, y: origin.y + size.y / 2, w: size.x, h: size.y };

      // Everything that texts must keep away from: blocks of the sheet, names written by hand, landmark outlines
      const placed: LabelRect[] = [];
      (keepOut || []).forEach((r) => {
        const c = map.containerPointToLayerPoint([r.x, r.y]);
        placed.push({ x: c.x, y: c.y, w: r.w, h: r.h });
      });
      (cad?.objects || []).filter((o) => o.kind === "text").forEach((o) => {
        const c = map.latLngToLayerPoint([o.pts[0].lat, o.pts[0].lng]);
        const size = o.textSizePx ?? 13;
        const block = textBlockSize(textLines(o.text || "", o.wrapPx, size), size);
        placed.push(turnedBox(c.x, c.y, block.w, block.h, o.angleDeg ?? 0));
      });
      (texts?.items || []).forEach((t) => {
        const c = map.latLngToLayerPoint([t.at.lat, t.at.lng]);
        placed.push({ x: c.x, y: c.y, w: measureText(t.text, fs(MAP_FONT_PX.small) + 1) + 6, h: fs(MAP_FONT_PX.small) + 6 });
      });
      const outlines = items.map((it) => ({ it, px: toPx(it.ring) }));
      const plotOutline = outlines.find((o) => o.it.isPlot);
      outlines.filter((o) => !o.it.isPlot).forEach((o) => placed.push(boundsOf(o.px)));

      // Lines that texts must not lie on: the roads that the topo map has drawn (with their width), the main road, the route,
      // drawn lines and the outlines of the landmarks and of the plot. Each text keeps off the lines that matter to it: a text
      // beside the route or the main road may stand on that road itself, the boundary texts may not touch the plot edge they
      // belong to.
      const pxLine = (pts: LatLng[]) => toPx(pts);
      const roadObstacles: { pts: PxPoint[]; half: number }[] = [];
      const topo = glLayerRef.current?.getMaplibreMap?.();
      if (topo && base === "topo") {
        const layersNow = ROAD_LAYER_IDS.filter((id) => topo.getLayer(id));
        if (layersNow.length > 0) {
          const glZoom = Math.max(topo.getZoom(), 10);
          topo.queryRenderedFeatures({ layers: layersNow }).forEach((f: any) => {
            const parts: number[][][] = f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.type === "MultiLineString" ? f.geometry.coordinates : [];
            const half = ((ROAD_WIDTH_AT_14[f.properties?.class] ?? 0.7) * 2 ** (glZoom - 14) + 2) / 2 + 2;
            parts.forEach((part) => roadObstacles.push({ pts: part.map(([lng, lat]) => { const q = map.latLngToLayerPoint([lat, lng]); return { x: q.x, y: q.y }; }), half }));
          });
        }
      }
      const mainRoadObstacles = (mainRoad?.lines || []).map((line) => ({ pts: pxLine(line), half: 6 }));
      const routeObstacle = (route?.points || []).length >= 2 ? [{ pts: pxLine(route!.points), half: 4 }] : [];
      const drawnObstacles = (cad?.objects || [])
        .filter((o) => o.kind !== "text")
        .map((o) => ({ pts: pxLine(objectPolyline(o)), half: lineWeightPx(o.style.weightMm) / 2 + 2 }))
        .filter((l) => l.pts.length >= 2);
      const landmarkObstacles = outlines.filter((o) => !o.it.isPlot).map((o) => ({ pts: [...o.px, o.px[0]], half: 2 }));
      const plotObstacle = plotOutline ? [{ pts: [...plotOutline.px, plotOutline.px[0]], half: 3 }] : [];
      const blockedBy = (groups: { pts: PxPoint[]; half: number }[][]) => (box: LabelRect) =>
        groups.some((group) => group.some((line) => lineTouchesBox(line.pts, line.half, box)));
      // Boundary texts: roads, main road, route, drawn lines, landmarks (not their own plot edge)
      const blockedBoundary = blockedBy([roadObstacles, mainRoadObstacles, routeObstacle, drawnObstacles, landmarkObstacles]);
      // Names of sites and landmarks, texts in shapes: everything
      const blockedAll = blockedBy([roadObstacles, mainRoadObstacles, routeObstacle, drawnObstacles, landmarkObstacles, plotObstacle]);
      // Distance along the route: may stand on the road that the route follows
      const blockedRouteText = blockedBy([drawnObstacles, landmarkObstacles, plotObstacle]);
      // Name of the main road: may stand on that road
      const blockedRoadName = blockedBy([routeObstacle, drawnObstacles, landmarkObstacles, plotObstacle]);

      // 1. Names of the plot and of the landmarks: inside the outline when they fit, otherwise beside it
      const placeName = (o: (typeof outlines)[number]) => {
        const fullName = o.it.labels[0];
        let shown: string[] = [fullName];
        let fit = null as ReturnType<typeof fitLabelInRing>;
        for (const candidate of o.it.labels) {
          // The name in one line, or in two lines when that makes it bigger
          const variants: string[][] = [[candidate]];
          const two = splitInTwoLines(candidate);
          if (two) variants.push(two);
          let best: ReturnType<typeof fitLabelInRing> = null;
          let bestLines = variants[0];
          for (const lines of variants) {
            const widest = Math.max(...lines.map((l) => measureText(l, 100) / 100)) * LABEL_WIDTH_SAFETY;
            const f = fitLabelInRing(o.px, widest, { maxFont: fs(NAME_MAX_FONT), minFont: fs(NAME_MIN_FONT), lines: lines.length });
            if (f && (!best || f.fontPx > best.fontPx + 0.5)) {
              best = f;
              bestLines = lines;
            }
          }
          if (best) {
            fit = best;
            shown = bestLines;
            break;
          }
        }
        if (fit) {
          const at = toLatLng(fit.x, fit.y);
          const html = mapLabelHtml(shown.join("\n"), {
            shift: `translate(-50%,-50%) rotate(${fit.angleDeg.toFixed(1)}deg)`,
            font: `800 ${fit.fontPx.toFixed(1)}px/1.05 Arial,sans-serif`,
            color: LABEL_YELLOW,
            halo: TEXT_HALO_BLACK,
            extraStyle: "white-space:pre;text-align:center",
          });
          addHtmlMarker(L, nameGroup, at, html);
          const w = Math.max(...shown.map((l) => measureText(l, 100) / 100)) * fit.fontPx;
          return turnedBox(fit.x, fit.y, w + 4, shown.length * fit.fontPx * 1.05 + 4, fit.angleDeg);
        }
        // Does not fit: written beside the outline, never lost
        const font = fs(MAP_FONT_PX.small) + 1;
        const w = measureText(fullName, font) + 6;
        const h = font + 5;
        const box = placeAround(boundsOf(o.px), w, h, placed, 3, 10, 12, blockedAll);
        const html = mapLabelHtml(fullName, {
          shift: "translate(-50%,-50%)",
          font: `800 ${font}px/1.2 Arial,sans-serif`,
          color: LABEL_YELLOW,
          halo: TEXT_HALO_BLACK,
          extraStyle: "background:rgba(255,255,255,0.0)",
        });
        addHtmlMarker(L, nameGroup, toLatLng(box.x, box.y), html);
        return box;
      };

      let plotNameBox: LabelRect | null = null;
      if (plotOutline) {
        plotNameBox = placeName(plotOutline);
        placed.push(plotNameBox);
      }

      // 2. The four boundary texts, outside the four edges of the plot, parallel to them
      const boundaries = plot?.boundaries;
      if (plotRing && boundaries && plotOutline && map.getZoom() >= BOUNDARY_LABEL_MIN_ZOOM) {
        const dirs = { north: { x: 0, y: -1 }, east: { x: 1, y: 0 }, south: { x: 0, y: 1 }, west: { x: -1, y: 0 } } as const;
        const requests = (Object.keys(dirs) as (keyof typeof dirs)[]).flatMap((key) => {
          const text = (boundaries[key] || "").trim();
          const edge = edgeFacing(plotOutline.px, dirs[key]);
          if (!text || !edge) return [];
          const lines = wrapByWidth(text, fs(BOUNDARY_LABEL_MAX_WIDTH), fs(MAP_FONT_PX.fine), 4);
          const w = Math.max(...lines.map((l) => measureText(l, fs(MAP_FONT_PX.fine)))) + 6;
          const h = lines.length * fs(BOUNDARY_LABEL_LINE_HEIGHT) + 3;
          return [{ key, edge, w, h, lines }];
        });
        const spots = placeBoundaryLabels(requests, placed, 2, 3, 80, blockedBoundary);
        requests.forEach((r) => {
          const spot = spots[r.key];
          const html =
            `<div style="position:absolute;left:0;top:0;transform:translate(-50%,-50%) rotate(${spot.angleDeg.toFixed(1)}deg);` +
            `width:${Math.ceil(spot.textW)}px;text-align:center;white-space:nowrap;font:700 ${fs(MAP_FONT_PX.fine)}px/${fs(BOUNDARY_LABEL_LINE_HEIGHT)}px Arial,sans-serif;` +
            `color:#000;${LABEL_PLATE};box-sizing:border-box">${r.lines.map(escapeHtml).join("<br>")}</div>`;
          addHtmlMarker(L, boundaryGroup, toLatLng(spot.x, spot.y), html);
          // A text that had to move away from its edge is tied to it with a thin line
          const away = Math.hypot(spot.x - r.edge.mid.x, spot.y - r.edge.mid.y);
          if (away > spot.textH / 2 + 8) {
            L.polyline([[toLatLng(r.edge.mid.x, r.edge.mid.y).lat, toLatLng(r.edge.mid.x, r.edge.mid.y).lng], [toLatLng(spot.x, spot.y).lat, toLatLng(spot.x, spot.y).lng]], {
              color: "#000",
              weight: 0.8,
              interactive: false,
              pane: "rmShapes",
            }).addTo(leaderGroup);
          }
          placed.push(spot.box);
        });
      }

      // The plot outline itself is now taken
      if (plotOutline) placed.push(boundsOf(plotOutline.px));

      // 3. Names of the landmarks
      outlines.filter((o) => !o.it.isPlot).forEach((o) => placed.push(placeName(o)));

      // 3b. Texts written inside drawn shapes: inside the shape on a white plate (the hatching leaves room for the text, like the
      // text mask of a CAD program), beside the shape when it is too small
      (cad?.objects || [])
        .filter((o) => o.kind !== "text" && o.text && (o.kind === "rect" || o.kind === "circle" || o.closed))
        .forEach((o) => {
          const ringLL = o.kind === "circle" ? circlePolygon(o.pts[0], o.radiusM ?? 0) : o.pts;
          const px = toPx(ringLL);
          const size = o.textSizePx ?? 13;
          const family = `'${o.font || "Arial"}',sans-serif`;
          const weight = o.bold ? 800 : 400;
          const plate = "background:#fff;padding:1px 3px";
          const fit = fitLabelInRing(px, measureText(o.text || "", 100) / 100, { maxFont: size, minFont: 6 });
          if (fit) {
            const html = mapLabelHtml(o.text || "", {
              shift: `translate(-50%,-50%) rotate(${fit.angleDeg.toFixed(1)}deg)`,
              font: `${weight} ${fit.fontPx.toFixed(1)}px/1.1 ${family}`,
              extraStyle: plate,
            });
            addHtmlMarker(L, nameGroup, toLatLng(fit.x, fit.y), html);
            const w = (measureText(o.text || "", 100) / 100) * fit.fontPx;
            placed.push(turnedBox(fit.x, fit.y, w + 6, fit.fontPx + 4, fit.angleDeg));
            return;
          }
          const w = measureText(o.text || "", size) + 8;
          const h = size + 6;
          const box = placeAround(boundsOf(px), w, h, placed, 3, 10, 12, blockedAll);
          const html = mapLabelHtml(o.text || "", { shift: "translate(-50%,-50%)", font: `${weight} ${size}px/1.1 ${family}`, extraStyle: plate });
          addHtmlMarker(L, nameGroup, toLatLng(box.x, box.y), html);
          placed.push(box);
        });

      // 4. Route distance, parallel to the longest stretch of the route, beside it
      const routePoints = route?.points || [];
      if (routePoints.length >= 2) {
        const meters = Math.round(routeLengthMeters(routePoints));
        if (meters >= MIN_ROUTE_LABEL_M) {
          const text = `APPROX. ${meters} METER`;
          const w = measureText(text, fs(MAP_FONT_PX.fine)) + 6;
          const h = fs(MAP_FONT_PX.fine) + 4;
          const px = toPx(routePoints);
          const stretches = px
            .slice(1)
            .map((q, i) => ({ a: px[i], b: q, len: Math.hypot(q.x - px[i].x, q.y - px[i].y) }))
            .sort((x, y) => y.len - x.len)
            .slice(0, 5);
          const candidates = stretches.flatMap(({ a, b, len }) => {
            if (len < 20) return [];
            const ux = (b.x - a.x) / len;
            const uy = (b.y - a.y) / len;
            const angle = readableAngle((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
            return [0.5, 0.3, 0.7].flatMap((t) =>
              [1, -1].map((side) => {
                const x = a.x + (b.x - a.x) * t - uy * side * (h / 2 + LINE_LABEL_GAP_PX);
                const y = a.y + (b.y - a.y) * t + ux * side * (h / 2 + LINE_LABEL_GAP_PX);
                return { x, y, angle, box: turnedBox(x, y, w, h, angle) };
              })
            );
          });
          const spot = firstFreeCandidate(candidates, placed, area, blockedRouteText);
          if (spot) {
            const html = mapLabelHtml(text, {
              shift: `translate(-50%,-50%) rotate(${spot.angle.toFixed(1)}deg)`,
              font: `700 ${fs(MAP_FONT_PX.fine)}px/1.3 Arial,sans-serif`,
              extraStyle: LABEL_PLATE,
            });
            addHtmlMarker(L, nameGroup, toLatLng(spot.x, spot.y), html);
            placed.push(spot.box);
          }
        }
      }

      // 5. Name of the main road, parallel to the road, on the free stretch nearest to where it was put first
      if (mainRoad?.label && mainRoad.lines.length > 0) {
        const { text, at } = mainRoad.label;
        const font = fs(MAP_FONT_PX.small);
        const w = measureText(text, font) + 6;
        const h = font + 4;
        const anchor = map.latLngToLayerPoint([at.lat, at.lng]);
        const candidates = mainRoad.lines
          .flatMap((line) => samplesAlong(toPx(line), 26))
          .sort((p, q) => Math.hypot(p.x - anchor.x, p.y - anchor.y) - Math.hypot(q.x - anchor.x, q.y - anchor.y))
          .slice(0, 150)
          .flatMap((p) => {
            const angle = readableAngle((Math.atan2(p.dy, p.dx) * 180) / Math.PI);
            return [1, -1].map((side) => {
              const x = p.x - p.dy * side * (h / 2 + 7);
              const y = p.y + p.dx * side * (h / 2 + 7);
              return { x, y, angle, box: turnedBox(x, y, w, h, angle) };
            });
          });
        const spot = firstFreeCandidate(candidates, placed, area, blockedRoadName);
        if (spot) {
          const html = mapLabelHtml(text, {
            shift: `translate(-50%,-50%) rotate(${spot.angle.toFixed(1)}deg)`,
            font: `800 ${font}px/1.2 Arial,sans-serif`,
            extraStyle: LABEL_PLATE,
          });
          addHtmlMarker(L, nameGroup, toLatLng(spot.x, spot.y), html);
          placed.push(spot.box);
        }
      }
    };

    relabelRef.current = rebuildLabels;

    // When zoomed far out the plot is only a few pixels wide, so a red dot marks the site
    const dotAt = plotRing ? ringCenter(plotRing) : site;
    const dot = L.circleMarker([dotAt.lat, dotAt.lng], {
      radius: 4,
      color: "#7f1d1d",
      weight: 1,
      fillColor: "#e11d1d",
      fillOpacity: 1,
      interactive: false,
    });
    const syncZoomItems = () => {
      if (plotRing && map.getZoom() <= SITE_DOT_MAX_ZOOM) {
        if (!layer.hasLayer(dot)) layer.addLayer(dot);
      } else {
        layer.removeLayer(dot);
      }
      rebuildLabels();
    };
    syncZoomItems();
    map.on("zoomend", syncZoomItems);
    return () => {
      map.off("zoomend", syncZoomItems);
    };
  }, [ready, site.lat, site.lng, plot?.ring, plot?.label, plot?.boundaries, plot?.edit?.active, plot?.draw?.active, plot?.draw?.draft, landmarks?.items, cad?.objects, cad?.selectedIds, cad?.draft, texts?.items,
    route?.points, mainRoad?.lines, mainRoad?.label, keepOut, textScale]);

  // Route polyline, end arrow and distance label
  useEffect(() => {
    const L = window.L;
    const layer = routeLayerRef.current;
    if (!ready || !L || !layer) return;

    layer.clearLayers();
    const pts = route?.points || [];
    if (pts.length === 0) return;

    L.polyline(pts.map(toLL), { color: ROUTE_COLOR, weight: 3, opacity: 1 }).addTo(layer);

    // Vertex handles are shown only while drawing, so the printed sheet stays clean
    if (route?.drawing) {
      pts.forEach((p, i) =>
        L.circleMarker([p.lat, p.lng], {
          radius: i === 0 ? 5 : 4,
          color: ROUTE_COLOR,
          fillColor: "#ffffff",
          fillOpacity: 1,
          weight: 2,
        }).addTo(layer)
      );
    }

    if (pts.length >= 2) {
      const last = pts[pts.length - 1];
      const bearing = bearingDeg(pts[pts.length - 2], last);
      const arrowHtml = `<div style="transform:rotate(${bearing}deg);width:0;height:0"><svg width="18" height="18" viewBox="0 0 18 18" style="display:block;transform:translate(-9px,-9px)"><path d="M9 1 L16 16 L9 12 L2 16 Z" fill="${ROUTE_COLOR}"/></svg></div>`;
      addHtmlMarker(L, layer, last, arrowHtml);
    }
  }, [ready, route?.points, route?.drawing]);

  // Moving the plot with one finger or the mouse, and turning it with two fingers (editor, while the plot is being fixed).
  // Dragging elsewhere on the map still moves the map; the handles of the plot keep working.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !plot?.edit?.active) return;
    const el: HTMLElement = map.getContainer();
    const toPx = (p: LatLng): PxPoint => {
      const q = map.latLngToLayerPoint([p.lat, p.lng]);
      return { x: q.x, y: q.y };
    };
    const pointers = new Map<number, PxPoint>();
    let ring: PxPoint[] = [];
    let base: { ring: PxPoint[]; centre: PxPoint; mid: PxPoint; angle: number } | null = null;
    let gesture = false;
    let lastSent = 0;
    const wasDragging = map.dragging?.enabled?.();
    const wasPinching = map.touchZoom?.enabled?.();
    const touchAction = el.style.touchAction;
    el.style.touchAction = "none";

    const middle = () => {
      const v = [...pointers.values()];
      return { x: v.reduce((a, p) => a + p.x, 0) / v.length, y: v.reduce((a, p) => a + p.y, 0) / v.length };
    };
    const twist = () => {
      const v = [...pointers.values()];
      return v.length >= 2 ? Math.atan2(v[1].y - v[0].y, v[1].x - v[0].x) : 0;
    };
    const rebase = () => {
      const cx = ring.reduce((a, p) => a + p.x, 0) / ring.length;
      const cy = ring.reduce((a, p) => a + p.y, 0) / ring.length;
      base = { ring: ring.map((p) => ({ ...p })), centre: { x: cx, y: cy }, mid: middle(), angle: twist() };
    };
    const send = (final: boolean) => {
      if (!base) return;
      const now = performance.now();
      if (!final && now - lastSent < 50) return;
      lastSent = now;
      if (pointers.size === 0) return;
      const turn = pointers.size >= 2 ? twist() - base.angle : 0;
      const m = middle();
      if (!Number.isFinite(turn) || !Number.isFinite(m.x) || !Number.isFinite(m.y)) return;
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      ring = base.ring.map((p) => {
        const rx = p.x - base!.centre.x;
        const ry = p.y - base!.centre.y;
        return { x: base!.centre.x + rx * cos - ry * sin + (m.x - base!.mid.x), y: base!.centre.y + rx * sin + ry * cos + (m.y - base!.mid.y) };
      });
      plotRef.current?.edit?.onChange(
        ring.map((p) => {
          const ll = map.layerPointToLatLng([p.x, p.y]);
          return { lat: ll.lat, lng: ll.lng };
        })
      );
    };
    const finish = () => {
      if (!gesture) return;
      gesture = false;
      base = null;
      if (wasDragging) map.dragging.enable();
      if (wasPinching) map.touchZoom.enable();
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if ((e.target as HTMLElement).closest?.(".rm-h-vertex, .rm-h-mid, .rm-h-move, .leaflet-control")) return;
      const lp = map.mouseEventToLayerPoint(e);
      const pt = { x: lp.x, y: lp.y };
      if (!gesture) {
        const current = plotRef.current?.ring;
        if (!current || current.length < 3) return;
        ring = current.map(toPx);
        // The plot is small on the sheet, so a touch a little outside its outline also takes it
        if (distanceToPolygonPx(pt, ring) > PLOT_GRAB_PX) return;
        gesture = true;
        map.dragging?.disable?.();
        map.touchZoom?.disable?.();
      }
      pointers.set(e.pointerId, pt);
      e.preventDefault();
      e.stopPropagation();
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // The pointer is already gone
      }
      rebase();
    };
    const onMove = (e: PointerEvent) => {
      if (!gesture || !pointers.has(e.pointerId)) return;
      const lp = map.mouseEventToLayerPoint(e);
      pointers.set(e.pointerId, { x: lp.x, y: lp.y });
      send(false);
    };
    const onUp = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      // The last position is sent while the lifted finger still counts
      send(true);
      pointers.delete(e.pointerId);
      if (pointers.size === 0) finish();
      else rebase();
    };
    el.addEventListener("pointerdown", onDown, true);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    return () => {
      el.removeEventListener("pointerdown", onDown, true);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      pointers.clear();
      finish();
      el.style.touchAction = touchAction;
    };
  }, [ready, plot?.edit?.active]);

  // Handles of the selected drawn object: corners, middles of sides, radius and a move handle. They are dragged with the
  // mouse or a finger; while dragging, a dashed outline shows the result, and the object changes when the handle is let go.
  useEffect(() => {
    const L = window.L;
    const map = mapRef.current;
    const edit = cad?.edit;
    if (!ready || !L || !map || !edit?.object || cad?.draft) return;
    const group = L.layerGroup().addTo(map);
    let ghost: any = null;
    const showGhost = (o: CadObject) => {
      if (ghost) group.removeLayer(ghost);
      ghost = null;
      if (o.kind === "text") return;
      const style = { color: "#2563eb", weight: 1.5, dashArray: "5 4", interactive: false, className: "no-print", fill: false };
      ghost = o.kind === "circle" ? L.circle(toLL(o.pts[0]), { ...style, radius: o.radiusM ?? 0 }) : L.polyline(objectPolyline(o).map(toLL), style);
      ghost.addTo(group);
    };
    const look: Record<string, string> = {
      vertex: "width:14px;height:14px;margin:-7px 0 0 -7px;background:#fff;border:2px solid #2563eb;",
      mid: "width:11px;height:11px;margin:-5px 0 0 -5px;background:#2563eb;border:2px solid #fff;border-radius:50%;",
      radius: "width:14px;height:14px;margin:-7px 0 0 -7px;background:#f59e0b;border:2px solid #fff;transform:rotate(45deg);",
      move: "width:22px;height:22px;margin:-11px 0 0 -11px;background:#2563eb;color:#fff;border:2px solid #fff;border-radius:50%;font:700 13px/18px Arial;text-align:center;",
      rotate: "width:22px;height:22px;margin:-11px 0 0 -11px;background:#16a34a;color:#fff;border:2px solid #fff;border-radius:50%;font:700 14px/18px Arial;text-align:center;",
    };
    const metersPerPx = (156543.03392 * Math.cos((edit.object.pts[0].lat * Math.PI) / 180)) / 2 ** map.getZoom();
    gripsOf(edit.object, metersPerPx).forEach((grip) => {
      const html = `<div class="rm-g-${grip.kind}" style="position:absolute;left:0;top:0;box-sizing:border-box;${look[grip.kind]}">${grip.kind === "move" ? "✥" : grip.kind === "rotate" ? "↻" : ""}</div>`;
      const marker = L.marker(toLL(grip.pos), {
        draggable: true,
        keyboard: false,
        zIndexOffset: 2000,
        icon: L.divIcon({ className: "no-print", html, iconSize: [0, 0] }),
      }).addTo(group);
      const where = () => {
        const ll = marker.getLatLng();
        return { lat: ll.lat, lng: ll.lng };
      };
      marker.on("drag", () => showGhost(grip.apply(where())));
      marker.on("dragend", () => cadEditRef.current?.onChange(grip.apply(where())));
    });
    return () => {
      map.removeLayer(group);
    };
  }, [ready, cad?.edit?.object, cad?.draft]);

  // Satellite picture under the drawing (a tracing aid of the editor): the drawing turns transparent, so the roads, houses and
  // ponds of the picture can be seen and checked, and drawn over with the CAD tools. Not printed.
  useEffect(() => {
    const L = window.L;
    const map = mapRef.current;
    if (!ready || !L || !map || tile !== "street" || base !== "topo") return;
    const gl = glLayerRef.current?.getMaplibreMap?.();
    if (gl) applyUnderlayPaint(gl, !!underlay, mapStyle === "layout");
    if (!underlay) return;
    let cancelled = false;
    let layers: any[] = [];
    if (!map.getPane("rmUnderlay")) map.createPane("rmUnderlay").style.zIndex = "150";
    if (underlayPicture) {
      layers = [L.imageOverlay(underlayPicture.src, underlayPicture.bounds, { pane: "rmUnderlay", opacity: underlayPicture.opacity, interactive: false }).addTo(map)];
    } else {
      addSatelliteLayers(L, map, satelliteSource, site, {
        pane: "rmUnderlay",
        maxZoom: MAX_MAP_ZOOM,
        isCancelled: () => cancelled,
        onFallback: (reason) => onSatelliteFallbackRef.current?.(reason),
      }).then((added) => {
        if (cancelled) added.forEach((layer) => map.removeLayer(layer));
        else layers = added;
      });
    }
    return () => {
      cancelled = true;
      layers.forEach((layer) => map.removeLayer(layer));
    };
  }, [ready, underlay, base, mapStyle, glStatus, tile, satelliteSource, underlayPicture?.src, underlayPicture?.opacity, JSON.stringify(underlayPicture?.bounds)]);

  // Rubber band: while an object is drawn it follows the cursor (like in a CAD program), and a green ring shows a corner or an end
  // that the next click snaps to
  useEffect(() => {
    const L = window.L;
    const map = mapRef.current;
    if (!ready || !L || !map || !pointPick?.active) return;
    const group = L.layerGroup().addTo(map);
    let ghost: any = null;
    let mark: any = null;
    const candidates: LatLng[] = [...snapCandidates(cad?.objects || []), ...(plot?.ring || [])];
    const draft = cad?.draft;
    const clear = () => {
      if (ghost) group.removeLayer(ghost);
      if (mark) group.removeLayer(mark);
      ghost = null;
      mark = null;
    };
    const onMove = (e: any) => {
      clear();
      const metersPerPx = (156543.03392 * Math.cos((e.latlng.lat * Math.PI) / 180)) / 2 ** map.getZoom();
      const raw = { lat: e.latlng.lat, lng: e.latlng.lng };
      const point = snapPoint(raw, candidates, 10 * metersPerPx);
      if (point !== raw) {
        mark = L.circleMarker([point.lat, point.lng], { radius: 7, color: "#16a34a", weight: 2, fill: false, interactive: false, className: "no-print" }).addTo(group);
      }
      if (draft?.kind && draft.style && draft.points.length > 0) {
        const o = previewObject(draft.kind, draft.points, point, draft.style, draft.rectAngle ?? 0);
        if (o) {
          const style = { color: "#2563eb", weight: 1.5, dashArray: "6 4", interactive: false, className: "no-print", fill: false };
          ghost = o.kind === "circle" ? L.circle(toLL(o.pts[0]), { ...style, radius: o.radiusM ?? 0 }) : L.polyline(objectPolyline(o).map(toLL), style);
          ghost.addTo(group);
        }
      }
    };
    map.on("mousemove", onMove);
    map.on("mouseout", clear);
    return () => {
      map.off("mousemove", onMove);
      map.off("mouseout", clear);
      map.removeLayer(group);
    };
  }, [ready, pointPick?.active, cad?.draft, cad?.objects, plot?.ring]);

  // Satellite view: the pictures of the chosen source with the road and place names (made again when the source is changed)
  useEffect(() => {
    const L = window.L;
    const map = mapRef.current;
    if (!ready || !L || !map || tile !== "satellite") return;
    let cancelled = false;
    let layers: any[] = [];
    addSatelliteLayers(L, map, satelliteSource, site, {
      maxZoom: MAX_MAP_ZOOM,
      isCancelled: () => cancelled,
      onFallback: (reason) => onSatelliteFallbackRef.current?.(reason),
    }).then((added) => {
      if (cancelled) added.forEach((layer) => map.removeLayer(layer));
      else layers = added;
    });
    return () => {
      cancelled = true;
      layers.forEach((layer) => map.removeLayer(layer));
    };
  }, [ready, tile, satelliteSource, site.lat, site.lng]);

  // Cursor feedback while drawing / adding landmarks / picking the main road / drawing the plot
  const picking = !!route?.drawing || !!landmarks?.adding || !!texts?.adding || !!mainRoad?.picking || !!plot?.draw?.active || !!pointPick?.active;
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    mapRef.current.getContainer().style.cursor = picking ? "crosshair" : "";
  }, [ready, picking]);

  // Repaint the maps at print size: right before printing (print button, Ctrl+P / browser menu, print preview)
  useEffect(() => {
    const prepare = () => {
      mapRef.current?.invalidateSize({ animate: false });
      const gl = glLayerRef.current?.getMaplibreMap?.();
      gl?.resize?.();
      // Keep a picture of the topo map right after it was drawn, for the print copy of the sheet
      gl?.once?.("render", () => {
        try {
          const canvas: HTMLCanvasElement = gl.getCanvas();
          canvas.setAttribute("data-snapshot", canvas.toDataURL("image/png"));
        } catch {
          // The print copy reads the canvas directly instead
        }
      });
      gl?.triggerRepaint?.();
    };
    const media = window.matchMedia("print");
    const onMedia = (e: MediaQueryListEvent) => e.matches && prepare();
    window.addEventListener(PRINT_PREPARE_EVENT, prepare);
    window.addEventListener("beforeprint", prepare);
    media.addEventListener("change", onMedia);
    return () => {
      window.removeEventListener(PRINT_PREPARE_EVENT, prepare);
      window.removeEventListener("beforeprint", prepare);
      media.removeEventListener("change", onMedia);
    };
  }, []);

  const chipText = glStatus === "loading" ? "LOADING TOPO MAP…" : statusChip;

  return (
    <>
      {tile === "street" && base === "tiles" && <style>{".rm-street-gray .leaflet-tile-pane { filter: grayscale(1) contrast(1.1); }"}</style>}
      {tile === "satellite" && <style>{".rm-sat-map .leaflet-tile-pane { filter: contrast(1.12) saturate(1.15) brightness(1.04); }"}</style>}
      <div
        ref={containerRef}
        className={tile === "satellite" ? "rm-sat-map" : tile === "street" && base === "tiles" ? "rm-street-gray" : undefined}
        style={{ position: "absolute", inset: 0, zIndex: 0, background: tile === "street" ? "#fff" : "#e5e7eb" }}
      />
      {chipText && tile === "street" && base !== "tiles" && (
        <div
          className="no-print"
          style={{ position: "absolute", left: "50%", bottom: 6, transform: "translateX(-50%)", zIndex: 1300, background: "#fff", border: "1px solid #000", padding: "1px 8px", fontSize: 11, fontWeight: 700, pointerEvents: "none" }}
        >
          {chipText}
        </div>
      )}
    </>
  );
}
