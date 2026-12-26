"use client";

import React, { useState } from "react";
import { lShapeFromDims } from "../../construction-plan/engine/plotShapeFit";
import DimInput from "../../construction-plan/components/DimInput";

/**
 * L-SHAPE blueprint — same editor as the construction plan: the shape follows the chosen
 * L-SHAPE TYPE, the road / front side is always at the bottom and every side (A-F) is edited
 * right on the drawing. Scroll / pinch zooms.
 */
export default function LShapeBlueprint({
  plotShape,
  plotDimensions,
  updateDimensionPart,
}: {
  plotShape: string;
  plotDimensions: any;
  updateDimensionPart: (side: any, field: "ft" | "in", val: number) => void;
}) {
  const [blueprintZoom, setBlueprintZoom] = useState(1);
  return (
    <div className="border border-black bg-[#090d16] text-white p-2 flex flex-col items-center">
      <div className="text-[10px] font-bold text-cyan-400 mb-1 text-center">
        EDIT DIMENSIONS DIRECTLY ON THE DRAWING (SCROLL OR PINCH TO ZOOM)
      </div>
      <div
        className="relative bg-[#05070b] border border-cyan-900/50 w-full min-h-[300px] flex items-center justify-center shadow-inner my-1 select-none overflow-hidden touch-none"
        onWheel={(e) => {
          e.stopPropagation();
          const zoomDelta = e.deltaY < 0 ? 0.15 : -0.15;
          setBlueprintZoom((z) => Math.min(Math.max(z + zoomDelta, 0.5), 3.0));
        }}
      >
        <div
          className="relative w-full h-full flex items-center justify-center transition-transform duration-75"
          style={{ transform: `scale(${blueprintZoom})`, transformOrigin: "center center" }}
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
  );
}
