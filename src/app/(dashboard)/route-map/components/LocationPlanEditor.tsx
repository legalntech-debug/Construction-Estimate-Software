"use client";
// Step "LOCATION PLAN" of the input form: the user checks the two maps and, only if something is wrong, fixes it with
// big plain buttons. Everything is prepared automatically from the coordinate, the side lengths and the boundaries:
// plot outline and angle, main road and route, house shapes. Whatever is shown here is exactly what the final view prints.
import { useCallback, useRef, useState } from "react";
import type { ReactNode } from "react";
import LeafletMap from "../../route-map-preview/components/LeafletMap";
import type { MapApi } from "../../route-map-preview/components/LeafletMap";
import SheetViewport from "../../route-map-preview/components/SheetViewport";
import { nearestRoadWay } from "../../route-map-preview/engine/routeMapGeo";
import type { LatLng } from "../../route-map-preview/engine/routeMapGeo";
import type { BaseMode, Boundaries, LayoutData, Landmark, MapStyle, MapText, MapViewState } from "../../route-map-preview/engine/types";
import {
  DEFAULT_LANDMARK_HEIGHT_FT,
  DEFAULT_LANDMARK_WIDTH_FT,
  DEFAULT_MAP_ZOOM,
  MAP_BOX_MM,
  PICK_ROAD_TOLERANCE_M,
  VIEW_PRESETS,
} from "../../route-map-preview/engine/constants";
import { newId } from "../../route-map-preview/engine/helpers";
import { ringAreaSqFt, ringCenter, sidesArea } from "../../route-map-preview/engine/plotShape";
import type { LocationPlan } from "../hooks/useLocationPlan";

// Only one click mode is active at a time
type EditMode = "none" | "route" | "landmark" | "text" | "pickRoad" | "plotEdit" | "plotDraw" | "lineDraw";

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
}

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

