"use client";
// The blocks that the sheet puts on top of the location plan: coordinates with the main road text, the khasra image,
// the north symbol and the disclaimer. The final sheet and the editor of the input page show the same blocks, so the
// editor is a true picture of the print. planKeepOutPx() (engine/helpers.ts) tells the map where they are.
import type { MainRoadSummary } from "../engine/types";
import { CYAN, DISCLAIMER_TEXT, SHEET_FONT } from "../engine/constants";
import { formatCoordinate, mainRoadText } from "../engine/helpers";
import NorthArrow from "./NorthArrow";

interface PlanOverlaysProps {
  latitude: string;
  longitude: string;
  summary?: MainRoadSummary;
  insetImage: string | null;
}

export default function PlanOverlays({ latitude, longitude, summary, insetImage }: PlanOverlaysProps) {
  return (
    <>
      {/* Coordinates and main road */}
      <div style={{ position: "absolute", top: "2mm", left: "3mm", zIndex: 1200, pointerEvents: "none", maxWidth: "44%" }}>
        <div style={{ background: "rgba(255,255,255,0.9)", padding: "0.5mm 2mm", fontWeight: 700, fontSize: SHEET_FONT.title, color: CYAN, display: "inline-block" }}>
          LAT &amp; LONG : {formatCoordinate(latitude)}, {formatCoordinate(longitude)}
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
    </>
  );
}
