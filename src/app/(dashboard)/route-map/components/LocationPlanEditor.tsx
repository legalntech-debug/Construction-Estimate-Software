"use client";
// Step "LOCATION PLAN" of the input form: the user checks the two maps and, only if something is wrong, fixes it with
// big plain buttons. Everything is prepared automatically from the coordinate, the side lengths and the boundaries:
// plot outline and angle, main road and route, house shapes. Whatever is shown here is exactly what the final view prints.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import LeafletMap from "../../route-map-preview/components/LeafletMap";
import type { MapApi } from "../../route-map-preview/components/LeafletMap";
import PlanOverlays from "../../route-map-preview/components/PlanOverlays";
import SheetViewport from "../../route-map-preview/components/SheetViewport";
import { nearestRoadWay } from "../../route-map-preview/engine/routeMapGeo";
import type { LatLng } from "../../route-map-preview/engine/routeMapGeo";
import type { BaseMode, Boundaries, LayoutData, MapStyle, MapViewState } from "../../route-map-preview/engine/types";
import { DEFAULT_CAD_STYLE } from "../../route-map-preview/engine/cad";
import type { CadObject } from "../../route-map-preview/engine/cad";
import { fitView } from "../../route-map-preview/engine/geoView";
import { GOOGLE_MAPS_KEY } from "../../route-map-preview/engine/googleTiles";
import {
  DEFAULT_LANDMARK_HEIGHT_FT,
  DEFAULT_LANDMARK_WIDTH_FT,
  DEFAULT_MAP_ZOOM,
  DEFAULT_SATELLITE_ZOOM,
  MAP_BOX_MM,
  PICK_ROAD_TOLERANCE_M,
  SATELLITE_PRESETS,
  VIEW_PRESETS,
} from "../../route-map-preview/engine/constants";
import { planKeepOutPx } from "../../route-map-preview/engine/helpers";
import { rectAround, ringAreaSqFt, ringCenter, rotateRing, sidesArea, simplifyRing } from "../../route-map-preview/engine/plotShape";
import { useCadTools } from "../hooks/useCadTools";
import type { CadCommand } from "../hooks/useCadTools";
import type { LocationPlan } from "../hooks/useLocationPlan";
import CadToolbar from "./CadToolbar";

// Only one click mode is active at a time
type EditMode = "none" | "route" | "landmark" | "pickRoad" | "plotEdit" | "plotPlace" | "plotDraw";

// An outline whose area differs from the entered plot area by more than this share gets a warning
const AREA_WARNING_SHARE = 0.1;

const btn = "border border-black px-3 py-2 min-h-[40px] font-bold uppercase text-xs sm:text-sm bg-white hover:bg-gray-100";
const btnOn = "border border-black px-3 py-2 min-h-[40px] font-bold uppercase text-xs sm:text-sm bg-blue-700 text-white";
const btnOff = "disabled:opacity-40 disabled:pointer-events-none";

interface LocationPlanEditorProps {
  plan: LocationPlan;
  layout: LayoutData;
  setLayout: (update: (prev: LayoutData) => LayoutData) => void;
  boundaries: Boundaries;
  sideDims: Boundaries;
  plotArea: string;
  // Khasra image of the sheet (shown on the location plan like on the sheet)
  insetImage: string | null;
  // A picture supplied by the user for the satellite view (e.g. a screenshot of Google Maps); it replaces the automatic view
  satellitePicture: string | null;
}

// Zoom level at which the plot is big enough to be handled with a finger or a mouse
const PLOT_FOCUS_ZOOM = 19;
// How wide (metres) a screenshot of Google Maps is on the ground until the user sets it, and the steps of moving it
const DEFAULT_PICTURE_WIDTH_M = 250;
const PICTURE_NUDGE_M = 3;
const MM_TO_PX = 96 / 25.4;

// Bigger handles on touch screens (the plot box can be moved and reshaped with a finger)
const TOUCH_CSS = `
@media (pointer: coarse) {
  .rm-h-vertex { transform: scale(1.8); }
  .rm-h-mid { transform: scale(1.9); }
  .rm-h-move { transform: scale(1.5); }
  .rm-g-vertex, .rm-g-mid, .rm-g-radius { transform-origin: center; }
  .rm-g-vertex { transform: scale(1.7); }
  .rm-g-mid { transform: scale(1.8); }
  .rm-g-move { transform: scale(1.5); }
}`;

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-black pt-3">
      <span className="font-bold text-xs sm:text-sm w-full sm:w-auto sm:min-w-[150px]">{title}</span>
      {children}
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <span className="basis-full text-[11px] sm:text-xs text-blue-800 normal-case">{children}</span>;
}