export default function LocationPlanEditor({ plan, layout, setLayout, boundaries, sideDims, plotArea }: LocationPlanEditorProps) {
  const [mode, setMode] = useState<EditMode>("none");
  const [plotDraft, setPlotDraft] = useState<LatLng[]>([]);
  const [lineDraft, setLineDraft] = useState<LatLng[]>([]);
  const [message, setMessage] = useState("");
  // The plain street map takes over when the topo map cannot be loaded
  const [base, setBase] = useState<BaseMode>("topo");
  const satelliteApi = useRef<MapApi | null>(null);
  const planApi = useRef<MapApi | null>(null);

  const site = plan.site as LatLng;
  const mapStyle: MapStyle = layout.map_style || "lines";
  const routePoints = layout.route_points || [];
  const landmarks = layout.landmarks || [];
  const manualLines = layout.manual_lines || [];

  const patch = useCallback((p: Partial<LayoutData>) => setLayout((prev) => ({ ...prev, ...p })), [setLayout]);

  // Only one click mode is active at a time
  const switchMode = (next: EditMode) => {
    setMode(next);
    if (next !== "plotDraw") setPlotDraft([]);
    if (next !== "lineDraw") setLineDraft([]);
    setMessage("");
  };
  const toggle = (m: EditMode) => switchMode(mode === m ? "none" : m);

  // ---- views ----
  const handleSatelliteView = useCallback((view: MapViewState) => patch({ satellite_view: view }), [patch]);
  const handlePlanView = useCallback((view: MapViewState) => patch({ route_view: view }), [patch]);
  const applyPreset = (api: MapApi | null, zoom: number) => api?.setView({ lat: site.lat, lng: site.lng, zoom });

  // ---- plot outline ----
  const commitPlotRing = useCallback((ring: LatLng[]) => patch({ plot_polygon: ring }), [patch]);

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

  // ---- hand drawn lines (like in a CAD program) ----
  const finishLine = useCallback(() => {
    if (lineDraft.length < 2) return;
    setLayout((prev) => ({ ...prev, manual_lines: [...(prev.manual_lines || []), lineDraft] }));
    setLineDraft([]);
  }, [lineDraft, setLayout]);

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

  // ---- landmarks: a click on a building takes its real shape ----
  const addLandmark = useCallback(
    (p: LatLng) => {
      const name = window.prompt("Landmark name (e.g. HOUSE OF RAM SWAROOP):");
      if (!name || !name.trim()) return;
      const ring = planApi.current?.footprintAt(p) ?? undefined;
      const centre = ring ? ringCenter(ring) : p;
      const landmark: Landmark = {
        id: newId(),
        name: name.trim().toUpperCase(),
        lat: centre.lat,
        lng: centre.lng,
        width_ft: DEFAULT_LANDMARK_WIDTH_FT,
        height_ft: DEFAULT_LANDMARK_HEIGHT_FT,
        ...(ring ? { ring } : {}),
      };
      setLayout((prev) => ({ ...prev, landmarks: [...(prev.landmarks || []), landmark] }));
    },
    [setLayout]
  );
  // ---- names written on the map (places that have no box, e.g. a factory name as Google Maps shows it) ----
  const addText = useCallback(
    (p: LatLng) => {
      const text = window.prompt("Name to write here (e.g. TEJAS INDUSTRIAL PARK):");
      if (!text || !text.trim()) return;
      const item: MapText = { id: newId(), text: text.trim().toUpperCase(), at: p };
      setLayout((prev) => ({ ...prev, map_texts: [...(prev.map_texts || []), item] }));
    },
    [setLayout]
  );
  const mapTexts = layout.map_texts || [];

  // Roads that the topo map has drawn (used when the OpenStreetMap server cannot be reached)
  const readRoadsFromMap = useCallback(() => plan.setTileRoads(planApi.current?.collectRoads() ?? []), [plan]);

  const updateLandmark = (id: string, p: Partial<Landmark>) => patch({ landmarks: landmarks.map((lm) => (lm.id === id ? { ...lm, ...p } : lm)) });
  const toNumber = (v: string) => Number(v.replace(/[^0-9.]/g, "")) || 0;

  // ---- information texts ----
  const outlineArea = Math.round(ringAreaSqFt(plan.plotRing));
  const enteredArea = Math.round(sidesArea(sideDims) || parseFloat(plotArea) || 0);
  const areaDiffers = enteredArea > 0 && Math.abs(outlineArea - enteredArea) / enteredArea > AREA_WARNING_SHARE;
  const summary = layout.main_road_summary;

  const mainRoad = plan.mainRoad
    ? { ...plan.mainRoad, picking: mode === "pickRoad", onPick: pickMainRoad }
    : { lines: layout.main_road_lines || [], label: layout.main_road_label ?? null, picking: mode === "pickRoad", onPick: pickMainRoad };

  return (
    <section className="mt-4 border border-black overflow-hidden normal-case">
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
            <button onClick={() => applyPreset(satelliteApi.current, VIEW_PRESETS.close)} className={btn}>CLOSE</button>
            <button onClick={() => applyPreset(satelliteApi.current, VIEW_PRESETS.normal)} className={btn}>NORMAL</button>
            <button onClick={() => applyPreset(satelliteApi.current, VIEW_PRESETS.wide)} className={btn}>WIDE</button>
            <span className="text-[11px] sm:text-xs text-gray-600">You can also drag the map and use + / −.</span>
          </div>
          <MapBox box={MAP_BOX_MM.satellite}>
            <LeafletMap
              site={site}
              tile="satellite"
              defaultZoom={DEFAULT_MAP_ZOOM}
              initialView={layout.satellite_view}
              markerKind="pin"
              onViewChange={handleSatelliteView}
              apiRef={satelliteApi}
            />
          </MapBox>
        </div>

        {/* B. LOCATION PLAN */}
        <div className="space-y-3">
          <div className="font-bold uppercase text-xs sm:text-sm">B. LOCATION PLAN (LOWER MAP OF THE SHEET)</div>

          <Group title="VIEW">
            <button onClick={() => applyPreset(planApi.current, VIEW_PRESETS.close)} className={btn}>CLOSE</button>
            <button onClick={() => applyPreset(planApi.current, VIEW_PRESETS.normal)} className={btn}>NORMAL</button>
            <button onClick={() => applyPreset(planApi.current, VIEW_PRESETS.wide)} className={btn}>WIDE</button>
            <button onClick={() => patch({ map_style: "lines" })} className={mapStyle === "lines" ? btnOn : btn}>LINE DRAWING</button>
            <button onClick={() => patch({ map_style: "colour" })} className={mapStyle === "colour" ? btnOn : btn}>COLOUR</button>
          </Group>

          <Group title="PLOT (BLACK BOX)">
            <button onClick={() => toggle("plotEdit")} className={mode === "plotEdit" ? btnOn : btn}>{mode === "plotEdit" ? "✔ DONE" : "✥ MOVE / FIX PLOT"}</button>
            <button onClick={fitBuilding} className={btn}>🏠 FIT TO BUILDING</button>
            <button onClick={() => toggle("plotDraw")} className={mode === "plotDraw" ? btnOn : btn}>{mode === "plotDraw" ? "✖ CANCEL" : "✏️ DRAW PLOT"}</button>
            {mode === "plotDraw" && (
              <button onClick={finishPlotDraw} disabled={plotDraft.length < 3} className={`${btn} ${btnOff}`}>✔ FINISH ({plotDraft.length})</button>
            )}
            <button onClick={() => patch({ plot_polygon: undefined })} disabled={!plan.manualRing} className={`${btn} ${btnOff}`}>↺ AUTO</button>
            <span className="text-xs font-bold uppercase">
              ANGLE
              <input
                type="number"
                step="1"
                min={-90}
                max={90}
                value={Number.isFinite(plan.plotAngle) ? plan.plotAngle : 0}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!isNaN(v)) patch({ plot_angle_override: Math.max(-90, Math.min(90, v)) });
                }}
                className="w-16 border border-black p-1 ml-1 text-center bg-white min-h-[36px]"
              />
              °
            </span>
            <button onClick={() => patch({ plot_angle_override: undefined })} disabled={layout.plot_angle_override === undefined} className={`${btn} ${btnOff}`}>↺ AUTO ANGLE</button>
            <span className="basis-full text-xs font-bold uppercase">
              OUTLINE AREA {outlineArea} SQ. FT{enteredArea ? ` (ENTERED ${enteredArea})` : ""}
              {areaDiffers && <span className="text-red-700"> - DIFFERENT, CHECK THE OUTLINE</span>}
            </span>
            {mode === "plotEdit" && (
              <Hint>
                Drag the ✥ handle to move the whole plot (if the coordinate is a little off). Drag a square corner to reshape, tap a round
                mid point to add a corner, double click (touch: tap) a corner to delete it.
              </Hint>
            )}
            {mode === "plotDraw" && <Hint>Click the corners of the plot one by one. Click the first (green) point again, or press Finish, to close it.</Hint>}
          </Group>

          <Group title="LINES BY HAND">
            <button onClick={() => toggle("lineDraw")} className={mode === "lineDraw" ? btnOn : btn}>{mode === "lineDraw" ? "✔ DONE" : "✏️ DRAW LINE"}</button>
            {mode === "lineDraw" && (
              <button onClick={finishLine} disabled={lineDraft.length < 2} className={`${btn} ${btnOff}`}>✔ END THIS LINE ({lineDraft.length})</button>
            )}
            <button onClick={() => patch({ manual_lines: manualLines.slice(0, -1) })} disabled={manualLines.length === 0} className={`${btn} ${btnOff}`}>↩ UNDO LINE</button>
            <button onClick={() => patch({ manual_lines: [] })} disabled={manualLines.length === 0} className={`${btn} ${btnOff}`}>🗑 CLEAR LINES</button>
            <span className="text-xs font-bold uppercase">{manualLines.length} LINES</span>
            {mode === "lineDraw" && (
              <Hint>
                Click point by point, like in AutoCAD. Click the last (green) point again, or press End, to finish a line. Use it for a
                road or a wall the map does not have.
              </Hint>
            )}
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
            <button onClick={() => toggle("text")} className={mode === "text" ? btnOn : btn}>{mode === "text" ? "✔ DONE" : "🔤 WRITE A NAME"}</button>
            {mode === "landmark" && (
              <Hint>
                Click on the building or place you want to mark: a box is made there (the real building shape, if the map knows the
                building). Then type its name; the name is written on the box, or right above it when the box is small.
              </Hint>
            )}
            {mode === "text" && <Hint>Click on the map where the name should be written (like a name on Google Maps), then type it.</Hint>}
            {mapTexts.map((t) => (
              <div key={t.id} className="flex items-center gap-1 border border-black bg-white px-2 py-1 text-xs">
                <span className="font-bold uppercase">{t.text}</span>
                <button onClick={() => patch({ map_texts: mapTexts.filter((x) => x.id !== t.id) })} className="px-1 font-bold hover:text-red-600" title="Remove">✕</button>
              </div>
            ))}
            {landmarks.map((lm) => (
              <div key={lm.id} className="flex items-center gap-1 border border-black bg-white px-2 py-1 text-xs">
                <span className="font-bold uppercase">{lm.name}</span>
                {lm.ring ? (
                  <span className="text-[10px] text-gray-600">BUILDING SHAPE</span>
                ) : (
                  <>
                    <input type="text" inputMode="decimal" value={lm.width_ft || ""} onChange={(e) => updateLandmark(lm.id, { width_ft: toNumber(e.target.value) })} className="w-12 border border-black p-0.5 text-center" title="Width (ft)" />
                    ×
                    <input type="text" inputMode="decimal" value={lm.height_ft || ""} onChange={(e) => updateLandmark(lm.id, { height_ft: toNumber(e.target.value) })} className="w-12 border border-black p-0.5 text-center" title="Height (ft)" />
                    FT
                  </>
                )}
                <button onClick={() => patch({ landmarks: landmarks.filter((l) => l.id !== lm.id) })} className="px-1 font-bold hover:text-red-600" title="Remove">✕</button>
              </div>
            ))}
          </Group>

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
              texts={{ items: mapTexts, adding: mode === "text", onAdd: addText }}
              onTopoReady={readRoadsFromMap}
              lines={{
                items: manualLines,
                draw: { active: mode === "lineDraw", draft: lineDraft, onAddPoint: (p) => setLineDraft((prev) => [...prev, p]), onFinish: finishLine },
              }}
              statusChip={plan.status.busy ? plan.status.message : ""}
              onTopoFailed={() => {
                setBase("tiles");
                setMessage("TOPO MAP NOT AVAILABLE - A PLAIN STREET MAP IS SHOWN");
              }}
              onViewChange={handlePlanView}
              route={{ points: routePoints, drawing: mode === "route", onAddPoint: addRoutePoint }}
              apiRef={planApi}
            />
          </MapBox>
        </div>
      </div>
    </section>
  );
}
