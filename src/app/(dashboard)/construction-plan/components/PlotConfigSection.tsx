"use client";

import React from "react";
import { PlotDimensions, PlotShape } from "../engine/planningTypes";
import { lShapeFromDims } from "../engine/plotShapeFit";
import DimInput from "./DimInput";

interface PlotConfigSectionProps {
  measurementUnit: "FEET" | "METERS";
  setMeasurementUnit: (val: "FEET" | "METERS") => void;
  roadFacingOption: string;
  setRoadFacingOption: (val: string) => void;

  // Parking side (for 2+ road plots)
  parkingSide?: string;
  setParkingSide?: (val: string) => void;
  parkingSideOptions?: string[];

  plotShape: PlotShape | "IRREGULAR" | "L-SHAPE" | "";
  setPlotShape: (val: PlotShape | "IRREGULAR" | "L-SHAPE" | "") => void;
  plotArea: number;
  coverageType: string;
  setCoverageType: (val: string) => void;
  setTempSelectedFloors: (val: string[]) => void;
  selectedFloors: string[];
  setIsFloorModalOpen: (val: boolean) => void;
  setIsCadModalOpen: (val: boolean) => void;
  dimensionHistory: PlotDimensions[];
  handleUndo: () => void;
  handleResetDimensions: () => void;
  blueprintZoom: number;
  setBlueprintZoom: React.Dispatch<React.SetStateAction<number>>;
  isMultiDimShape: boolean;
  lShapeMetrics: any;
  plotDimensions: PlotDimensions;
  updateDimensionPart: (side: keyof PlotDimensions, field: "ft" | "in", val: number) => void;
  dimDetails: Record<string, { ft: number; in: number }>;
  setbackInputs: { front: number; rear: number; left: number; right: number };
  setSetbackInputs: React.Dispatch<React.SetStateAction<{ front: number; rear: number; left: number; right: number }>>;
  boundaryNorth: string;
  setBoundaryNorth: (val: string) => void;
  boundarySouth: string;
  setBoundarySouth: (val: string) => void;
  boundaryEast: string;
  setBoundaryEast: (val: string) => void;
  boundaryWest: string;
  setBoundaryWest: (val: string) => void;
  ROAD_FACING_OPTIONS: readonly string[];
  PLOT_SHAPES: readonly string[];
  calculatedNetArea?: number;
}

// Helper to hide 0 and show empty string
const safeValue = (val: number | undefined) => (val === 0 || val === undefined ? "" : val);

