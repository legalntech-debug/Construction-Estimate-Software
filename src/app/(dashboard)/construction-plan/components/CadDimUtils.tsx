import React from "react";
import { getDimsVisible } from "./dimVisibility";

// 🎨 LIGHT THEME COLORS
const DIM_COLOR = "#000000";       // Dimension line color (was yellow / #00aaff)
const DIM_TEXT_STROKE = "#ffffff"; // Text outline stroke (was #000000)
const LABEL_BG = "#ffffff";        // Label background (was #000000)
const LABEL_TEXT = "#000000";      // Label text (was #00aaff)

export const formatDim = (valPx: number, scale: number, measurementUnit?: "FEET" | "METERS") => {
  const valFeet = valPx / scale;
  if (measurementUnit === "METERS") {
    return `${(valFeet * 0.3048).toFixed(2)}m`;
  }
  const totalInches = Math.round(valFeet * 12);
  const feet = Math.floor(totalInches / 12);
  const inches = totalInches % 12;
  return `${feet}'-${inches}"`;
};

/** v8: 1-D me text ki jagah chuno: [a0,a1] line par, `blocks` (section cut lines) se bachte hue; text half-width = halfW. Center ke sabse paas ki khali jagah. */
export const clearTextPos = (a0: number, a1: number, blocks: number[], halfW: number, margin = 3): number => {
  const mid = (a0 + a1) / 2;
  const bs = blocks.filter((b) => b > a0 && b < a1).sort((x, y) => x - y);
  if (!bs.length) return mid;
  const pts = [a0, ...bs, a1];
  let best = mid, bestD = Infinity, found = false;
  for (let i = 0; i < pts.length - 1; i++) {
    const lo = pts[i] + (i === 0 ? margin : margin + 1) + halfW, hi = pts[i + 1] - (i === pts.length - 2 ? margin : margin + 1) - halfW;
    if (lo > hi) continue;
    const c = Math.min(Math.max(mid, lo), hi);
    if (Math.abs(c - mid) < bestD) { bestD = Math.abs(c - mid); best = c; found = true; }
  }
  return found ? best : mid;
};

export const renderSideDim = (
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  centerPt: { x: number; y: number },
  scale: number,
  measurementUnit?: "FEET" | "METERS",
  cuts?: Array<{ axis: "VERTICAL" | "HORIZONTAL"; px: number }>
) => {
  if (!getDimsVisible()) return null;
  const L = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  if (L < 1) return null;
  const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x) * (180 / Math.PI);
  const midX = (p1.x + p2.x) / 2;
  const midY = (p1.y + p2.y) / 2;

  let perpX = -(p2.y - p1.y) / L;
  let perpY = (p2.x - p1.x) / L;
  const dx = midX - centerPt.x;
  const dy = midY - centerPt.y;
  if (perpX * dx + perpY * dy < 0) {
    perpX = -perpX;
    perpY = -perpY;
  }

  const dist = 14;
  const overshoot = 3;        // extension line dimension line se thodi bahar (AutoCAD style)
  const gap = 1.5;            // extension line object se thodi door se shuru (AutoCAD "offset from origin")
  const label = formatDim(L, scale, measurementUnit);
  const halfW = label.length * 2.9 + 3;

  // section cut lines jo is dimension line ko kaat-ti hain -> text unse door rakho (A / B marker ke neeche text na chhupe)
  const ux = (p2.x - p1.x) / L, uy = (p2.y - p1.y) / L;
  const blocks: number[] = [];
  for (const c of cuts || []) {
    const t = c.axis === "VERTICAL" ? (Math.abs(ux) > 0.5 ? (c.px - p1.x) / ux : NaN) : (Math.abs(uy) > 0.5 ? (c.px - p1.y) / uy : NaN);
    if (Number.isFinite(t)) blocks.push(t);
  }
  const tPos = clearTextPos(0, L, blocks, halfW);
  const tOff = tPos - L / 2;                      // local x offset (dim line ke midpoint se)

  const ext1_start = { x: p1.x + perpX * gap, y: p1.y + perpY * gap };
  const ext2_start = { x: p2.x + perpX * gap, y: p2.y + perpY * gap };
  const ext1_end = { x: p1.x + perpX * (dist + overshoot), y: p1.y + perpY * (dist + overshoot) };
  const ext2_end = { x: p2.x + perpX * (dist + overshoot), y: p2.y + perpY * (dist + overshoot) };
  const AL = 6.5, AH = 1.15;                      // sharp, patla arrow (length : width ~ 3 : 1) - AutoCAD closed-filled

  return (
    <g shapeRendering="geometricPrecision">
      <line x1={ext1_start.x} y1={ext1_start.y} x2={ext1_end.x} y2={ext1_end.y} stroke={DIM_COLOR} strokeWidth="0.45" vectorEffect="non-scaling-stroke" />
      <line x1={ext2_start.x} y1={ext2_start.y} x2={ext2_end.x} y2={ext2_end.y} stroke={DIM_COLOR} strokeWidth="0.45" vectorEffect="non-scaling-stroke" />

      <g transform={`translate(${midX + perpX * dist}, ${midY + perpY * dist}) rotate(${angle})`}>
        <polygon points={`${-L / 2},0 ${-L / 2 + AL},${-AH} ${-L / 2 + AL},${AH}`} fill={DIM_COLOR} />
        <polygon points={`${L / 2},0 ${L / 2 - AL},${-AH} ${L / 2 - AL},${AH}`} fill={DIM_COLOR} />
        <line x1={-L / 2 + AL - 0.5} y1="0" x2={tOff - halfW} y2="0" stroke={DIM_COLOR} strokeWidth="0.7" vectorEffect="non-scaling-stroke" />
        <line x1={tOff + halfW} y1="0" x2={L / 2 - AL + 0.5} y2="0" stroke={DIM_COLOR} strokeWidth="0.7" vectorEffect="non-scaling-stroke" />
        <text
          x={tOff} y="0.5" textAnchor="middle" dominantBaseline="middle" fill={DIM_COLOR}
          style={{ fontSize: "9px", fontWeight: "bold", fontFamily: "Arial, sans-serif", textRendering: "geometricPrecision", paintOrder: "stroke", stroke: DIM_TEXT_STROKE, strokeWidth: "3.5px", strokeLinejoin: "round" }}
        >
          {label}
        </text>
      </g>
    </g>
  );
};

