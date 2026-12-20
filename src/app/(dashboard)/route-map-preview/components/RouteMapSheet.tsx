"use client";
// The A4 sheet of the route map (final view): satellite view with site photos, location plan with the topography
// drawing, customer block, plot sketch and signature. It only draws what was prepared on the input page; nothing on
// it can be moved. Every cell has a fixed share of the sheet and clips its content, so the maps can never overlap each
// other or the frame.
import { useMemo, useState } from "react";
import type { CSSProperties } from "react";
import type { LatLng } from "../engine/routeMapGeo";
import type { BaseMode, MapText, RouteMapData } from "../engine/types";
import { CYAN, DEFAULT_MAP_ZOOM, DISCLAIMER_TEXT, EMPTY_DIMS, SHEET_FONT, SHEET_FONT_FAMILY, SIGNATORY_NAME } from "../engine/constants";
import { formatCoordinate, formatSignatureDate, mainRoadText } from "../engine/helpers";
import { plotSidesFt, quadRing, rectAround } from "../engine/plotShape";
import LeafletMap from "./LeafletMap";
import type { LandmarkShape } from "./LeafletMap";
import NorthArrow from "./NorthArrow";
import PhotoPanel from "./PhotoPanel";
import PlotSketch from "./PlotSketch";

const NO_LINES: LatLng[][] = [];
const NO_TEXTS: MapText[] = [];

// A cell of the sheet: positioned, clipped to its own box (contain: paint) and allowed to shrink inside the grid
const cell = (extra: CSSProperties = {}): CSSProperties => ({
  position: "relative",
  minWidth: 0,
  minHeight: 0,
  overflow: "hidden",
  contain: "paint",
  ...extra,
});

interface RouteMapSheetProps {
  data: RouteMapData;
  photos: string[];
  insetImage: string | null;
}