// A map box with the size of its cell on the sheet; on a small screen it is scaled down to fit
function MapBox({ box, children }: { box: { w: number; h: number }; children: ReactNode }) {
  return (
    <SheetViewport mode="fit" widthMm={box.w} heightMm={box.h}>
      <div style={{ position: "relative", width: `${box.w}mm`, height: `${box.h}mm`, border: "0.3mm solid #000", boxSizing: "border-box", overflow: "hidden", background: "#fff" }}>
        {children}
      </div>
    </SheetViewport>
  );
}

export default function LocationPlanEditor({ plan, layout, setLayout, boundaries, sideDims, plotArea, insetImage, satellitePicture }: LocationPlanEditorProps) {
  const [mode, setMode] = useState<EditMode>("none");
  const [plotDraft, setPlotDraft] = useState<LatLng[]>([]);
  const [message, setMessage] = useState("");
  // Satellite picture under the location plan, to check and trace the drawing (not printed)
  const [underlay, setUnderlay] = useState(false);
  // Why Google could not be used (no key, key refused); Esri is shown then
  const [satelliteIssue, setSatelliteIssue] = useState("");
  // Height divided by width of the picture of the user, known when the picture is loaded
  const [pictureAspect, setPictureAspect] = useState(0);
  // The plain street map takes over when the topo map cannot be loaded
  const [base, setBase] = useState<BaseMode>("topo");
  const satelliteApi = useRef<MapApi | null>(null);
  const planApi = useRef<MapApi | null>(null);

  const site = plan.site as LatLng;
  const mapStyle: MapStyle = layout.map_style || "layout";
  const routePoints = layout.route_points || [];
  const landmarks = layout.landmarks || [];
  const cadObjects = layout.cad_objects || [];

  // CAD tools: drawn objects are kept in the layout, so they are saved and printed with the sheet
  const setCadObjects = useCallback(
    (update: (prev: CadObject[]) => CadObject[]) => setLayout((prev) => ({ ...prev, cad_objects: update(prev.cad_objects || []) })),
    [setLayout]
  );
  const snapPoints = useMemo(() => [...plan.plotRing, ...plan.landmarkShapes.flatMap((l) => l.ring)], [plan.plotRing, plan.landmarkShapes]);
  const cutters = useMemo(() => (plan.plotRing.length >= 3 ? [[...plan.plotRing, plan.plotRing[0]]] : []), [plan.plotRing]);
  const cad = useCadTools({ objects: cadObjects, setObjects: setCadObjects, plotAngle: plan.plotAngle, snapPoints, cutters });

  const patch = useCallback((p: Partial<LayoutData>) => setLayout((prev) => ({ ...prev, ...p })), [setLayout]);

  // The tool that is running: its name, OK (keep what was drawn) and CANCEL (drop the unfinished part)
  const modeNames: Record<string, string> = { plotEdit: "MOVE / FIX PLOT", plotPlace: "PUT PLOT HERE", plotDraw: "DRAW PLOT", route: "DRAW ROUTE", landmark: "LANDMARK", pickRoad: "PICK MAIN ROAD" };
  const cadNames: Record<string, string> = { line: "LINE", polyline: "POLYLINE", rect: "RECTANGLE", circle: "CIRCLE", text: "TEXT", select: "SELECT / ADJUST", move: "MOVE", offset: "OFFSET", trim: "TRIM", erase: "ERASE", merge: "MERGE TEXT" };
  const activeTool = mode !== "none" ? modeNames[mode] : cad.command !== "none" ? cadNames[cad.command] : "";

  // Only one click mode is active at a time
  const switchMode = (next: EditMode) => {
    setMode(next);
    if (next !== "plotDraw") setPlotDraft([]);
    if (next !== "none") cad.setCommand("none");
    setMessage("");
  };
  const cancelTool = () => {
    setPlotDraft([]);
    cad.cancel();
    switchMode("none");
  };
  const finishTool = () => {
    if (mode === "plotDraw" && plotDraft.length >= 3) {
      finishPlotDraw();
      return;
    }
    if (cad.command === "polyline" && cad.draft.length >= 2) cad.finishPolyline(false);
    cancelTool();
  };
  // ESC does the same as CANCEL; Delete removes the selected object; Enter ends a polyline
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.("input, textarea, select");
      if (e.key === "Escape" && activeTool) cancelTool();
      if (typing) return;
      if (e.key === "Delete" && cad.selectedId) cad.eraseSelected();
      if (e.key === "Enter" && cad.command === "polyline" && cad.draft.length >= 2) cad.finishPolyline(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Starting a CAD command ends every other click mode
  const startCadCommand = (command: CadCommand) => {
    setMode("none");
    setPlotDraft([]);
    cad.setCommand(command);
  };
  // Editing the plot needs a close view: the map moves to the plot when the plot is still small on the screen
  const focusPlot = useCallback(
    (zoom = PLOT_FOCUS_ZOOM) => {
      const c = ringCenter(plan.plotRing);
      planApi.current?.setView({ lat: c.lat, lng: c.lng, zoom });
    },
    [plan.plotRing]
  );
  const toggle = (m: EditMode) => {
    const next = mode === m ? "none" : m;
    switchMode(next);
    if (next === "plotEdit" && (layout.route_view?.zoom ?? 0) < PLOT_FOCUS_ZOOM - 1) focusPlot();
  };

  // ---- views ----
  const handleSatelliteView = useCallback((view: MapViewState) => patch({ satellite_view: view }), [patch]);
  const [planMapReady, setPlanMapReady] = useState(false);
  const handlePlanView = useCallback(
    (view: MapViewState) => {
      setPlanMapReady(true);
      patch({ route_view: view });
    },
    [patch]
  );
  const applyPreset = (api: MapApi | null, zoom: number) => api?.setView({ lat: site.lat, lng: site.lng, zoom });
  // A zoom button chosen by the user ends the automatic framing of the location plan
  const applyPlanPreset = (zoom: number) => {
    applyPreset(planApi.current, zoom);
    patch({ route_view_auto: false });
  };

  // The location plan is framed automatically: the site, the route to the main road and the landmarks are all on the sheet.
  // It stays so until the user moves or zooms the map himself; AUTO FIT brings it back.
  const autoFit = layout.route_view_auto !== false;
  const fitKey = autoFit
    ? [
        planMapReady,
        plan.enteredSite?.lat.toFixed(5),
        plan.enteredSite?.lng.toFixed(5),
        routePoints.length,
        routePoints[routePoints.length - 1]?.lat.toFixed(5),
        routePoints[0]?.lat.toFixed(5),
        landmarks.length,
      ].join("|")
    : "off";
  useEffect(() => {
    if (!autoFit || !planMapReady) return;
    const points = [site, ...plan.plotRing, ...routePoints, ...plan.landmarkShapes.map((l) => ringCenter(l.ring))];
    const box = { w: MAP_BOX_MM.plan.w * MM_TO_PX, h: MAP_BOX_MM.plan.h * MM_TO_PX };
    planApi.current?.setView(fitView(points, box, { padding: 70, minZoom: 16, maxZoom: 19 }));
  }, [fitKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- plot outline ----
  const commitPlotRing = useCallback((ring: LatLng[]) => patch({ plot_polygon: ring }), [patch]);

  // The plot is put with its centre on the place that was tapped; its shape and turn stay the same
  const placePlotAt = useCallback(
    (p: LatLng) => {
      const c = ringCenter(plan.plotRing);
      commitPlotRing(plan.plotRing.map((q) => ({ lat: q.lat + (p.lat - c.lat), lng: q.lng + (p.lng - c.lng) })));
      setMode("plotEdit");
      setMessage("PLOT PUT HERE - IF NEEDED DRAG THE ✥ HANDLE OR THE CORNERS TO FINE TUNE IT");
    },
    [plan.plotRing, commitPlotRing]
  );

  // Turns the plot: an outline made by hand is turned itself, an automatic one changes its angle
  const rotateBy = (deltaDeg: number) => {
    if (plan.manualRing) {
      commitPlotRing(rotateRing(plan.manualRing, deltaDeg));
      return;
    }
    const next = Math.round((plan.plotAngle + deltaDeg) * 10) / 10;
    patch({ plot_angle_override: Math.max(-90, Math.min(90, next)) });
  };

  const finishPlotDraw = useCallback(() => {
    if (plotDraft.length < 3) return;
    patch({ plot_polygon: plotDraft });
    setPlotDraft([]);
    setMode("plotEdit");
    setMessage("PLOT DRAWN - DRAG THE CORNERS TO FINE TUNE IT");
  }, [plotDraft, patch]);

  const fitBuilding = () => {
    if (base !== "topo") {
      setMessage("THE HOUSE SHAPES ARE ONLY ON THE TOPO MAP, WHICH IS NOT AVAILABLE NOW");
      return;
    }
    const ring = planApi.current?.footprintAt(site);
    if (!ring) {
      setMessage("NO BUILDING UNDER THE SITE - MOVE THE PLOT, OR DRAW IT BY HAND");
      return;
    }
    patch({ plot_polygon: ring });
    setMessage(`PLOT SET TO THE BUILDING SHAPE (${Math.round(ringAreaSqFt(ring))} SQ. FT)`);
  };

  // ---- route ----
  const addRoutePoint = useCallback(
    (p: LatLng) => setLayout((prev) => ({ ...prev, route_points: [...(prev.route_points || []), p], route_source: "manual" })),
    [setLayout]
  );

  const autoRoute = () => {
    const hadOverride = layout.main_road_override !== undefined;
    patch({
      route_source: "auto",
      main_road_override: undefined,
      ...(plan.analysis && !hadOverride ? { route_points: plan.analysis.path } : {}),
    });
    setMessage(plan.analysis ? "" : "NO MAIN ROAD FOUND AUTOMATICALLY - DRAW THE ROUTE BY HAND");
  };

  // The user clicked a road to mark it as the main road
  const pickMainRoad = useCallback(
    (p: LatLng) => {
      const hit = nearestRoadWay(p, plan.roads, PICK_ROAD_TOLERANCE_M);
      if (!hit) {
        alert("No road found near that click. Click closer to a road line.");
        return;
      }
      setLayout((prev) => ({ ...prev, main_road_override: hit.way.id, route_source: "auto" }));
      setMode("none");
    },
    [plan.roads, setLayout]
  );

  // ---- landmarks: a click on a building takes its real shape. A landmark is a hatched box with its name, drawn like any other
  // shape: afterwards it can be turned, stretched, moved and renamed ----
  const addLandmark = useCallback(
    (p: LatLng) => {
      const name = window.prompt("Landmark name (e.g. HOUSE OF RAM SWAROOP):");
      if (!name || !name.trim()) return;
      const footprint = planApi.current?.footprintAt(p);
      const shape = footprint
        ? { kind: "polyline" as const, closed: true, pts: simplifyRing(footprint, 0.5) }
        : { kind: "rect" as const, pts: rectAround(p, DEFAULT_LANDMARK_WIDTH_FT, DEFAULT_LANDMARK_HEIGHT_FT, plan.plotAngle) };
      cad.addObject({
        ...shape,
        text: name.trim().toUpperCase(),
        textSizePx: 11,
        font: "Arial",
        bold: true,
        style: { ...DEFAULT_CAD_STYLE, weightMm: 0.25, hatch: "diag", hatchColor: "#16a34a" },
      });
      setMode("none");
    },
    [plan.plotAngle, cad]
  );

  // Roads that the topo map has drawn (used when the OpenStreetMap server cannot be reached)
  const readRoadsFromMap = useCallback(() => plan.setTileRoads(planApi.current?.collectRoads() ?? []), [plan]);


  // ---- information texts ----
  const outlineArea = Math.round(ringAreaSqFt(plan.plotRing));
  const enteredArea = Math.round(sidesArea(sideDims) || parseFloat(plotArea) || 0);
  const areaDiffers = enteredArea > 0 && Math.abs(outlineArea - enteredArea) / enteredArea > AREA_WARNING_SHARE;
  const summary = layout.main_road_summary;
  // The screenshot of the user under the plan: centred on the entered coordinate (where the pin of Google Maps is), as wide on the
  // ground as the user sets it, and moved by the nudge buttons
  useEffect(() => {
    if (!satellitePicture) {
      setPictureAspect(0);
      return;
    }
    const img = new Image();
    img.onload = () => setPictureAspect(img.naturalHeight / Math.max(img.naturalWidth, 1));
    img.src = satellitePicture;
  }, [satellitePicture]);
  const pictureWidth = layout.picture_width_m ?? DEFAULT_PICTURE_WIDTH_M;
  const underlayPicture = useMemo(() => {
    const origin = plan.enteredSite;
    if (!satellitePicture || !underlay || !pictureAspect || !origin) return null;
    const metersPerLat = 111320;
    const metersPerLng = 111320 * Math.cos((origin.lat * Math.PI) / 180);
    const lat = origin.lat + (layout.picture_dy_m ?? 0) / metersPerLat;
    const lng = origin.lng + (layout.picture_dx_m ?? 0) / metersPerLng;
    const halfWidth = pictureWidth / 2 / metersPerLng;
    const halfHeight = (pictureWidth * pictureAspect) / 2 / metersPerLat;
    return {
      src: satellitePicture,
      bounds: [[lat - halfHeight, lng - halfWidth], [lat + halfHeight, lng + halfWidth]] as [[number, number], [number, number]],
      opacity: layout.picture_opacity ?? 0.9,
    };
  }, [satellitePicture, underlay, pictureAspect, plan.enteredSite, pictureWidth, layout.picture_dx_m, layout.picture_dy_m, layout.picture_opacity]);
  const nudgePicture = (dx: number, dy: number) => patch({ picture_dx_m: (layout.picture_dx_m ?? 0) + dx, picture_dy_m: (layout.picture_dy_m ?? 0) + dy });

  // Areas of the location plan that the blocks of the sheet cover: map texts keep away from them
  const keepOut = useMemo(() => planKeepOutPx(!!summary, !!insetImage), [summary, insetImage]);

  const mainRoad = plan.mainRoad
    ? { ...plan.mainRoad, picking: mode === "pickRoad", onPick: pickMainRoad }
    : { lines: layout.main_road_lines || [], label: layout.main_road_label ?? null, picking: mode === "pickRoad", onPick: pickMainRoad };

  return (
    <section className="mt-4 border border-black overflow-hidden normal-case">
      <style>{TOUCH_CSS}</style>
      <div className="bg-[#1e293b] text-white py-2.5 px-2 font-bold uppercase tracking-wider text-center text-sm sm:text-lg">
        LOCATION PLAN - CHECK THE MAPS
      </div>

      <div className="p-3 space-y-3">
        <p className="text-xs sm:text-sm">
          The maps are made <b>automatically</b>. Look at them: if everything is right, just press <b>GENERATE</b>. If something is
          wrong, use the buttons below. What you see here is exactly what is printed.
        </p>
        <div className="text-[11px] sm:text-xs font-bold uppercase">
          {plan.status.busy ? "⏳ " : "✔ "}
          {plan.status.message || "ROADS LOADED"}
          {summary && (
            <span className="block text-gray-700">
              MAIN ROAD: {(summary.name || `${summary.highway} road`).toUpperCase()}
              {summary.on_main_road ? " (PLOT IS ON IT)" : ` - ${summary.distance_m} M TOWARDS ${summary.direction}`}
            </span>
          )}
          {plan.usingMapRoads && <span className="block text-gray-700">ROADS TAKEN FROM THE MAP (THE OPENSTREETMAP SERVER IS NOT REACHABLE)</span>}
          <button onClick={() => { plan.reload(); readRoadsFromMap(); }} disabled={plan.status.busy} className={`ml-2 underline ${btnOff}`}>RELOAD ROADS</button>
        </div>

        {/* A. SATELLITE VIEW */}
        <div className="space-y-2">
          <div className="font-bold uppercase text-xs sm:text-sm">A. SATELLITE VIEW (UPPER MAP OF THE SHEET)</div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase">HOW MUCH AREA:</span>
            <button onClick={() => applyPreset(satelliteApi.current, SATELLITE_PRESETS.close)} className={btn}>CLOSE</button>
            <button onClick={() => applyPreset(satelliteApi.current, SATELLITE_PRESETS.normal)} className={btn}>NORMAL</button>
            <button onClick={() => applyPreset(satelliteApi.current, SATELLITE_PRESETS.wide)} className={btn}>WIDE</button>
            <span className="text-[11px] sm:text-xs text-gray-600">You can also drag the map and use + / −. Road and place names are shown on the picture.</span>
            <span className="basis-full" />
            <span className="text-xs font-bold uppercase">PICTURE</span>
            {([["esri", "ESRI (STANDARD)"], ["clarity", "ESRI CLARITY (NEWER)"]] as const).map(([id, label]) => (
              <button key={id} onClick={() => { setSatelliteIssue(""); patch({ satellite_source: id }); }} className={(layout.satellite_source ?? "esri") === id ? btnOn : btn}>{label}</button>
            ))}
            <button
              onClick={() => { setSatelliteIssue(""); patch({ satellite_source: "google" }); }}
              disabled={!GOOGLE_MAPS_KEY}
              className={`${layout.satellite_source === "google" ? btnOn : btn} ${btnOff}`}
              title={GOOGLE_MAPS_KEY ? "The latest Google satellite pictures (with road and place names)" : "Needs a Google API key (see the note below)"}
            >
              GOOGLE (LATEST)
            </button>
            <a
              href={`https://www.google.com/maps/@?api=1&map_action=map&center=${site.lat},${site.lng}&zoom=19&basemap=satellite`}
              target="_blank"
              rel="noopener noreferrer"
              className={`${btn} inline-flex items-center`}
            >
              🌍 OPEN GOOGLE MAPS HERE
            </a>
            {satelliteIssue && <Hint>GOOGLE COULD NOT BE USED ({satelliteIssue}). ESRI IS SHOWN INSTEAD. Check the API key and that "Map Tiles API" is enabled in the Google Cloud project.</Hint>}
            {!GOOGLE_MAPS_KEY && (
              <Hint>
                GOOGLE (LATEST) needs the API key of your Google Cloud project: enable "Map Tiles API", create a key, put it in .env.local as
                NEXT_PUBLIC_GOOGLE_MAPS_API_KEY and restart the server. Without a key use the 🌍 button: take a screenshot of Google Maps there and add
                it under PHOTOS as the SATELLITE PICTURE; it is printed, and it can also be shown under the plan (see VIEW).
              </Hint>
            )}
            <Hint>
              The Esri picture is older than Google's in some places. ESRI CLARITY is newer and sharper in many places (grey tiles mean it has no picture there).
            </Hint>
          </div>
          <MapBox box={MAP_BOX_MM.satellite}>
            {satellitePicture ? (
              <img src={satellitePicture} alt="Satellite picture" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
            ) : (
              <LeafletMap
                site={site}
                tile="satellite"
                defaultZoom={DEFAULT_SATELLITE_ZOOM}
                initialView={layout.satellite_view}
                markerKind="pin"
                onViewChange={handleSatelliteView}
                satelliteSource={layout.satellite_source}
                onSatelliteFallback={setSatelliteIssue}
                apiRef={satelliteApi}
              />
            )}
          </MapBox>
        </div>

        {/* B. LOCATION PLAN */}
        <div className="space-y-3">
          <div className="font-bold uppercase text-xs sm:text-sm">B. LOCATION PLAN (LOWER MAP OF THE SHEET)</div>

          <Group title="VIEW">
            <button onClick={() => patch({ route_view_auto: true })} className={autoFit ? btnOn : btn}>🎯 AUTO FIT</button>
            <button onClick={() => applyPlanPreset(VIEW_PRESETS.close)} className={btn}>CLOSE</button>
            <button onClick={() => applyPlanPreset(VIEW_PRESETS.normal)} className={btn}>NORMAL</button>
            <button onClick={() => applyPlanPreset(VIEW_PRESETS.wide)} className={btn}>WIDE</button>
            <span className="basis-full" />
            <span className="text-xs font-bold uppercase">ZOOM</span>
            <input
              type="range"
              min={15}
              max={21}
              step={0.05}
              value={layout.route_view?.zoom ?? DEFAULT_MAP_ZOOM}
              onChange={(e) => {
                planApi.current?.setZoom(parseFloat(e.target.value));
                patch({ route_view_auto: false });
              }}
              className="w-44 sm:w-72"
              title="Zoom in and out smoothly"
            />
            <button
              onClick={() => {
                focusPlot(19.5);
                patch({ route_view_auto: false });
              }}
              className={btn}
            >
              🎯 FOCUS ON THE SITE
            </button>
            <span className="basis-full" />
            <span className="text-xs font-bold uppercase">TEXT SIZE ON THE PLAN</span>
            <input
              type="range"
              min={0.6}
              max={2.2}
              step={0.1}
              value={layout.text_scale ?? 1}
              onChange={(e) => patch({ text_scale: parseFloat(e.target.value) })}
              className="w-44 sm:w-72"
              title="Size of the boundary texts, the route distance, the road name and the names of the site and landmarks"
            />
            <span className="text-xs font-bold">{Math.round((layout.text_scale ?? 1) * 100)}%</span>
            <span className="basis-full" />
            <span className="text-xs font-bold uppercase">LOOK</span>
            <button onClick={() => patch({ map_style: "layout" })} className={mapStyle === "layout" ? btnOn : btn}>SCHEMATIC (LIKE A PLAN)</button>
            <button onClick={() => patch({ map_style: "lines" })} className={mapStyle === "lines" ? btnOn : btn}>LINE DRAWING (ALL HOUSES)</button>
            <button onClick={() => patch({ map_style: "colour" })} className={mapStyle === "colour" ? btnOn : btn}>COLOUR</button>
            <span className="basis-full" />
            <label className="flex items-center gap-2 text-xs sm:text-sm font-bold uppercase cursor-pointer border border-black bg-white px-3 min-h-[40px]">
              <input type="checkbox" checked={underlay} onChange={(e) => setUnderlay(e.target.checked)} className="w-4 h-4" />
              🛰 SHOW SATELLITE UNDER THE PLAN
            </label>
            {underlay && satellitePicture && (
              <>
                <span className="basis-full" />
                <span className="text-xs font-bold uppercase">YOUR PICTURE: WIDTH ON THE GROUND (M)</span>
                <button onClick={() => patch({ picture_width_m: Math.max(20, Math.round(pictureWidth * 0.9)) })} className={btn}>−</button>
                <input
                  type="number"
                  min={20}
                  step={5}
                  value={Math.round(pictureWidth)}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (v >= 20) patch({ picture_width_m: v });
                  }}
                  className="w-24 border border-black p-1 text-center bg-white min-h-[40px]"
                />
                <button onClick={() => patch({ picture_width_m: Math.round(pictureWidth * 1.1) })} className={btn}>+</button>
                <span className="text-xs font-bold uppercase">MOVE</span>
                <button onClick={() => nudgePicture(-PICTURE_NUDGE_M, 0)} className={btn}>◀</button>
                <button onClick={() => nudgePicture(0, PICTURE_NUDGE_M)} className={btn}>▲</button>
                <button onClick={() => nudgePicture(0, -PICTURE_NUDGE_M)} className={btn}>▼</button>
                <button onClick={() => nudgePicture(PICTURE_NUDGE_M, 0)} className={btn}>▶</button>
                <span className="text-xs font-bold uppercase">SEE-THROUGH</span>
                <input type="range" min={0.2} max={1} step={0.05} value={layout.picture_opacity ?? 0.9} onChange={(e) => patch({ picture_opacity: parseFloat(e.target.value) })} className="w-32" />
                <Hint>
                  Your screenshot is placed with its centre on the coordinate (where the pin of Google Maps is). Change the width until the roads and
                  buildings of the picture match the lines of the plan (the scale bar of Google Maps tells the distance), then move it with the arrows.
                  Then trace the property, the pond border and the route with the DRAW tools.
                </Hint>
              </>
            )}
            {underlay && (
              <Hint>
                The plan is now see-through, so the satellite picture (with road and place names) can be checked and traced: draw a pond
                border, a wall or a road with the DRAW tools below, and write names with 🔤 TEXT. Switch it off before you generate: it
                is only a help and is not printed.
              </Hint>
            )}
            {mapStyle === "layout" && <Hint>Schematic look: roads with their names, landmark areas hatched in green, no house outlines. Add anything missing with the DRAW tools below.</Hint>}
          </Group>

          <Group title="PLOT (BLACK BOX)">
            <button onClick={() => toggle("plotPlace")} className={mode === "plotPlace" ? btnOn : btn}>{mode === "plotPlace" ? "✖ CANCEL" : "📍 PUT PLOT HERE"}</button>
            <button onClick={() => toggle("plotEdit")} className={mode === "plotEdit" ? btnOn : btn}>{mode === "plotEdit" ? "✔ DONE" : "✥ MOVE / FIX PLOT"}</button>
            <button onClick={() => focusPlot()} className={btn}>🔍 ZOOM TO PLOT</button>
            <button onClick={fitBuilding} className={btn}>🏠 FIT TO BUILDING</button>
            <button onClick={() => toggle("plotDraw")} className={mode === "plotDraw" ? btnOn : btn}>{mode === "plotDraw" ? "✖ CANCEL" : "✏️ DRAW PLOT"}</button>
            {mode === "plotDraw" && (
              <button onClick={finishPlotDraw} disabled={plotDraft.length < 3} className={`${btn} ${btnOff}`}>✔ FINISH ({plotDraft.length})</button>
            )}
            <button onClick={() => patch({ plot_polygon: undefined })} disabled={!plan.manualRing} className={`${btn} ${btnOff}`}>↺ AUTO</button>
            <span className="basis-full" />
            <span className="text-xs font-bold uppercase">TURN</span>
            <button onClick={() => rotateBy(-10)} className={btn} title="Turn 10 degrees anticlockwise">⟲ 10°</button>
            <button onClick={() => rotateBy(-1)} className={btn} title="Turn 1 degree anticlockwise">⟲ 1°</button>
            <input
              type="number"
              step="1"
              min={-90}
              max={90}
              value={Number.isFinite(plan.plotAngle) ? plan.plotAngle : 0}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (!isNaN(v) && !plan.manualRing) patch({ plot_angle_override: Math.max(-90, Math.min(90, v)) });
              }}
              disabled={!!plan.manualRing}
              title={plan.manualRing ? "Use the turn buttons for an outline made by hand" : "Angle of the plot"}
              className="w-16 border border-black p-1 text-center bg-white min-h-[40px] disabled:opacity-50"
            />
            <button onClick={() => rotateBy(1)} className={btn} title="Turn 1 degree clockwise">⟳ 1°</button>
            <button onClick={() => rotateBy(10)} className={btn} title="Turn 10 degrees clockwise">⟳ 10°</button>
            <button onClick={() => patch({ plot_angle_override: undefined })} disabled={layout.plot_angle_override === undefined || !!plan.manualRing} className={`${btn} ${btnOff}`}>↺ AUTO ANGLE</button>
            <span className="basis-full text-xs font-bold uppercase">
              OUTLINE AREA {outlineArea} SQ. FT{enteredArea ? ` (ENTERED ${enteredArea})` : ""}
              {areaDiffers && <span className="text-red-700"> - DIFFERENT, CHECK THE OUTLINE</span>}
            </span>
            {mode === "none" && <Hint>Plot box in the wrong place? Press PUT PLOT HERE and tap the right place on the map. Wrong turn? Use the TURN buttons.</Hint>}
            {mode === "plotPlace" && <Hint>Drag the map to the place of the property, then tap that place. The plot box moves there.</Hint>}
            {mode === "plotEdit" && (
              <Hint>
                Drag the plot box itself with one finger or the mouse to move it; twist two fingers on it to turn it. Or use the ✥ handle. Drag a
                square corner to reshape. Tap a round mid point to add a corner; double click (touch: tap) a corner to delete it.
              </Hint>
            )}
            {mode === "plotDraw" && <Hint>Tap the corners of the plot one by one. Tap the first (green) point again, or press Finish, to close it.</Hint>}
          </Group>

          <Group title="DRAW (CAD TOOLS)">
            <CadToolbar cad={cad} count={cadObjects.length} onCommand={startCadCommand} />
          </Group>

          <Group title="ROUTE & MAIN ROAD">
            <button onClick={autoRoute} className={btn}>⚙ AUTO ROUTE</button>
            <button onClick={() => toggle("route")} className={mode === "route" ? btnOn : btn}>{mode === "route" ? "✔ DONE" : "✏️ DRAW ROUTE"}</button>
            <button onClick={() => patch({ route_points: routePoints.slice(0, -1), route_source: "manual" })} disabled={routePoints.length === 0} className={`${btn} ${btnOff}`}>↩ UNDO</button>
            <button onClick={() => patch({ route_points: [], route_source: "manual" })} disabled={routePoints.length === 0} className={`${btn} ${btnOff}`}>🗑 CLEAR</button>
            <button onClick={() => toggle("pickRoad")} className={mode === "pickRoad" ? btnOn : btn}>{mode === "pickRoad" ? "✔ CLICK A ROAD" : "🛣 PICK MAIN ROAD"}</button>
            {mode === "route" && <Hint>Click from the main road towards the site. The last click gets the arrow.</Hint>}
          </Group>

          <Group title="NAMES & LANDMARKS">
            <button onClick={() => toggle("landmark")} className={mode === "landmark" ? btnOn : btn}>{mode === "landmark" ? "✔ DONE" : "➕ LANDMARK (BOX + NAME)"}</button>
            <button onClick={() => startCadCommand(cad.command === "text" ? "none" : "text")} className={cad.command === "text" ? btnOn : btn}>{cad.command === "text" ? "✔ DONE" : "🔤 WRITE A NAME"}</button>
            {mode === "landmark" && (
              <Hint>
                Click on the building or place you want to mark: a hatched box is made there (the real building shape, if the map knows the
                building) and you type its name.
              </Hint>
            )}
            <Hint>
              A landmark or a name is an object like the others: it stays selected after you add it, so you can drag its handles to
              stretch it, drag ✥ to move it, drag the green ↻ to turn it, and change the text, its size and its wrapping below.
            </Hint>
          </Group>

          {activeTool && (
            <div className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-2 border-blue-700 bg-blue-50 p-2">
              <span className="text-xs sm:text-sm font-bold uppercase">TOOL: {activeTool}</span>
              <button onClick={finishTool} className={btnOn}>✔ OK</button>
              <button onClick={cancelTool} className={btn}>✖ CANCEL</button>
              <span className="text-[11px] sm:text-xs text-gray-700 normal-case">
                OK keeps what you drew; CANCEL (or Esc) drops the part that is not finished. Then pick the next tool: what is already drawn stays.
              </span>
            </div>
          )}
          {message && <div className="text-xs font-bold uppercase text-blue-800">{message}</div>}

          <MapBox box={MAP_BOX_MM.plan}>
            <LeafletMap
              site={site}
              tile="street"
              base={base}
              mapStyle={mapStyle}
              defaultZoom={DEFAULT_MAP_ZOOM}
              initialView={layout.route_view}
              markerKind="none"
              plot={{
                ring: plan.plotRing,
                label: "PROPOSED SITE",
                boundaries,
                edit: { active: mode === "plotEdit", onChange: commitPlotRing },
                draw: { active: mode === "plotDraw", draft: plotDraft, onAddPoint: (p) => setPlotDraft((prev) => [...prev, p]), onFinish: finishPlotDraw },
              }}
              landmarks={{ items: plan.landmarkShapes, adding: mode === "landmark", onAdd: addLandmark }}
              mainRoad={mainRoad}
              keepOut={keepOut}
              pointPick={{
                // With no tool running a click still picks a drawn object (and selects it)
                active: mode === "plotPlace" || cad.command !== "none" || (mode === "none" && cadObjects.length > 0),
                onPick: (p, context) => {
                  if (mode === "plotPlace") placePlotAt(p);
                  else if (cad.command !== "none") cad.handlePick(p, context);
                  else cad.selectAt(p, context);
                },
              }}
              onTopoReady={readRoadsFromMap}
              cad={{
                objects: cadObjects,
                selectedIds: cad.selectedId ? [cad.selectedId] : [],
                draft: cad.draft.length > 0 ? cad.draftInfo : null,
                edit: cad.edit,
              }}
              underlay={underlay}
              textScale={layout.text_scale}
              satelliteSource={layout.satellite_source}
              onSatelliteFallback={setSatelliteIssue}
              underlayPicture={underlayPicture}
              onUserView={() => patch({ route_view_auto: false })}
              statusChip={plan.status.busy ? plan.status.message : ""}
              onTopoFailed={() => {
                setBase("tiles");
                setMessage("TOPO MAP NOT AVAILABLE - A PLAIN STREET MAP IS SHOWN");
              }}
              onViewChange={handlePlanView}
              route={{ points: routePoints, drawing: mode === "route", onAddPoint: addRoutePoint }}
              apiRef={planApi}
            />
            <PlanOverlays latitude={String(site.lat)} longitude={String(site.lng)} summary={summary} insetImage={insetImage} />
          </MapBox>
        </div>
      </div>
    </section>
  );
}
