"use client";

import React from "react";
import PlotPolygonRenderer from "../../construction-plan/components/PlotPolygonRenderer";
import BoundaryLabels from "../../construction-plan/components/BoundaryLabels";
import RoadRenderer from "../../construction-plan/components/RoadRenderer";
import { PlotDimensions } from "../../construction-plan/engine/planningTypes";
import type { PieceInfo, Pt } from "../subdivisionTypes";
import EngineeringPieces from "./EngineeringPieces";
import { HALO, INK, fmtDim } from "./drawingKit";

interface SubdivisionCanvasProps {
  plotDimensions: PlotDimensions;
  roadFacingOption: string;
  boundaries: { north: string; south: string; east: string; west: string };
  measurementUnit: "FEET" | "METERS";
  roadWidthNorth?: number;
  roadWidthSouth?: number;
  roadWidthEast?: number;
  roadWidthWest?: number;
  pieces?: PieceInfo[];
  selectedPieceId?: string | null;
  onPieceClick?: (id: string) => void;
  scale?: number;
  /**
   * Real boundary of an irregular plot (L-shape, trapezoid, free polygon): polygon in plot units with
   * its bounding box starting at (0,0). A plain rectangle can leave this out.
   */
  outline?: { polygon: Pt[]; width: number; depth: number; isRect?: boolean } | null;
}