export default function RouteMapSheet({ data, photos, insetImage }: RouteMapSheetProps) {
  // The plain street map takes over when the topo map cannot be loaded
  const [base, setBase] = useState<BaseMode>("topo");

  const enteredSite = useMemo<LatLng>(() => ({ lat: parseFloat(data.latitude), lng: parseFloat(data.longitude) }), [data.latitude, data.longitude]);
  const site = data.site_adjusted ?? enteredSite;
  const sideDims = useMemo(() => ({ ...EMPTY_DIMS, ...(data.side_dims || {}) }), [data.side_dims]);

  // Records made before the editor existed have no saved outline: build it from the side lengths
  const plotRing = useMemo(
    () => (data.plot_ring && data.plot_ring.length >= 3 ? data.plot_ring : quadRing(site, plotSidesFt(sideDims, data.plot_area), 0)),
    [data.plot_ring, site, sideDims, data.plot_area]
  );

  const landmarkShapes = useMemo<LandmarkShape[]>(
    () =>
      (data.landmarks || []).map((lm) => ({
        id: lm.id,
        name: lm.name,
        ring: lm.ring && lm.ring.length >= 3 ? lm.ring : rectAround({ lat: lm.lat, lng: lm.lng }, Math.max(lm.width_ft, 1), Math.max(lm.height_ft, 1), 0),
      })),
    [data.landmarks]
  );

  const mainRoad = useMemo(
    () => ({ lines: data.main_road_lines || NO_LINES, label: data.main_road_label ?? null }),
    [data.main_road_lines, data.main_road_label]
  );

  const summary = data.main_road_summary;
  const printedLat = data.site_adjusted ? String(data.site_adjusted.lat) : data.latitude;
  const printedLng = data.site_adjusted ? String(data.site_adjusted.lng) : data.longitude;

  return (
    <div
      id="route-map-sheet"
      style={{
        width: "297mm",
        height: "210mm",
        padding: "10mm 12mm",
        boxSizing: "border-box",
        background: "#fff",
        boxShadow: "0 0 8px rgba(0,0,0,0.25)",
        margin: "0 auto",
        fontFamily: SHEET_FONT_FAMILY,
        color: "#000",
      }}
    >
      {/* Frame: left 71 % (maps), right 29 % (customer block, sketch, signature) */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "71fr 29fr",
          width: "100%",
          height: "100%",
          border: "0.3mm solid #000",
          boxSizing: "border-box",
        }}
      >
        {/* LEFT COLUMN: satellite view and photos on top, location plan below */}
        <div style={{ display: "grid", gridTemplateRows: "38fr 62fr", minWidth: 0, minHeight: 0, borderRight: "0.3mm solid #000" }}>
          <div style={{ display: "grid", gridTemplateColumns: "66fr 34fr", minWidth: 0, minHeight: 0, borderBottom: "0.3mm solid #000" }}>
            <div style={cell()}>
              <LeafletMap
                site={site}
                tile="satellite"
                defaultZoom={DEFAULT_MAP_ZOOM}
                initialView={data.satellite_view}
                markerKind="pin"
                interactive={false}
              />
            </div>
            <div style={cell({ borderLeft: "0.3mm solid #000" })}>
              <PhotoPanel photos={photos} />
            </div>
          </div>

          <div style={cell()}>
            <LeafletMap
              site={site}
              tile="street"
              base={base}
              mapStyle={data.map_style || "lines"}
              defaultZoom={DEFAULT_MAP_ZOOM}
              initialView={data.route_view}
              markerKind="none"
              interactive={false}
              plot={{ ring: plotRing, label: "PROPOSED SITE", boundaries: data.boundaries }}
              landmarks={{ items: landmarkShapes, adding: false, onAdd: () => {} }}
              mainRoad={mainRoad}
              texts={{ items: data.map_texts || NO_TEXTS, adding: false, onAdd: () => {} }}
              lines={{ items: data.manual_lines || NO_LINES }}
              onTopoFailed={() => setBase("tiles")}
              route={{ points: data.route_points || [], drawing: false, onAddPoint: () => {} }}
            />

            {/* Coordinates and main road */}
            <div style={{ position: "absolute", top: "2mm", left: "3mm", zIndex: 1200, pointerEvents: "none", maxWidth: "44%" }}>
              <div style={{ background: "rgba(255,255,255,0.9)", padding: "0.5mm 2mm", fontWeight: 700, fontSize: SHEET_FONT.title, color: CYAN, display: "inline-block" }}>
                LAT &amp; LONG : {formatCoordinate(printedLat)}, {formatCoordinate(printedLng)}
              </div>
              {summary && (
                <div style={{ marginTop: "1mm", background: "rgba(255,255,255,0.9)", padding: "0.5mm 2mm", fontWeight: 700, fontSize: SHEET_FONT.note, display: "inline-block", lineHeight: 1.25 }}>
                  {mainRoadText(summary)}
                </div>
              )}
            </div>

            {/* Khasra / cadastral map */}
            {insetImage && (
              <img
                src={insetImage}
                alt="Khasra map"
                style={{ position: "absolute", top: "2mm", left: "46%", width: "auto", height: "auto", maxWidth: "27%", maxHeight: "34%", background: "#fff", border: "0.3mm solid #000", zIndex: 1100, pointerEvents: "none" }}
              />
            )}

            {/* North symbol (maps have north at the top, like a normal map) */}
            <div style={{ position: "absolute", right: "3mm", top: "2mm", zIndex: 1200, pointerEvents: "none" }}>
              <NorthArrow color={CYAN} />
            </div>

            {/* Disclaimer */}
            <div style={{ position: "absolute", left: "2mm", bottom: "1.5mm", zIndex: 1200, maxWidth: "62%", background: "rgba(255,255,255,0.9)", padding: "0.3mm 1mm", fontWeight: 700, fontSize: SHEET_FONT.fine, lineHeight: 1.25, pointerEvents: "none" }}>
              {DISCLAIMER_TEXT}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN */}
        <div style={{ display: "grid", gridTemplateRows: "34.5fr 4fr 44fr 17.5fr", minWidth: 0, minHeight: 0 }}>
          <div style={cell({ padding: "3mm 3mm 2mm", boxSizing: "border-box" })}>
            <div style={{ color: CYAN, fontWeight: 700, fontSize: SHEET_FONT.title, textAlign: "center", lineHeight: 1.15, marginBottom: "4mm" }}>
              ROUTE MAP / KEY PLAN / LOCATION PLAN
            </div>
            <div style={{ color: CYAN, fontWeight: 700, fontSize: SHEET_FONT.heading, marginBottom: "1.5mm" }}>CUSTOMER NAME</div>
            <div style={{ fontWeight: 700, fontSize: SHEET_FONT.heading, textTransform: "uppercase", lineHeight: 1.25, marginBottom: "3.5mm" }}>
              {data.customer_name}
            </div>
            <div style={{ color: CYAN, fontWeight: 700, fontSize: SHEET_FONT.heading, marginBottom: "1.5mm" }}>PROPERTY ADDRESS :</div>
            <div style={{ fontWeight: 700, fontSize: SHEET_FONT.heading, textTransform: "uppercase", lineHeight: 1.25 }}>
              {data.property_address}
            </div>
          </div>

          <div style={{ borderTop: "0.3mm solid #000", borderBottom: "0.3mm solid #000", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 3mm", fontWeight: 700, fontSize: SHEET_FONT.row, textTransform: "uppercase", minHeight: 0 }}>
            <span>PLOT AREA</span>
            <span>{data.plot_area} SQ. FT</span>
          </div>

          <div style={cell({ padding: "1mm" })}>
            <PlotSketch boundaries={data.boundaries} dims={sideDims} />
          </div>

          <div style={cell({ borderTop: "0.3mm solid #000", padding: "2.5mm 3mm", boxSizing: "border-box", fontSize: SHEET_FONT.row, lineHeight: 1.3 })}>
            <div>Digitally signed by {SIGNATORY_NAME}</div>
            <div>Date: {formatSignatureDate(data.generated_at)}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
