"use client";

import React from "react";
import type { PieceInfo, Pt } from "../subdivisionTypes";
import EngineeringPieces from "./EngineeringPieces";
import { DimH, DimV, HALO, INK, Unit, fmtDim } from "./drawingKit";

/* =========================================================
   SUBDIVISION SKETCH
   Stand-alone engineering-style drawing of the plot and its
   pieces. Used for the live preview inside the input form and
   for the small template pictures (variant = "thumb").
========================================================= */

interface SubdivisionSketchProps {
  plotW: number;
  plotD: number;
  pieces: PieceInfo[];
  unit: Unit;
  variant?: "full" | "thumb";
  idPrefix?: string;
  selectedPieceId?: string | null;
  /** Real boundary of an irregular plot (plot coordinates, origin = top-left of the bounding box). */
  outline?: Pt[] | null;
  /** Do not write "NO PIECES YET" (used while only the plot shape is being drawn). */
  hideEmptyNote?: boolean;
}

function outlineIsBox(poly: Pt[], w: number, d: number) {
  if (poly.length !== 4) return false;
  return poly.every((p) => (Math.abs(p.x) < 1e-6 || Math.abs(p.x - w) < 1e-6) && (Math.abs(p.y) < 1e-6 || Math.abs(p.y - d) < 1e-6));
}

export default function SubdivisionSketch({
  plotW,
  plotD,
  pieces,
  unit,
  variant = "full",
  idPrefix = "sdv-sketch",
  selectedPieceId = null,
  outline = null,
  hideEmptyNote = false,
}: SubdivisionSketchProps) {
  const full = variant === "full";
  const W = Math.max(plotW, 1);
  const D = Math.max(plotD, 1);
  const marginL = full ? 54 : 5;
  const marginT = full ? 44 : 5;
  const marginR = full ? 16 : 5;
  const marginB = full ? 16 : 5;
  const s = full ? Math.min(520 / W, 340 / D) : Math.min(80 / W, 54 / D);
  const pw = W * s;
  const ph = D * s;
  const ox = marginL;
  const oy = marginT;
  const vbW = marginL + pw + marginR;
  const vbH = marginT + ph + marginB;
  const irregular = !!outline && outline.length >= 3 && !outlineIsBox(outline, plotW, plotD);
  const outlinePts = irregular ? outline!.map((p) => `${ox + p.x * s},${oy + p.y * s}`).join(" ") : "";

  return (
    <svg
      viewBox={`0 0 ${vbW} ${vbH}`}
      className={full ? "w-full h-auto bg-white border border-black" : "w-full h-auto bg-white"}
      role="img"
      aria-label="Subdivision sketch"
    >
      <rect x={0} y={0} width={vbW} height={vbH} fill="#ffffff" />
      <EngineeringPieces
        pieces={pieces}
        ox={ox}
        oy={oy}
        scale={s}
        unit={unit}
        idPrefix={idPrefix}
        variant={variant}
        selectedPieceId={selectedPieceId}
      />
      {/* Plot boundary (heavy line) */}
      {irregular ? (
        <>
          <rect x={ox} y={oy} width={pw} height={ph} fill="none" stroke={INK} strokeWidth={0.5} strokeDasharray="3 3" opacity={0.45} />
          <polygon points={outlinePts} fill="none" stroke={INK} strokeWidth={full ? 1.8 : 1.2} strokeLinejoin="miter" />
          {full &&
            outline!.map((a, i) => {
              const b = outline![(i + 1) % outline!.length];
              const len = Math.hypot(b.x - a.x, b.y - a.y);
              const lenPx = len * s;
              if (lenPx < 22) return null;
              const mx = ox + ((a.x + b.x) / 2) * s;
              const my = oy + ((a.y + b.y) / 2) * s;
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              // push the text to the outside of the plot
              let nx = dy / len;
              let ny = -dx / len;
              const cxm = outline!.reduce((t, p) => t + p.x, 0) / outline!.length;
              const cym = outline!.reduce((t, p) => t + p.y, 0) / outline!.length;
              if ((ox + cxm * s - mx) * nx + (oy + cym * s - my) * ny > 0) { nx = -nx; ny = -ny; }
              let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
              if (ang > 90 || ang < -90) ang += 180;
              return (
                <text
                  key={`oe${i}`}
                  transform={`translate(${mx + nx * 6},${my + ny * 6}) rotate(${ang})`}
                  textAnchor="middle"
                  dy="0.35em"
                  fontSize={6.5}
                  fontWeight={700}
                  fill={INK}
                  style={HALO}
                >
                  {fmtDim(len, unit)}
                </text>
              );
            })}
        </>
      ) : (
        <rect x={ox} y={oy} width={pw} height={ph} fill="none" stroke={INK} strokeWidth={full ? 1.8 : 1.2} />
      )}
      {full && (
        <>
          <DimH x1={ox} x2={ox + pw} y={oy - 18} text={fmtDim(W, unit)} size={8} />
          <DimV x={ox - 22} y1={oy} y2={oy + ph} text={fmtDim(D, unit)} size={8} textSide="left" />
          {pieces.length === 0 && !hideEmptyNote && (
            <text x={ox + pw / 2} y={oy + ph / 2} textAnchor="middle" fontSize={9} fontWeight={700} fill={INK}>
              NO PIECES YET
            </text>
          )}
        </>
      )}
    </svg>
  );
}