/* =========================================================
   SUBDIVISION CANVAS — engineering-style drawing
   Plot outline, boundary dimension chain, roads and compass come
   from the construction-plan renderers. The subdivision pieces are
   drawn by <EngineeringPieces />: black line work, hatched open
   land / roads, dimension lines and an area on every plot.
========================================================= */
export default function SubdivisionCanvas({
  plotDimensions,
  roadFacingOption,
  boundaries,
  measurementUnit,
  roadWidthNorth = 15,
  roadWidthSouth = 15,
  roadWidthEast = 15,
  roadWidthWest = 15,
  pieces = [],
  selectedPieceId = null,
  onPieceClick,
  scale = 5.5,
  outline = null,
}: SubdivisionCanvasProps) {
  const irregular = !!outline && !outline.isRect && outline.polygon.length >= 3;
  // For irregular land the drawing is built on the bounding box; the outline polygon is drawn on top.
  const dimA = irregular ? outline!.width : Number(plotDimensions.A) || 20;
  const dimB = irregular ? outline!.width : Number(plotDimensions.B) || dimA;
  const dimC = irregular ? outline!.depth : Number(plotDimensions.C) || 50;
  const dimD = irregular ? outline!.depth : Number(plotDimensions.D) || dimC;

  const bottomWidth = dimA * scale;
  const topWidth = dimB * scale;
  const heightLeft = dimC * scale;
  const heightRight = dimD * scale;

  const pBottomLeft = { x: -bottomWidth / 2, y: heightLeft / 2 };
  const pBottomRight = { x: bottomWidth / 2, y: heightLeft / 2 };
  const pTopLeft = { x: -topWidth / 2, y: -heightLeft / 2 };
  const pTopRight = { x: topWidth / 2, y: -heightRight / 2 };

  const correctedPoints = [pTopLeft, pTopRight, pBottomRight, pBottomLeft];

  const xs = correctedPoints.map((p) => p.x);
  const ys = correctedPoints.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  const roadOptUpper = (roadFacingOption || "").toUpperCase();
  const activeNorth = roadOptUpper.includes("NORTH") || roadOptUpper.includes("ALL") || roadOptUpper.includes("CORNER");
  const activeSouth = roadOptUpper.includes("SOUTH") || roadOptUpper.includes("ALL");
  const activeEast = roadOptUpper.includes("EAST") || roadOptUpper.includes("ALL") || roadOptUpper.includes("CORNER");
  const activeWest = roadOptUpper.includes("WEST") || roadOptUpper.includes("ALL");


  return (
    <g>
      {/* 1. Plot outline */}
      <PlotPolygonRenderer
        plotPolygon={
          irregular
            ? outline!.polygon.map((p) => ({ x: pTopLeft.x + p.x * scale, y: pTopLeft.y + p.y * scale }))
            : correctedPoints
        }
        proposedSitePolygon={[]}
        cadZoom={1}
        isSelected={false}
        handlePolygonClick={() => {}}
      />

      {/* 2. Subdivision pieces */}
      <EngineeringPieces
        pieces={pieces}
        ox={pTopLeft.x}
        oy={pTopLeft.y}
        scale={scale}
        unit={measurementUnit}
        selectedPieceId={selectedPieceId}
        onPieceClick={onPieceClick}
        idPrefix="sdv-main"
      />

      {/* 3. Dimension chain (outside the plot) */}
      <BoundaryLabels
        topBoundary={boundaries.north}
        bottomBoundary={boundaries.south}
        leftBoundary={boundaries.west}
        rightBoundary={boundaries.east}
        dimA={dimA}
        dimB={dimB}
        dimC={dimC}
        dimD={dimD}
        pTopLeft={pTopLeft}
        pTopRight={pTopRight}
        pBottomLeft={pBottomLeft}
        pBottomRight={pBottomRight}
        centerX={centerX}
        centerY={centerY}
        minX={minX}
        maxX={maxX}
        roadFacingOption={roadFacingOption}
        roadWidth={activeSouth ? roadWidthSouth : roadWidthNorth}
        measurementUnit={measurementUnit}
      />

      {/* 3b. Length of every side of an irregular plot */}
      {irregular && (
        <g fontFamily="Arial, Helvetica, sans-serif" pointerEvents="none">
          {outline!.polygon.map((a, i) => {
            const b = outline!.polygon[(i + 1) % outline!.polygon.length];
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            if (len * scale < 26) return null;
            const ax = pTopLeft.x + a.x * scale;
            const ay = pTopLeft.y + a.y * scale;
            const bx = pTopLeft.x + b.x * scale;
            const by = pTopLeft.y + b.y * scale;
            const mx = (ax + bx) / 2;
            const my = (ay + by) / 2;
            const dx = bx - ax;
            const dy = by - ay;
            const lp = Math.hypot(dx, dy);
            let nx = dy / lp;
            let ny = -dx / lp;
            const cx = outline!.polygon.reduce((t, p) => t + p.x, 0) / outline!.polygon.length;
            const cy = outline!.polygon.reduce((t, p) => t + p.y, 0) / outline!.polygon.length;
            if ((pTopLeft.x + cx * scale - mx) * nx + (pTopLeft.y + cy * scale - my) * ny > 0) { nx = -nx; ny = -ny; }
            let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
            if (ang > 90 || ang < -90) ang += 180;
            return (
              <text
                key={`pe${i}`}
                transform={`translate(${mx + nx * 9},${my + ny * 9}) rotate(${ang})`}
                textAnchor="middle"
                dy="0.35em"
                fontSize={7.5}
                fontWeight={800}
                fill={INK}
                style={HALO}
              >
                {fmtDim(len, measurementUnit)}
              </text>
            );
          })}
        </g>
      )}

      {/* 4. Roads + compass */}
      <RoadRenderer
        roadFacingOption={roadFacingOption}
        bottomBoundary={boundaries.south}
        topBoundary={boundaries.north}
        boundaryEast={boundaries.east}
        boundaryWest={boundaries.west}
        pTopLeft={pTopLeft}
        pTopRight={pTopRight}
        pBottomLeft={pBottomLeft}
        pBottomRight={pBottomRight}
        roadWidthNorth={activeNorth ? roadWidthNorth : 0}
        roadWidthSouth={activeSouth ? roadWidthSouth : 0}
        roadWidthEast={activeEast ? roadWidthEast : 0}
        roadWidthWest={activeWest ? roadWidthWest : 0}
      />

      {/* 5. Drawing title (top-left corner of the sheet, clear of roads and dimension chains) */}
      <g fontFamily="Arial, Helvetica, sans-serif" pointerEvents="none">
        <text x={-480} y={-372} fontSize={11} fontWeight={900} fill="#000000">
          SUBDIVISION LAYOUT
        </text>
        <line x1={-480} y1={-366} x2={-330} y2={-366} stroke="#000000" strokeWidth={1.2} />
        <text x={-480} y={-354} fontSize={7} fontWeight={700} fill="#000000">
          SCALE: N.T.S.
        </text>
      </g>

    </g>
  );
}