export const renderTopWidthDim = (startX: number, width: number, yLevel: number, label: string, scale: number) => {
  if (!getDimsVisible()) return null;
  const dimY = yLevel - 2 * scale; 
  return (
    <g>
      <line x1={startX} y1={yLevel} x2={startX} y2={dimY - 4} stroke={DIM_COLOR} strokeWidth="0.4" strokeDasharray="2" />
      <line x1={startX + width} y1={yLevel} x2={startX + width} y2={dimY - 4} stroke={DIM_COLOR} strokeWidth="0.4" strokeDasharray="2" />
      <line x1={startX} y1={dimY} x2={startX + width} y2={dimY} stroke={DIM_COLOR} strokeWidth="0.6" />
      <polygon points={`${startX},${dimY} ${startX + 6},${dimY - 1.1} ${startX + 6},${dimY + 1.1}`} fill={DIM_COLOR} />
      <polygon points={`${startX + width},${dimY} ${startX + width - 6},${dimY - 1.1} ${startX + width - 6},${dimY + 1.1}`} fill={DIM_COLOR} />
      <rect x={startX + width / 2 - 30} y={dimY - 8} width="64" height="16" fill={LABEL_BG} stroke={DIM_COLOR} strokeWidth="0.3" />
      <text x={startX + width / 2} y={dimY} fill={LABEL_TEXT} fontSize="7.5" fontWeight="bold" textAnchor="middle" dominantBaseline="middle">
        {label}
      </text>
    </g>
  );
};

export const renderHeightDim = (
  x: number, 
  yTop: number, 
  yBottom: number, 
  label: string, 
  direction: 'left' | 'right' = 'left', 
  color: string = DIM_COLOR,
  scale: number
) => {
  if (!getDimsVisible()) return null;
  const midY = (yTop + yBottom) / 2;
  const dimX = direction === 'left' ? x - 2 * scale : x + 2 * scale; 
  
  return (
    <g>
      <line x1={x} y1={yTop} x2={dimX + (direction === 'left' ? -2 : 2)} y2={yTop} stroke={color} strokeWidth="0.4" strokeDasharray="2" />
      <line x1={x} y1={yBottom} x2={dimX + (direction === 'left' ? -2 : 2)} y2={yBottom} stroke={color} strokeWidth="0.4" strokeDasharray="2" />
      <line x1={dimX} y1={yTop} x2={dimX} y2={yBottom} stroke={color} strokeWidth="0.6" />
      <polygon points={`${dimX},${yTop} ${dimX - 1.1},${yTop + 6} ${dimX + 1.1},${yTop + 6}`} fill={color} />
      <polygon points={`${dimX},${yBottom} ${dimX - 1.1},${yBottom - 6} ${dimX + 1.1},${yBottom - 6}`} fill={color} />
      
      <g transform={`translate(${dimX}, ${midY}) rotate(-90)`}>
        <text 
          x="0" 
          y="2" 
          textAnchor="middle" 
          dominantBaseline="middle" 
          fill={color} 
          style={{ 
            fontSize: "7.5px", 
            fontWeight: "bold",
            paintOrder: "stroke", 
            stroke: DIM_TEXT_STROKE, 
            strokeWidth: "2.5px"
          }}
        >
          {label}
        </text>
      </g>
    </g>
  );
};

export const renderEarthSymbol = (startX: number, endX: number, y: number, scale: number) => {
  if (startX >= endX) return null;
  const step = 0.6 * scale; 
  const depth = 0.6 * scale; 
  let d = `M ${startX} ${y}`;
  let curX = startX;
  let down = true;
  while (curX < endX) {
    curX += step;
    d += ` L ${curX} ${y + (down ? depth : 0)}`;
    down = !down;
  }
  return <path d={d} stroke={DIM_COLOR} strokeWidth="0.4" fill="none" />;
};