export default function PlotConfigSection({
  measurementUnit,
  setMeasurementUnit,
  roadFacingOption,
  setRoadFacingOption,
  parkingSide,
  setParkingSide,
  parkingSideOptions,
  plotShape,
  setPlotShape,
  plotArea,
  coverageType,
  setCoverageType,
  setTempSelectedFloors,
  selectedFloors,
  setIsFloorModalOpen,
  setIsCadModalOpen, // kept for interface compatibility
  dimensionHistory,
  handleUndo,
  handleResetDimensions,
  blueprintZoom,
  setBlueprintZoom,
  isMultiDimShape,
  lShapeMetrics,
  plotDimensions,
  updateDimensionPart,
  dimDetails,
  setbackInputs,
  setSetbackInputs,
  boundaryNorth,
  setBoundaryNorth,
  boundarySouth,
  setBoundarySouth,
  boundaryEast,
  setBoundaryEast,
  boundaryWest,
  setBoundaryWest,
  ROAD_FACING_OPTIONS,
  PLOT_SHAPES,
  calculatedNetArea = 0,
}: PlotConfigSectionProps) {
  const isRoadSelected = Boolean(roadFacingOption && roadFacingOption.trim() !== "");
  const isShapeSelected = isRoadSelected && Boolean(plotShape && plotShape.trim() !== "");
  const areDimensionsFilled = isShapeSelected && plotArea > 0;
  const areDetailsCompleted = areDimensionsFilled && Boolean(coverageType);

  const isMultiRoadPlot =
    roadFacingOption.includes("CORNER") ||
    roadFacingOption.includes("2 SIDE") ||
    roadFacingOption.includes("3 SIDE") ||
    roadFacingOption.includes("4 SIDE");

  const isRectangle = (plotShape as string).toUpperCase() === "RECTANGLE";

  const onResetClick = () => {
    const confirmed = window.confirm("Are you sure you want to reset?");
    if (confirmed) {
      handleResetDimensions();
      updateDimensionPart("A", "ft", 0);
      updateDimensionPart("B", "ft", 0);
      updateDimensionPart("C", "ft", 0);
      updateDimensionPart("D", "ft", 0);
    }
  };

  return (
    <div className="border border-black mb-4 bg-white shadow-sm md:shadow-none">
      <div className="bg-slate-900 text-white p-3 md:p-2 font-black text-base md:text-xl flex flex-col sm:flex-row justify-between items-center px-4 gap-2">
        <div className="hidden md:flex gap-2 invisible opacity-0 pointer-events-none">
          <button type="button" className="px-3 py-1 text-xs">UNDO</button>
          <button type="button" className="px-3 py-1 text-xs">RESET</button>
        </div>
        
        <span className="text-center flex-1 tracking-tight">PLOT GEOMETRY & CAD SETUP</span>

        <div className="flex gap-2 w-full sm:w-auto justify-end">
          <button
            type="button"
            onClick={handleUndo}
            disabled={!areDimensionsFilled || dimensionHistory.length === 0}
            className="bg-yellow-500 text-black px-3 py-1.5 md:py-1 text-xs font-black rounded hover:bg-yellow-400 disabled:opacity-40 cursor-pointer flex-1 sm:flex-initial text-center"
          >
            ↩ UNDO
          </button>
          <button
            type="button"
            onClick={onResetClick}
            disabled={!areDimensionsFilled}
            className="bg-red-600 text-white px-3 py-1.5 md:py-1 text-xs font-black rounded hover:bg-red-700 disabled:opacity-40 cursor-pointer flex-1 sm:flex-initial text-center"
          >
            🔄 RESET
          </button>
        </div>
      </div>

      {/* Responsive Grid System: Stacked on mobile (grid-cols-1), 12 columns on desktop (md:grid-cols-12) */}
      <div className="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-black">
        
        {/* 1. PLOT & COVERAGE */}
        <div className="col-span-12 md:col-span-3 p-4 md:p-3 space-y-4 md:space-y-3">
          <div className="font-black text-sm bg-gray-200 p-1.5 md:p-1 text-center border border-black">1. PLOT & COVERAGE</div>
          
          <div>
            <label className="font-bold text-[12pt] md:text-[11pt] block mb-1">UNIT</label>
            <select
              value={measurementUnit}
              onChange={(e) => setMeasurementUnit(e.target.value as any)}
              className="w-full border border-black p-2.5 md:p-2 text-sm font-bold bg-white cursor-pointer"
            >
              <option value="FEET">FEET</option>
              <option value="METERS">METERS</option>
            </select>
          </div>

          <div>
            <label className="font-bold text-[12pt] md:text-[11pt] block mb-1">ROAD / FRONT SIDE <span className="text-red-600">*</span></label>
            <select
              value={roadFacingOption}
              onChange={(event) => setRoadFacingOption(event.target.value)}
              className="w-full border border-black p-2.5 md:p-2 text-sm font-bold bg-yellow-50 focus:bg-white cursor-pointer"
            >
              <option value="">-- SELECT ROAD SIDE FIRST --</option>
              {ROAD_FACING_OPTIONS.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </div>

          {/* Parking side dropdown — for 2+ road plots */}
          {isMultiRoadPlot && parkingSideOptions && parkingSideOptions.length > 0 && (
            <div>
              <label className="font-bold text-[12pt] md:text-[11pt] block mb-1">
                PARKING SIDE <span className="text-amber-600">*</span>
              </label>
              <select
                value={parkingSide || "SOUTH"}
                onChange={(event) => setParkingSide?.(event.target.value)}
                className="w-full border border-black p-2.5 md:p-2 text-sm font-bold bg-amber-50 focus:bg-white cursor-pointer"
              >
                {parkingSideOptions.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
              <div className="text-[11px] md:text-[10px] text-gray-500 font-bold mt-1">
                Main road ke alawa, dusri road par parking choose karo.
              </div>
            </div>
          )}

          <div>
            <label className="font-bold text-[12pt] md:text-[11pt] block mb-1">PLOT SHAPE</label>
            <select
              value={plotShape}
              disabled={!isRoadSelected}
              onChange={(event) => setPlotShape(event.target.value as any)}
              className="w-full border border-black p-2.5 md:p-2 text-sm font-bold bg-white disabled:bg-gray-100 disabled:text-gray-400 cursor-pointer"
            >
              <option value="">-- CHOOSE ONE SHAPE --</option>
              {PLOT_SHAPES.map((shape) => (
                <option key={shape} value={shape}>{shape}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="font-bold text-[12pt] md:text-[11pt] block mb-1">PLOT AREA</label>
            <div className={`border border-black p-2.5 md:p-2 text-center font-black text-base ${isShapeSelected ? "bg-gray-100 text-black" : "bg-gray-200 text-gray-400"}`}>
              {isShapeSelected ? `${plotArea.toFixed(2)} SQ.${measurementUnit === "FEET" ? "FT" : "M"}` : "---"}
            </div>
          </div>

          <div>
            <label className="font-bold text-[12pt] md:text-[11pt] block mb-1">GROUND COVERAGE</label>
            <select
              value={coverageType}
              disabled={!isShapeSelected}
              onChange={(event) => setCoverageType(event.target.value)}
              className="w-full border border-black p-2.5 md:p-2 text-sm font-bold bg-white disabled:bg-gray-100 disabled:text-gray-400 mb-2 cursor-pointer"
            >
              <option value="100_PERCENT">100% — FULL (DEFAULT)</option>
              <option value="AS_PER_NORMS">AS PER NORMS</option>
              <option value="CUSTOM_PERCENT">CUSTOM %</option>
            </select>
          </div>

          <div>
            <label className="font-bold text-[12pt] md:text-[11pt] block mb-1">SELECT FLOORS</label>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!areDetailsCompleted}
                onClick={() => {
                  setTempSelectedFloors(selectedFloors);
                  setIsFloorModalOpen(true);
                }}
                className="w-full border border-black bg-gray-100 p-2.5 md:p-2 text-xs font-bold hover:bg-gray-200 disabled:opacity-40 transition cursor-pointer"
              >
                FLOORS ({selectedFloors.length})
              </button>
            </div>
          </div>
        </div>

        {/* 2. DIMENSIONS / CAD */}
        <div className={`col-span-12 ${isMultiDimShape ? "md:col-span-5" : "md:col-span-3"} p-4 md:p-3 flex flex-col justify-between space-y-4 md:space-y-3`}>
          <div className="bg-gray-200 border border-black p-1.5 md:p-1 text-center font-black text-sm flex justify-center items-center px-2">
            <span>{isMultiDimShape ? "2. SIDES & EDIT DIMENSIONS" : "2. DIMENSIONS"}</span>
            {!isShapeSelected && <span className="text-red-600 text-[10px] ml-2">(Locked)</span>}
          </div>

          {!isShapeSelected ? (
            <div className="flex-1 flex items-center justify-center bg-gray-50 border border-dashed border-gray-400 p-8 md:p-6 text-center text-gray-500 font-bold text-sm min-h-[220px]">
              🔒 Select Road & Plot Shape first to unlock dimensions.
            </div>
          ) : isMultiDimShape ? (
            <div className="border border-black bg-[#090d16] text-white p-2 flex-1 flex flex-col items-center justify-between">
              <div className="text-[10px] font-bold text-cyan-400 mb-1 text-center">EDIT DIMENSIONS DIRECTLY ON CAD (SCROLL OR PINCH TO ZOOM)</div>
              
              <div 
                className="relative bg-[#05070b] border border-cyan-900/50 w-full flex-1 min-h-[300px] flex items-center justify-center shadow-inner my-1 select-none overflow-hidden touch-none"
                onWheel={(e) => {
                  e.stopPropagation();
                  const zoomDelta = e.deltaY < 0 ? 0.15 : -0.15;
                  setBlueprintZoom((z) => Math.min(Math.max(z + zoomDelta, 0.5), 3.0));
                }}
              >
                <div 
                  className="relative w-full h-full flex items-center justify-center transition-transform duration-75"
                  style={{ transform: `scale(${blueprintZoom})`, transformOrigin: 'center center' }}
                >
                  <div className="relative flex items-center justify-center" style={{ width: 300, height: 240 }}>
                    {(() => {
                      // v32: L blueprint = plan jaisa hi shape (type ke hisaab se flip), road (front) hamesha neeche, dimensions ke hisaab se proportional
                      const nz = (v: any) => Number(v) || 0;
                      const A0 = nz(plotDimensions.A), D0 = nz(plotDimensions.D) || nz(plotDimensions.C);
                      const sample = !(A0 > 1 && D0 > 1);
                      const dims: any = sample ? { A: 30, D: 45, E: 12, F: 20 } : { A: A0, B: nz(plotDimensions.B), C: nz(plotDimensions.C), D: nz(plotDimensions.D), E: nz((plotDimensions as any).E), F: nz((plotDimensions as any).F) };
                      const g = lShapeFromDims(dims, String(plotShape));
                      if (!g) return null;
                      const VBW = 300, VBH = 240, PAD = 56;
                      const sc = Math.min((VBW - 2 * PAD) / g.W, (VBH - 2 * PAD) / g.H);
                      const ox = (VBW - g.W * sc) / 2, oy = (VBH - g.H * sc) / 2;
                      const tt = String(plotShape).toUpperCase();
                      const flipX = tt.includes("TYPE 1") || tt.includes("TYPE 3"), flipY = tt.includes("TYPE 1") || tt.includes("TYPE 2");
                      const Wf = g.W, Hf = g.H, nw = g.notchW, nh = g.notchH;
                      const base: Array<[number, number]> = [[0, Hf], [Wf, Hf], [Wf, nh], [Wf - nw, nh], [Wf - nw, 0], [0, 0]];
                      const P = base.map(([x, y]) => ({ x: ox + (flipX ? Wf - x : x) * sc, y: oy + (flipY ? Hf - y : y) * sc }));
                      const pts = P.map((q) => q.x.toFixed(1) + "," + q.y.toFixed(1)).join(" ");
                      const inside = (x: number, y: number) => { let c = false; for (let a = 0, b = P.length - 1; a < P.length; b = a++) { if ((P[a].y > y) !== (P[b].y > y) && x < ((P[b].x - P[a].x) * (y - P[a].y)) / (P[b].y - P[a].y) + P[a].x) c = !c; } return c; };
                      const edgeIdx: Record<string, [number, number]> = { A: [0, 1], B: [1, 2], E: [2, 3], F: [3, 4], C: [4, 5], D: [5, 0] };
                      const labelPos = (k: string) => {
                        const [i1, i2] = edgeIdx[k];
                        const mx = (P[i1].x + P[i2].x) / 2, my = (P[i1].y + P[i2].y) / 2;
                        const dx = P[i2].x - P[i1].x, dy = P[i2].y - P[i1].y, len = Math.hypot(dx, dy) || 1;
                        let nx = -dy / len, ny = dx / len;
                        if (inside(mx + nx * 3, my + ny * 3)) { nx = -nx; ny = -ny; }
                        const off = k === "E" || k === "F" ? 26 : 22;
                        return { x: Math.max(34, Math.min(VBW - 34, mx + nx * off)), y: Math.max(14, Math.min(VBH - 14, my + ny * off)) };
                      };
                      // road = polygon ki sabse neeche wali edge(s)
                      const maxY = Math.max(...P.map((q) => q.y));
                      const roadEdges: Array<[typeof P[0], typeof P[0]]> = [];
                      for (let a = 0; a < P.length; a++) { const q1 = P[a], q2 = P[(a + 1) % P.length]; if (Math.abs(q1.y - maxY) < 0.5 && Math.abs(q2.y - maxY) < 0.5) roadEdges.push([q1, q2]); }
                      const roadMidX = roadEdges.length ? roadEdges.reduce((acc, [q1, q2]) => acc + (q1.x + q2.x) / 2, 0) / roadEdges.length : VBW / 2;
                      const keys: Array<{ k: string; col: string; txt: string }> = [
                        { k: "A", col: "yellow", txt: "A" }, { k: "B", col: "yellow", txt: "B" }, { k: "C", col: "yellow", txt: "C" },
                        { k: "D", col: "yellow", txt: "D" }, { k: "E", col: "cyan", txt: "E" }, { k: "F", col: "cyan", txt: "F" },
                      ];
                      return (
                        <>
                          <svg width={VBW} height={VBH} viewBox={`0 0 ${VBW} ${VBH}`} className="absolute inset-0 overflow-visible">
                            <defs>
                              <pattern id="hatch-pattern-box" width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
                                <line x1="0" y1="0" x2="0" y2="8" stroke="#00ffff" strokeWidth="0.8" strokeOpacity="0.5" />
                              </pattern>
                              <clipPath id="lshape-clip"><polygon points={pts} /></clipPath>
                            </defs>
                            <rect width={VBW} height={VBH} fill="url(#hatch-pattern-box)" clipPath="url(#lshape-clip)" />
                            <polygon points={pts} fill="none" stroke="#00ffff" strokeWidth="2.5" strokeLinejoin="round" />
                            {roadEdges.map(([q1, q2], idx) => (<line key={idx} x1={q1.x} y1={q1.y + 5} x2={q2.x} y2={q2.y + 5} stroke="#9ca3af" strokeWidth="5" strokeDasharray="10 5" />))}
                            <text x={roadMidX} y={maxY + 22} textAnchor="middle" fontSize="9" fontWeight="800" fill="#9ca3af">▼ ROAD / FRONT</text>
                            {sample && <text x={VBW / 2} y={12} textAnchor="middle" fontSize="8" fill="#64748b">(sample shape - the real shape appears as soon as you enter the dimensions)</text>}
                          </svg>
                          {keys.map(({ k, col, txt }) => {
                            const pos = labelPos(k);
                            const border = col === "yellow" ? "border-yellow-400" : "border-cyan-400";
                            const tcol = col === "yellow" ? "text-yellow-400" : "text-cyan-300";
                            return (
                              <div key={k} className={`absolute flex items-center bg-black/95 border ${border} px-1 py-0.5 rounded shadow z-30`} style={{ left: pos.x, top: pos.y, transform: "translate(-50%, -50%)" }}>
                                <span className={`text-[10px] font-bold ${tcol} mr-0.5`}>{txt}:</span>
                                <DimInput ariaLabel={`Side ${k}`} value={(plotDimensions as any)[k]} onCommit={(v) => updateDimensionPart(k as any, "ft", v)}
                                  className="w-11 text-center text-[11px] font-black bg-white text-black rounded border border-gray-400 focus:outline-none focus:ring-2 focus:ring-cyan-400" />
                              </div>
                            );
                          })}
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3 bg-gray-50 p-3 border border-black flex-1 overflow-y-auto">
              {[
                { key: "A", label: "SIDE A", sub: "MAIN FRONT WIDTH (ROAD SIDE)" },
                ...(isRectangle ? [] : [{ key: "B", label: "SIDE B", sub: "REAR WIDTH" }]),
                { key: "C", label: "SIDE C", sub: "RIGHT DEPTH" },
                ...(isRectangle ? [] : [{ key: "D", label: "SIDE D", sub: "LEFT DEPTH" }]),
              ].map((item) => (
                <div key={item.key} className="border border-black p-2.5 md:p-2 bg-white">
                  <div className="flex justify-between items-center mb-1">
                    <span className="font-black text-xs md:text-xs">{item.label}</span>
                    <span className="text-[10px] text-gray-500 font-bold">{item.sub}</span>
                  </div>

                  {measurementUnit === "FEET" ? (
                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex items-center">
                        <input
                          type="number"
                          min={0}
                          value={safeValue(dimDetails[item.key]?.ft)}
                          onChange={(e) => updateDimensionPart(item.key as any, "ft", Number(e.target.value))}
                          className="w-full border border-black p-2 md:p-1 text-center text-sm font-bold bg-white"
                        />
                        <span className="ml-1 text-xs font-bold">FT</span>
                      </div>
                      <div className="flex items-center">
                        <input
                          type="number"
                          min={0}
                          max={11}
                          value={safeValue(dimDetails[item.key]?.in)}
                          onChange={(e) => updateDimensionPart(item.key as any, "in", Number(e.target.value))}
                          className="w-full border border-black p-2 md:p-1 text-center text-sm font-bold bg-white"
                        />
                        <span className="ml-1 text-xs font-bold">IN</span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={safeValue(plotDimensions[item.key])}
                        onChange={(e) => updateDimensionPart(item.key as any, "ft", Number(e.target.value))}
                        className="w-full border border-black p-2 md:p-1 text-center text-sm font-bold bg-white"
                      />
                      <span className="ml-1 text-xs font-bold">M</span>
                    </div>
                  )}
                </div>
              ))}
              {isRectangle && (
                <div className="p-2.5 md:p-2 bg-blue-50 border border-blue-300 text-[11px] font-bold text-blue-800 text-center">
                  💡 Rectangle mode: Side B & D are automatically synced with A & C. Open CAD view to adjust details if needed.
                </div>
              )}
            </div>
          )}
        </div>

        {/* 3. MOS */}
        <div className={`col-span-12 ${isMultiDimShape ? "md:col-span-1" : "md:col-span-3"} p-4 md:p-3 space-y-4 md:space-y-3 flex flex-col justify-between`}>
          <div className="space-y-3">
            <div className="font-black text-sm bg-gray-200 p-1.5 md:p-1 text-center border border-black">3. MOS</div>
            <div className="grid grid-cols-2 md:grid-cols-1 gap-2 md:gap-3">
              {["front", "rear", "left", "right"].map((key) => (
                <div key={key}>
                  <label className="font-bold text-[10px] md:text-[10pt] uppercase block mb-1">{key}</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    disabled={!isShapeSelected || coverageType === "100_PERCENT"}
                    value={coverageType === "100_PERCENT" ? 0 : safeValue(setbackInputs[key as keyof typeof setbackInputs])}
                    onChange={(event) => setSetbackInputs((prev) => ({ ...prev, [key]: Math.max(0, Number(event.target.value) || 0) }))}
                    className="w-full border border-black p-2 md:p-1.5 text-11xl font-bold text-center disabled:bg-gray-100 bg-white"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="bg-gradient-to-r from-slate-900 to-slate-800 text-white p-3 rounded-lg border border-slate-700 shadow-md text-center mt-3">
            <div className="text-[10px] font-extrabold tracking-wider text-amber-400 uppercase mb-0.5">NET BUILT-UP AREA (GF)</div>
            <div className="text-lg font-black tracking-tight text-cyan-300">
              {areDimensionsFilled ? `${calculatedNetArea.toFixed(2)} SQ.FT` : "---"}
            </div>
          </div>
        </div>

        {/* 4. BOUNDARIES */}
        <div className="col-span-12 md:col-span-3 p-4 md:p-3 space-y-4 md:space-y-3">
          <div className="font-black text-sm bg-gray-200 p-1.5 md:p-1 text-center border border-black">4. BOUNDARIES</div>
          {!areDetailsCompleted ? (
            <div className="h-[220px] md:h-[260px] flex items-center justify-center bg-gray-50 border border-dashed border-gray-400 p-4 text-center text-gray-500 font-bold text-xs">
              🔒 Complete Road, Shape & Dimensions to unlock boundaries.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 gap-3 md:gap-3">
              {[
                { label: "EAST", value: boundaryEast, setter: setBoundaryEast },
                { label: "WEST", value: boundaryWest, setter: setBoundaryWest },
                { label: "NORTH", value: boundaryNorth, setter: setBoundaryNorth },
                { label: "SOUTH", value: boundarySouth, setter: setBoundarySouth },
              ].map((item) => (
                <div key={item.label}>
                  <label className="font-bold text-[10px] md:text-[9pt] block mb-1">{item.label}</label>
                  <textarea
                    rows={2}
                    value={item.value}
                    onChange={(event) => item.setter(event.target.value)}
                    placeholder={`Enter ${item.label.toLowerCase()} boundary...`}
                    className="w-full border border-black p-2 md:p-1.5 text-xs font-bold uppercase bg-white resize-y min-h-[40px] focus:outline-none"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}