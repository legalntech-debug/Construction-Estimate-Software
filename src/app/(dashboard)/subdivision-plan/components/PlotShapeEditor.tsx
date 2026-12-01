"use client";

import React, { useMemo, useState } from "react";
import type { Pt } from "../subdivisionTypes";
import { buildPlotOutline, edgeLengths, quadFromSides, selfIntersects } from "../plotOutline";
import SubdivisionSketch from "./SubdivisionSketch";

/* =========================================================
   PLOT SHAPE EDITOR  (IRREGULAR / POLYGON plots)
   Two ways to describe the land:
   1. CORNERS — X (→) and Y (↓) of every corner, going round
      the plot; any number of corners.
   2. FOUR SIDES + DIAGONAL — the usual survey sketch; the
      corners are calculated.
   A live drawing with the length of every side and the area
   is shown while typing.
========================================================= */

interface PlotShapeEditorProps {
  points: Pt[];
  onChange: (pts: Pt[]) => void;
  unit: "FEET" | "METERS";
}

const r2 = (n: number) => Number(n.toFixed(2));

export default function PlotShapeEditor({ points, onChange, unit }: PlotShapeEditorProps) {
  const u = unit === "FEET" ? "ft" : "m";
  const [sides, setSides] = useState({ front: 0, right: 0, rear: 0, left: 0, diag: 0 });
  const [sideError, setSideError] = useState("");

  const outline = useMemo(() => buildPlotOutline({ shape: "POLYGON", A: 0, B: 0, C: 0, D: 0, points }), [points]);
  const lengths = useMemo(() => edgeLengths(points), [points]);
  const crossing = useMemo(() => selfIntersects(points), [points]);

  const setPoint = (i: number, patch: Partial<Pt>) => onChange(points.map((p, k) => (k === i ? { ...p, ...patch } : p)));
  const removePoint = (i: number) => points.length > 3 && onChange(points.filter((_, k) => k !== i));
  const addPoint = (after: number) => {
    const a = points[after];
    const b = points[(after + 1) % points.length];
    const mid = { x: r2((a.x + b.x) / 2), y: r2((a.y + b.y) / 2) };
    const next = [...points];
    next.splice(after + 1, 0, mid);
    onChange(next);
  };
  const reset = () => onChange([{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }]);

  const applySides = () => {
    const pts = quadFromSides(sides.front, sides.right, sides.rear, sides.left, sides.diag);
    if (!pts) {
      setSideError("These sides cannot form a plot — check the diagonal (it must be shorter than the sum of two sides, and longer than their difference).");
      return;
    }
    setSideError("");
    onChange(pts.map((p) => ({ x: r2(p.x), y: r2(p.y) })));
  };

  const sideField = (key: keyof typeof sides, label: string) => (
    <div>
      <label className="font-bold text-[10px] block mb-0.5">{label}</label>
      <input
        type="number"
        min={0}
        step="0.01"
        inputMode="decimal"
        value={sides[key] || ""}
        onChange={(e) => setSides((s) => ({ ...s, [key]: Number(e.target.value) || 0 }))}
        className="w-full border border-black p-1.5 text-center text-sm font-bold"
      />
    </div>
  );

  return (
    <div className="space-y-3 bg-gray-50 p-3 border border-black">
      <div className="text-[11px] font-bold leading-snug">
        Enter the corners going round the plot (clockwise). X = distance to the right, Y = distance downwards, measured in {u} from any starting corner.
        Add as many corners as the plot has.
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm bg-white">
          <thead className="bg-black text-white text-[11px]">
            <tr>
              <th className="border border-black p-1 w-8">#</th>
              <th className="border border-black p-1">X ({u})</th>
              <th className="border border-black p-1">Y ({u})</th>
              <th className="border border-black p-1">SIDE ({u})</th>
              <th className="border border-black p-1 w-16"></th>
            </tr>
          </thead>
          <tbody>
            {points.map((p, i) => (
              <tr key={i}>
                <td className="border border-black p-1 text-center font-black">{i + 1}</td>
                <td className="border border-black p-0.5">
                  <input
                    type="number"
                    step="0.01"
                    inputMode="decimal"
                    value={Number.isFinite(p.x) ? p.x : ""}
                    onChange={(e) => setPoint(i, { x: Number(e.target.value) || 0 })}
                    className="w-full p-1 text-center text-sm font-bold focus:outline-none focus:bg-gray-100"
                  />
                </td>
                <td className="border border-black p-0.5">
                  <input
                    type="number"
                    step="0.01"
                    inputMode="decimal"
                    value={Number.isFinite(p.y) ? p.y : ""}
                    onChange={(e) => setPoint(i, { y: Number(e.target.value) || 0 })}
                    className="w-full p-1 text-center text-sm font-bold focus:outline-none focus:bg-gray-100"
                  />
                </td>
                <td className="border border-black p-1 text-center text-xs font-bold">
                  {i + 1}→{((i + 1) % points.length) + 1}: {lengths[i]?.toFixed(2)}
                </td>
                <td className="border border-black p-0.5 text-center whitespace-nowrap">
                  <button type="button" title="Add a corner after this one" onClick={() => addPoint(i)} className="border border-black px-1.5 py-0.5 text-xs font-black bg-white hover:bg-black hover:text-white cursor-pointer">+</button>
                  <button type="button" title="Remove this corner" onClick={() => removePoint(i)} disabled={points.length <= 3} className="ml-1 border border-black px-1.5 py-0.5 text-xs font-black bg-white hover:bg-black hover:text-white disabled:opacity-30 cursor-pointer">✕</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => addPoint(points.length - 1)} className="border-2 border-black bg-white hover:bg-black hover:text-white px-3 py-1 text-xs font-black cursor-pointer">+ ADD CORNER</button>
        <button type="button" onClick={reset} className="border-2 border-black bg-white hover:bg-black hover:text-white px-3 py-1 text-xs font-black cursor-pointer">↺ RESET TO RECTANGLE</button>
      </div>

      <details className="border border-black bg-white">
        <summary className="cursor-pointer p-2 text-xs font-black">4 SIDES + DIAGONAL → CALCULATE THE CORNERS</summary>
        <div className="p-2 space-y-2">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {sideField("front", `FRONT (${u})`)}
            {sideField("right", `RIGHT (${u})`)}
            {sideField("rear", `REAR (${u})`)}
            {sideField("left", `LEFT (${u})`)}
            {sideField("diag", `DIAGONAL (${u})`)}
          </div>
          <div className="text-[10px] font-bold text-gray-600">
            Diagonal = from the front-left corner to the rear-right corner. Front is the bottom side of the drawing.
          </div>
          {sideError && <div className="text-[11px] font-bold text-red-700">⚠ {sideError}</div>}
          <button type="button" onClick={applySides} className="border-2 border-black bg-black text-white hover:bg-white hover:text-black px-3 py-1.5 text-xs font-black cursor-pointer">
            ⚙ CALCULATE CORNERS
          </button>
        </div>
      </details>

      {crossing && (
        <div className="border-2 border-red-600 bg-red-50 text-red-700 text-[11px] font-bold p-2">
          ⚠ Two sides cross each other (bow-tie). Fix the corner order — go round the plot one way, without crossing.
        </div>
      )}

      {outline && !crossing && (
        <div className="border border-black bg-white p-2">
          <div className="text-[11px] font-black mb-1">
            PLOT SHAPE — {outline.width.toFixed(2)} × {outline.depth.toFixed(2)} {u} (box) · AREA {outline.area.toFixed(2)} sq.{u}
          </div>
          <SubdivisionSketch plotW={outline.width} plotD={outline.depth} pieces={[]} unit={unit} outline={outline.polygon} idPrefix="shape-edit" hideEmptyNote />
        </div>
      )}
    </div>
  );
}
