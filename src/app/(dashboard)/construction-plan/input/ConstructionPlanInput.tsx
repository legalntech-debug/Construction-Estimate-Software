'use client';

import React, { useState, useEffect, useMemo, useRef } from "react";
import { SectionCutDef, ElevationSide, DEFAULT_SECTION_CUTS } from "../engine/sectionEngine";
import { useRouter } from "next/navigation";
import ClientDetailsSection from "../components/ClientDetailsSection";
import PlotConfigSection from "../components/PlotConfigSection";
import FloorManagerSection from "../components/FloorManagerSection";
import FloorPlanningSettings from "../components/FloorPlanningSettings";
import CadModalView from "../components/CadModalView";
import CadFloorElevationRenderer from "../components/CadFloorElevationRenderer";
import PlotPolygonRenderer from "../components/PlotPolygonRenderer";
import BoundaryLabels from "../components/BoundaryLabels";
import RoadRenderer from "../components/RoadRenderer";
import { DEFAULT_FLOOR_PLANNING_SETTINGS, FloorData, FloorPlanningSettings as FloorPlanningSettingsType, FloorRoom, PlanningMode, PlotDimensions, PlotShape } from "../engine/planningTypes";
import { calculateSetbacks } from "../engine/setbackRules";
import { completeQuadSides, quadFromDims, polygonArea, buildPlotShapeFit, rectForArea, lShapeFromDims } from "../engine/plotShapeFit";
import { generateCompleteConstructionPlan } from "../engine/planGenerator";
import { generateCadVectorBlueprint } from "../engine/cad/cadRenderer";
import { supabase } from "@/lib/supabase";

// ✅ Import for stair inheritance
import {
  generateArchitecturalFloorPlan,
  extractStairPositionFromResult,
} from "../engine/roomPlanner";

const DEFAULT_FLOORS = ["GROUND FLOOR"];
const EXTRA_FLOORS = [
  "BASEMENT", "FIRST FLOOR", "SECOND FLOOR", "TOWER", "THIRD FLOOR", 
  "FOURTH FLOOR", "FIFTH FLOOR", "SIXTH FLOOR", "SEVENTH FLOOR", 
  "EIGHTH FLOOR", "NINTH FLOOR", "TENTH FLOOR"
];

const FLOOR_SEQUENCE = [
  "BASEMENT", "GROUND FLOOR", "FIRST FLOOR", "SECOND FLOOR", "THIRD FLOOR", 
  "FOURTH FLOOR", "FIFTH FLOOR", "SIXTH FLOOR", "SEVENTH FLOOR", 
  "EIGHTH FLOOR", "NINTH FLOOR", "TENTH FLOOR", "TOWER"
];

export default function ConstructionPlanInput() {
  const router = useRouter();
  const [caseType, setCaseType] = useState("CONSTRUCTION PLAN");
  // Section / Elevation configuration (shared by CAD modal AND saved to the preview)
  const [sectionCuts, setSectionCuts] = useState<SectionCutDef[]>(DEFAULT_SECTION_CUTS);
  const [elevationSides, setElevationSides] = useState<ElevationSide[]>(["FRONT"]);
  const [feeMode, setFeeMode] = useState<"AUTO" | "MANUAL">("AUTO");
  const [manualFee, setManualFee] = useState<number>(0);
  const [registeredFee, setRegisteredFee] = useState<number>(0);
  const [selectedClientName, setSelectedClientName] = useState("");
  const [representative, setRepresentative] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [propertyAddress, setPropertyAddress] = useState("");
  const [clients, setClients] = useState<any[]>([]);
  const [filteredReps, setFilteredReps] = useState<string[]>([]);
  const [allRepresentatives, setAllRepresentatives] = useState<string[]>([]);
  const cadContainerRef = React.useRef<HTMLDivElement | null>(null);
  
  const [plotShape, setPlotShape] = useState<PlotShape | "IRREGULAR" | "L-SHAPE" | "">("" as any);
  // v12: irregular plot - CAD me set hua side-angle / slant (planning plot ke shape ke hisaab se)
  const [plotShapeParams, setPlotShapeParams] = useState<{ angles: Record<string, number>; slant: Record<string, string> }>({ angles: {}, slant: {} });
  const handlePlotShapeParams = (p: { angles: Record<string, number>; slant: Record<string, string> }) => {
    setPlotShapeParams((prev: any) => (JSON.stringify(prev) === JSON.stringify(p) ? prev : p));
  };

  // CAD Interactive States
  const [cadZoom, setCadZoom] = useState(1.2);
  const [cadTool, setCadCommand] = useState<any>("SELECT");
  const [orthMode, setOrthMode] = useState(false);
  const [osnapMode, setOsnapMode] = useState(true);
  const [cadRotation, setCadRotation] = useState(0);
  const [cadText, setCadText] = useState("");
  const [panOffset] = useState({ x: 0, y: 0 });

  const [measurementUnit, setMeasurementUnit] = useState<"FEET" | "METERS">("FEET");
  const [roadFacingOption, setRoadFacingOption] = useState("");

  const [parkingSide, setParkingSide] = useState<string>("SOUTH");

  const [coverageType, setCoverageType] = useState("100_PERCENT");
  const [selectedFloors, setSelectedFloors] = useState<string[]>(DEFAULT_FLOORS);
  const [tempSelectedFloors, setTempSelectedFloors] = useState<string[]>(DEFAULT_FLOORS);
  const [isFloorModalOpen, setIsFloorModalOpen] = useState(false);
  const [isCadModalOpen, setIsCadModalOpen] = useState(false);
  
  const [showInlinePlan, setShowInlinePlan] = useState<boolean>(false);
  const [generatedPreviewPayload, setGeneratedPreviewPayload] = useState<any>(null);
  const inlinePlansRef = useRef<HTMLDivElement>(null);
  
  const [blueprintZoom, setBlueprintZoom] = useState(1.0);
  const [dimensionHistory, setDimensionHistory] = useState<PlotDimensions[]>([]);
  
  const [plotDimensions, setPlotDimensions] = useState<PlotDimensions>({
    length: 0,
    width: 0,
    area: 0,
    A: 0, B: 0, C: 0, D: 0, E: 0, F: 0
  });
  
  const [dimDetails, setDimDetails] = useState<Record<string, { ft: number; in: number }>>({
    A: { ft: 0, in: 0 },
    B: { ft: 0, in: 0 },
    C: { ft: 0, in: 0 },
    D: { ft: 0, in: 0 },
  });

  const [setbackInputs, setSetbackInputs] = useState({ front: 5, rear: 3, left: 3, right: 3 });

  const [groundStairPos, setGroundStairPos] = useState<{ x: number; y: number; w?: number; h?: number } | null>(null);
  const [groundStairOffset, setGroundStairOffset] = useState<{ dx: number; dy: number } | null>(null);
  const [groundFloorProgram, setGroundFloorProgram] = useState<string[]>([]);

  const lastExtractedSignature = useRef<string>("");

  // ============================================================
  // ✅ Restore saved construction plan data (from Reopen Old Case)
  // ============================================================
  const hasRestoredRef = useRef<boolean>(false);

  useEffect(() => {
    if (hasRestoredRef.current) return;

    try {
      const raw =
        localStorage.getItem("constructionPlanData") ||
        localStorage.getItem("construction_plan_preview_data") ||
        localStorage.getItem("CONSTRUCTION_PLAN_INPUT");

      if (!raw) return;

      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== "object") return;

      console.log("[REOPEN] Restoring construction plan data:", {
        refNo: saved.ref_no || saved.refNo,
        plotShape: saved.plotShape,
        selectedFloors: saved.selectedFloors,
      });

      if (saved.selectedClientName) setSelectedClientName(saved.selectedClientName);
      if (saved.representative) setRepresentative(saved.representative);
      if (saved.customerName) setCustomerName(saved.customerName);
      if (saved.propertyAddress) setPropertyAddress(saved.propertyAddress);

      // ---- Header / fee / section config (pehle restore nahi hote the) ----
      if (saved.caseType) setCaseType(saved.caseType);
      if (saved.manualFee !== undefined) setManualFee(Number(saved.manualFee) || 0);
      if (saved.registeredFee !== undefined) setRegisteredFee(Number(saved.registeredFee) || 0);
      if (Array.isArray(saved.sectionCuts) && saved.sectionCuts.length > 0) setSectionCuts(saved.sectionCuts);
      if (Array.isArray(saved.elevationSides) && saved.elevationSides.length > 0) setElevationSides(saved.elevationSides);

      // ---- CAD me set kiya hua side-angle / slant (irregular / trapezoid shape ke liye) ----
      if (saved.plotAngles || saved.plotSlant) {
        setPlotShapeParams({ angles: saved.plotAngles || {}, slant: saved.plotSlant || {} });
      }

      if (saved.plotShape) setPlotShape(saved.plotShape);
      if (saved.roadFacingOption) setRoadFacingOption(saved.roadFacingOption);
      if (saved.parkingSide) setParkingSide(saved.parkingSide);
      if (saved.coverageType) setCoverageType(saved.coverageType);
      if (saved.measurementUnit) setMeasurementUnit(saved.measurementUnit);

      {
        // Rectangle / Square me B = A aur D = C hona chahiye. Purane saved cases me B/D stale
        // ho sakte hain -> normalize, warna dimension badalne par shape bigad jata hai.
        const savedShape = String(saved.plotShape || "").toUpperCase();
        const simpleRect = savedShape === "RECTANGLE" || savedShape === "RECTANGULAR" || savedShape === "SQUARE";
        const sd: any = { ...(saved.plotDimensions || saved.dimensions || {}) };
        const sdet: any = { ...(saved.dimDetails || {}) };
        if (simpleRect) {
          if (savedShape === "SQUARE") { sd.C = sd.A; sdet.C = sdet.A; }
          sd.B = sd.A; sd.D = sd.C;
          if (sdet.A) sdet.B = sdet.A;
          if (sdet.C) sdet.D = sdet.C;
        }
        if (saved.plotDimensions || saved.dimensions) setPlotDimensions(sd);
        if (saved.dimDetails) setDimDetails(sdet);
      }
      if (saved.setbackInputs) setSetbackInputs(saved.setbackInputs);

      if (saved.boundaries) {
        if (saved.boundaries.north) setBoundaryNorth(saved.boundaries.north);
        if (saved.boundaries.south) setBoundarySouth(saved.boundaries.south);
        if (saved.boundaries.east) setBoundaryEast(saved.boundaries.east);
        if (saved.boundaries.west) setBoundaryWest(saved.boundaries.west);
      }

      if (Array.isArray(saved.selectedFloors) && saved.selectedFloors.length > 0) {
        setSelectedFloors(saved.selectedFloors);
        setTempSelectedFloors(saved.selectedFloors);
      }

      // ✅ ROOT-CAUSE FIX
      // Saved `floorData` / `floorRooms` GENERATED output hain (rooms ki purani x,y,w,h, walls, outline).
      // Unhe seedha input state me daalne par engine purane room size pin kar deta hai aur
      // dimension / shape badalne par plan bigad jata hai. Isliye sirf USER INPUT restore karo.
      const keepFloors: string[] | null =
        Array.isArray(saved.selectedFloors) && saved.selectedFloors.length > 0 ? saved.selectedFloors : null;
      const onlySelected = <T,>(obj: Record<string, T>): Record<string, T> =>
        keepFloors ? Object.fromEntries(Object.entries(obj).filter(([f]) => keepFloors.includes(f))) as Record<string, T> : obj;

      if (saved.inputFloorData && typeof saved.inputFloorData === "object") {
        setFloorData(onlySelected(saved.inputFloorData));
      } else if (saved.floorData && typeof saved.floorData === "object") {
        // Legacy saved case: generated floorData se sirf dimension wali fields rakho.
        // Ground floor ko dimension-effect apne aap plot ke hisaab se bhar dega,
        // baaki floors bhi (userDims nahi hai) plot dimension se refresh ho jayenge.
        const cleaned: Record<string, FloorData> = {};
        Object.entries(saved.floorData as Record<string, any>).forEach(([floor, fd]) => {
          if (!fd || typeof fd !== "object") return;
          if (floor.toUpperCase().includes("GROUND")) return;
          if (fd.userDims) {
            cleaned[floor] = { width: Number(fd.width) || 0, length: Number(fd.length) || 0, area: Number(fd.area) || 0, userDims: true } as any;
          }
        });
        if (Object.keys(cleaned).length) setFloorData(prev => ({ ...prev, ...cleaned }));
      }

      if (saved.inputFloorRooms && typeof saved.inputFloorRooms === "object") {
        setFloorRooms(onlySelected(saved.inputFloorRooms));
      } else if (saved.floorRooms && typeof saved.floorRooms === "object") {
        // Legacy: arrays = generated rooms (fixed w/h) -> drop. Sirf user-selection map (object) rakho,
        // aur usme se bhi generated position/size fields hata do.
        const cleanedRooms: Record<string, Record<string, FloorRoom>> = {};
        Object.entries(saved.floorRooms as Record<string, any>).forEach(([floor, rooms]) => {
          if (!rooms || Array.isArray(rooms) || typeof rooms !== "object") return;
          const m: Record<string, FloorRoom> = {};
          Object.entries(rooms).forEach(([k, v]: any) => {
            if (!v || typeof v !== "object") return;
            const { x, y, w, h, doors, windows, ...rest } = v as any;
            m[k] = rest;
          });
          cleanedRooms[floor] = m;
        });
        setFloorRooms(cleanedRooms);
      }
      if (saved.floorBhkConfig) setFloorBhkConfig(onlySelected(saved.floorBhkConfig));

      if (saved.planningMode) setPlanningMode(saved.planningMode);
      if (saved.floorSettings) setFloorSettings(onlySelected(saved.floorSettings));

      if (saved.groundStairPosition) setGroundStairPos(saved.groundStairPosition);
      if (saved.groundStairRelativeOffset) setGroundStairOffset(saved.groundStairRelativeOffset);
      if (Array.isArray(saved.groundFloorProgram)) setGroundFloorProgram(saved.groundFloorProgram);

      if (saved.feeMode) setFeeMode(saved.feeMode);

      hasRestoredRef.current = true;
      console.log("[REOPEN] ✅ Construction plan data restored successfully");
    } catch (e) {
      console.error("[REOPEN] Failed to restore construction plan data:", e);
    } finally {
      try {
        localStorage.removeItem("constructionPlanData");
        localStorage.removeItem("construction_plan_preview_data");
        localStorage.removeItem("CONSTRUCTION_PLAN_INPUT");
      } catch {}
    }
  }, []);

  useEffect(() => {
    if (coverageType === "100_PERCENT") {
      setSetbackInputs({ front: 0, rear: 0, left: 0, right: 0 });
    }
  }, [coverageType]);

  useEffect(() => {
    if (plotShape === "SQUARE") {
      const sideA = dimDetails.A || { ft: 0, in: 0 };
      const totalFeetA = Number(sideA.ft || 0) + Number(sideA.in || 0) / 12;
      
      setDimDetails(prev => ({
        ...prev,
        B: sideA,
        C: sideA,
        D: sideA
      }));
      setPlotDimensions(prev => ({
        ...prev,
        length: totalFeetA,
        width: totalFeetA,
        area: totalFeetA * totalFeetA,
        A: totalFeetA,
        B: totalFeetA,
        C: totalFeetA,
        D: totalFeetA
      }));
    }
  }, [plotShape]);
  
  const [boundaryNorth, setBoundaryNorth] = useState("");
  const [boundarySouth, setBoundarySouth] = useState("");
  const [boundaryEast, setBoundaryEast] = useState("");
  const [boundaryWest, setBoundaryWest] = useState("");

  const frontWidthFt = Number(dimDetails.A?.ft ?? plotDimensions.A ?? 0) + Number(dimDetails.A?.in ?? 0) / 12;
  const depthFt = Number(dimDetails.C?.ft ?? plotDimensions.C ?? 0) + Number(dimDetails.C?.in ?? 0) / 12;
  // v26: irregular / trapezoid plot -> chaaro sides (3 di ho to 4th auto) se polygon ka ASLI area (pehle A x C tha)
  const sideFtOf = (k: "A" | "B" | "C" | "D") => Number((dimDetails as any)[k]?.ft ?? (plotDimensions as any)[k] ?? 0) + Number((dimDetails as any)[k]?.in ?? 0) / 12;
  const isQuadPlot = ["IRREGULAR", "TRAPEZOIDAL"].includes(String(plotShape).toUpperCase());
  const hasPlotAngle = Object.values(plotShapeParams.angles || {}).some((v) => Number(v));
  let plotArea = frontWidthFt * depthFt;
  // v27: L-SHAPE -> 6-vertex polygon ka asli area
  const isLPlot = String(plotShape).toUpperCase().includes("L-SHAPE");
  const isPolyPlot = isQuadPlot || isLPlot;
  if (isLPlot) {
    try {
      const lg = lShapeFromDims({ A: sideFtOf("A"), B: sideFtOf("B"), C: sideFtOf("C"), D: sideFtOf("D"), E: (plotDimensions as any).E, F: (plotDimensions as any).F }, String(plotShape));
      if (lg && lg.area > 1) plotArea = Number(lg.area.toFixed(2));
    } catch (e) { /* A x C */ }
  }
  if (isQuadPlot && !hasPlotAngle) {
    try {
      const qs = completeQuadSides(sideFtOf("A"), sideFtOf("B"), sideFtOf("C"), sideFtOf("D"));
      if (qs.A > 0 && qs.B > 0 && qs.C > 0 && qs.D > 0) {
        const polyA = Math.abs(polygonArea(quadFromDims(qs.A, qs.B, qs.C, qs.D, ((plotShapeParams.slant || {}) as any).B || "MID", null)));
        if (polyA > 1) plotArea = Number(polyA.toFixed(2));
      }
    } catch (e) { /* purana A x C area */ }
  }

  const [floorData, setFloorData] = useState<Record<string, FloorData>>({
    "GROUND FLOOR": { 
      width: frontWidthFt > 0 ? frontWidthFt : 30, 
      length: depthFt > 0 ? depthFt : 50, 
      area: (frontWidthFt > 0 ? frontWidthFt : 30) * (depthFt > 0 ? depthFt : 50) 
    }
  });

  useEffect(() => {
    if (frontWidthFt <= 0 || depthFt <= 0) return;

    const currentWidth = frontWidthFt;
    const currentLength = depthFt;
    const calculatedArea = Number((isPolyPlot ? plotArea : currentWidth * currentLength).toFixed(2));

    setFloorData(prev => {
      const updated = { ...prev };
      selectedFloors.forEach(floor => {
        const isTower = floor.toUpperCase().includes("TOWER") || floor.toUpperCase().includes("MUMTY");
        
        if (floor === "GROUND FLOOR") {
          updated[floor] = {
            width: currentWidth,
            length: currentLength,
            area: calculatedArea
          };
        } else if (isTower) {
          const towerWidth = Math.min(10, currentWidth);
          const towerLength = Math.min(10, currentLength);
          const towerArea = Number((towerWidth * towerLength).toFixed(2));
          
          if (!updated[floor] || !(updated[floor] as any).userDims) {
            updated[floor] = {
              width: towerWidth,
              length: towerLength,
              area: towerArea
            };
          }
        } else {
          // User ne is floor ke dimension manually nahi badle (userDims) -> plot dimension ke saath sync rakho.
          // (Pehle sirf tab set hota tha jab floor missing ho -> plot badalne par upar ki floors purani rehti thi.)
          if (!updated[floor] || !(updated[floor] as any).userDims) {
            updated[floor] = { width: currentWidth, length: currentLength, area: calculatedArea };
          }
        }
      });
      return updated;
    });
  }, [frontWidthFt, depthFt, selectedFloors, plotArea, isPolyPlot]);

  const floorBuiltUpAreas = React.useMemo(() => {
    const map: Record<string, number> = {};
    Object.keys(floorData).forEach((floor) => {
      map[floor] = floorData[floor]?.area || 0;
    });
    return map;
  }, [floorData]);

  useEffect(() => {
    const fetchData = async () => {
      const { data: clientsTable, error } = await supabase
        .from('clients')
        .select('client_name, representative_name');
      
      if (error) {
        console.error("Error fetching clients:", error);
        return;
      }

      const combined = clientsTable || [];
      setClients(combined);

      const representatives = combined
        .map((c) => c.representative_name)
        .filter((name): name is string => typeof name === 'string' && name.trim() !== "");

      const uniqueReps = Array.from(new Set(representatives)) as string[];
      setAllRepresentatives(uniqueReps);
      setFilteredReps(uniqueReps);
    };
    fetchData();
  }, []);

  // v26: irregular plot ke andar ka max rectangle (core) - user ka specific area isi me RECTANGULAR banta hai
  const irregularCoreOuter = (): { w: number; l: number } | null => {
    if (isLPlot) {
      try {
        const lg = lShapeFromDims({ A: sideFtOf("A"), B: sideFtOf("B"), C: sideFtOf("C"), D: sideFtOf("D"), E: (plotDimensions as any).E, F: (plotDimensions as any).F }, String(plotShape));
        if (!lg) return null;
        const fitL = buildPlotShapeFit({ dims: { A: lg.W, B: lg.W, C: lg.H, D: lg.H }, shape: String(plotShape), vertices: lg.poly, setbacks: { front: 0, rear: 0, left: 0, right: 0 }, wall: 4 / 12, roadBottom: true });
        return fitL ? { w: fitL.core.w + 2 * fitL.wall, l: fitL.core.h + 2 * fitL.wall } : null;
      } catch (e) { return null; }
    }
    if (!isQuadPlot || hasPlotAngle) return null;
    try {
      const qs = completeQuadSides(sideFtOf("A"), sideFtOf("B"), sideFtOf("C"), sideFtOf("D"));
      if (!(qs.A > 0 && qs.B > 0 && qs.C > 0 && qs.D > 0)) return null;
      const fit = buildPlotShapeFit({ dims: { A: qs.A, B: qs.B, C: qs.C, D: qs.D }, shape: String(plotShape), slantB: ((plotShapeParams.slant || {}) as any).B || "MID", angles: null, setbacks: { front: 0, rear: 0, left: 0, right: 0 }, wall: 4 / 12 });
      return fit ? { w: fit.core.w + 2 * fit.wall, l: fit.core.h + 2 * fit.wall } : null;
    } catch (e) { return null; }
  };

  const updateFloorAreaDirect = (floor: string, areaVal: number) => {
    const isTowerF = floor.toUpperCase().includes("TOWER") || floor.toUpperCase().includes("MUMTY");
    const core = !isTowerF ? irregularCoreOuter() : null;
    setFloorData(prev => {
      const base: any = prev[floor] || { width: 0, length: 0 };
      if (base.userL) return prev;      // L floor ka area dimensions (A, D, E, F) se tay hota hai
      // v28: irregular / L plot - rectangle tabhi banta hai jab user "RECTANGULAR BANAO" dabaye (ya khud width/length de); area badalne par rectangle (agar laga ho) usi area se update
      if (core && base.userRect && areaVal > 0 && areaVal < plotArea * 0.97) {
        if (Number(base.width) > 0 && Number(base.length) > 0 && Math.abs(Number(base.width) * Number(base.length) - areaVal) < 0.5) {
          return { ...prev, [floor]: { ...base, area: areaVal, userDims: true, userRect: true } as any };
        }
        const d = rectForArea(areaVal, core.w, core.l);
        return { ...prev, [floor]: { ...base, width: d.w, length: d.l, area: areaVal, userDims: true, userRect: true } as any };
      }
      return { ...prev, [floor]: { ...base, area: areaVal, userDims: true, userRect: false } as any };
    });
  };

  // v28: "RECTANGULAR BANAO" - sirf tab dikhta hai jab irregular / L plot par user ne polygon se chhota area diya ho
  const floorRectStatus = (floor: string): "OFFER" | "APPLIED" | null => {
    if (!isPolyPlot || isLPlot || floor.toUpperCase().includes("TOWER") || floor.toUpperCase().includes("MUMTY")) return null;   // L plot: neeche "floor shape" select hai
    const fd: any = floorData[floor];
    if (!fd) return null;
    if (fd.userRect) return "APPLIED";
    return fd.userDims && Number(fd.area) > 0 && Number(fd.area) < plotArea * 0.97 ? "OFFER" : null;
  };
  const makeFloorRectangular = (floor: string) => {
    const core = irregularCoreOuter();
    setFloorData(prev => {
      const base: any = prev[floor];
      if (!base || !(Number(base.area) > 0)) return prev;
      const d = core ? rectForArea(Number(base.area), core.w, core.l) : { w: Number(base.width) || 0, l: Number(base.length) || 0 };
      return { ...prev, [floor]: { ...base, width: d.w, length: d.l, userDims: true, userRect: true } as any };
    });
  };
  // v33: L plot - har floor ke liye shape option: POORA PLOT (L) / RECTANGLE / apna L-SHAPE (A, D, E, F)
  const isTowerName = (f: string) => f.toUpperCase().includes("TOWER") || f.toUpperCase().includes("MUMTY");
  const floorShapeMode = (floor: string): "PLOT" | "RECT" | "L" => { const fd: any = floorData[floor]; return fd?.userL ? "L" : fd?.userRect ? "RECT" : "PLOT"; };
  const floorLDims = (floor: string) => { const d: any = (floorData[floor] as any)?.lDims || {}; return { A: Number(d.A) || 0, D: Number(d.D) || 0, E: Number(d.E) || 0, F: Number(d.F) || 0 }; };
  const lAreaOf = (d: { A: number; D: number; E: number; F: number }) => (d.A > 0 && d.D > 0 && d.E < d.A && d.F < d.D ? Number((d.A * d.D - d.E * d.F).toFixed(2)) : 0);
  const setFloorShapeMode = (floor: string, mode: "PLOT" | "RECT" | "L") => {
    if (mode === "PLOT") { resetFloorShape(floor); return; }
    if (mode === "RECT") {
      const core = irregularCoreOuter();
      setFloorData(prev => {
        const base: any = prev[floor] || {};
        const coreArea = core ? core.w * core.l : plotArea;
        const a0 = Math.min(Number(base.area) > 0 && !base.userL ? Number(base.area) : plotArea, coreArea);
        const d = core ? rectForArea(a0, core.w, core.l) : { w: Number(base.width) || 0, l: Number(base.length) || 0 };
        return { ...prev, [floor]: { ...base, width: d.w, length: d.l, area: Number((d.w * d.l).toFixed(2)), userDims: true, userRect: true, userL: false, lDims: undefined } as any };
      });
      return;
    }
    // L: plot ke L se shuru karo (user ghata sakta hai)
    let lg: any = null;
    try { lg = lShapeFromDims({ A: sideFtOf("A"), B: sideFtOf("B"), C: sideFtOf("C"), D: sideFtOf("D"), E: (plotDimensions as any).E, F: (plotDimensions as any).F }, String(plotShape)); } catch (e) { lg = null; }
    const d = lg ? { A: lg.W, D: lg.H, E: lg.notchW, F: lg.notchH } : { A: frontWidthFt, D: depthFt, E: 0, F: 0 };
    setFloorData(prev => {
      const base: any = prev[floor] || {};
      return { ...prev, [floor]: { ...base, lDims: d, width: d.A, length: d.D, area: lAreaOf(d) || Number(plotArea.toFixed(2)), userDims: true, userRect: false, userL: true } as any };
    });
  };
  const setFloorLDim = (floor: string, key: "A" | "D" | "E" | "F", val: number) => {
    setFloorData(prev => {
      const base: any = prev[floor];
      if (!base) return prev;
      const d = { ...floorLDims(floor), ...(base.lDims || {}), [key]: val };
      const a = lAreaOf(d);
      return { ...prev, [floor]: { ...base, lDims: d, width: d.A, length: d.D, area: a || base.area, userDims: true, userRect: false, userL: true } as any };
    });
  };
  const resetFloorShape = (floor: string) => {
    setFloorData(prev => {
      const base: any = prev[floor];
      if (!base) return prev;
      return { ...prev, [floor]: { ...base, width: frontWidthFt, length: depthFt, area: Number(plotArea.toFixed(2)), userDims: false, userRect: false, userL: false, lDims: undefined } as any };
    });
  };

  const updateFloorDimensions = (floor: string, width: number, length: number, opts?: { auto?: boolean; area?: number }) => {
    const area = opts?.area && opts.area > 0 ? Number(opts.area.toFixed(2)) : Number((width * length).toFixed(2));
    const isTowerF = floor.toUpperCase().includes("TOWER") || floor.toUpperCase().includes("MUMTY");
    if (opts?.auto && (floorData[floor] as any)?.userL) return;       // apna L-shape wala floor auto sync me nahi badalta
    setFloorData(prev => ({
      ...prev,
      [floor]: {
        ...(prev[floor] || { area: 0 }),
        userL: false, lDims: undefined,
        width,
        length,
        area: area > 0 ? area : (prev[floor]?.area || 0),
        userDims: true,
        // user ne irregular plot par chhoti rectangular dims di -> floor rectangular banegi (auto sync me nahi)
        userRect: !opts?.auto && isQuadPlot && !isTowerF && area < plotArea * 0.97,
      } as any
    }));
  };

  useEffect(() => {
    const rules = calculateSetbacks(
      plotArea,
      20,
      false,
      setbackInputs,
      coverageType
    );

    if (coverageType === "AS_PER_NORMS" || coverageType === "CUSTOM_PERCENT") {
      const netWidth = Math.max(0, frontWidthFt - (rules.leftSetback + rules.rightSetback));
      const netLength = Math.max(0, depthFt - (rules.frontSetback + rules.rearSetback));
      if (netWidth > 0 && netLength > 0) {
        updateFloorDimensions("GROUND FLOOR", netWidth, netLength, { auto: true });
      }
    } else if (coverageType === "100_PERCENT") {
      if (frontWidthFt > 0 && depthFt > 0) {
        updateFloorDimensions("GROUND FLOOR", frontWidthFt, depthFt, { auto: true, area: isPolyPlot ? plotArea : undefined });   // irregular: GF area = polygon area (A x C nahi)
      }
    }
  }, [
    frontWidthFt, 
    depthFt, 
    setbackInputs.front, 
    setbackInputs.rear, 
    setbackInputs.left, 
    setbackInputs.right, 
    coverageType, 
    plotArea
  ]);

  const [floorBhkConfig, setFloorBhkConfig] = useState<Record<string, string>>({
    "GROUND FLOOR": "AUTO"
  });
  const [roomEditorFloor, setRoomEditorFloor] = useState<string | null>(null);
  const [floorRooms, setFloorRooms] = useState<Record<string, Record<string, FloorRoom>>>({});
  const [planningMode, setPlanningMode] = useState<PlanningMode>("AUTO");
  const [floorSettings, setFloorSettings] = useState<Record<string, FloorPlanningSettingsType>>({
    "GROUND FLOOR": { ...DEFAULT_FLOOR_PLANNING_SETTINGS },
  });
  const [settingsFloor, setSettingsFloor] = useState<string | null>(null);

  useEffect(() => {
    setFloorSettings(prev => {
      const next = { ...prev };
      selectedFloors.forEach(floor => {
        if (!next[floor]) next[floor] = { ...DEFAULT_FLOOR_PLANNING_SETTINGS, planningMode };
      });
      return next;
    });
  }, [selectedFloors, planningMode]);

  // ============================================================================
  // ✅ GROUND FLOOR STAIR POSITION
  // ============================================================================
  useEffect(() => {
    const groundFloor = selectedFloors.find(f => f.toUpperCase().includes('GROUND'));
    if (!groundFloor) {
      setGroundStairPos(null);
      setGroundStairOffset(null);
      setGroundFloorProgram([]);
      return;
    }

    const gData = (floorData[groundFloor] || {}) as Partial<FloorData>;
    const gfW = Number(gData.width) || frontWidthFt || 20;
    const gfL = Number(gData.length) || depthFt || 50;

    if (gfW <= 0 || gfL <= 0) return;

    const signature = JSON.stringify({
      floor: groundFloor,
      w: gfW,
      l: gfL,
      rooms: floorRooms[groundFloor] ? Object.keys(floorRooms[groundFloor]).sort() : [],
      mode: planningMode,
      road: roadFacingOption,
      parking: parkingSide,
    });
    if (signature === lastExtractedSignature.current) return;
    lastExtractedSignature.current = signature;

    try {
      const gfResult = generateArchitecturalFloorPlan({
        floorName: groundFloor,
        width: gfW,
        length: gfL,
        selectedRooms: floorRooms[groundFloor] || {},
        planningMode: planningMode,
        roadSide: roadFacingOption || '1 SIDE ROAD (SOUTH)',
        planningArea: gfW * gfL,
        hasParking: true,
      });

      const stairInfo = extractStairPositionFromResult(gfResult);

      if (stairInfo) {
        setGroundStairPos({
          x: stairInfo.x,
          y: stairInfo.y,
          w: stairInfo.w,
          h: stairInfo.h,
        });
        setGroundStairOffset(stairInfo.relativeOffset);
      } else {
        setGroundStairPos(null);
        setGroundStairOffset(null);
      }

      const program = gfResult.rooms.map(r =>
        String(r.name || '').toLowerCase().replace(/\s+/g, '_')
      );
      setGroundFloorProgram(program);

      if (typeof console !== 'undefined') {
        const stairRoom = gfResult.rooms.find(r => String(r.name || '').toUpperCase().includes('STAIR'));
        const livingRoom = gfResult.rooms.find(r => String(r.name || '').toUpperCase().includes('LIVING'));
        console.log('[PARENT] Ground floor stair extracted:', {
          stairInfo,
          stairRoom: stairRoom ? { x: stairRoom.x, y: stairRoom.y, w: stairRoom.w, h: stairRoom.h, name: stairRoom.name } : null,
          livingRoom: livingRoom ? { x: livingRoom.x, y: livingRoom.y, w: livingRoom.w, h: livingRoom.h, name: livingRoom.name } : null,
          program,
          totalRooms: gfResult.rooms.length,
        });
      }
    } catch (err) {
      console.error('[PARENT] Ground floor stair extraction failed:', err);
      setGroundStairPos(null);
      setGroundStairOffset(null);
      setGroundFloorProgram([]);
    }
  }, [
    selectedFloors,
    floorData,
    floorRooms,
    planningMode,
    frontWidthFt,
    depthFt,
    roadFacingOption,
    parkingSide,
  ]);

  const ROAD_FACING_OPTIONS = [
    "1 SIDE ROAD (NORTH)", "1 SIDE ROAD (SOUTH)", "1 SIDE ROAD (EAST)", "1 SIDE ROAD (WEST)",
    "CORNER: MAIN RD NORTH & EAST", "CORNER: MAIN RD NORTH & WEST", "CORNER: MAIN RD SOUTH & EAST", "CORNER: MAIN RD SOUTH & WEST",
    "CORNER: MAIN RD EAST & NORTH", "CORNER: MAIN RD EAST & SOUTH", "CORNER: MAIN RD WEST & NORTH", "CORNER: MAIN RD WEST & SOUTH",
    "2 SIDE FRONT & REAR (NORTH & SOUTH)", "2 SIDE FRONT & REAR (SOUTH & NORTH)", "2 SIDE FRONT & REAR (EAST & WEST)", "2 SIDE FRONT & REAR (WEST & EAST)",
    "3 SIDE ROAD (NORTH, EAST & WEST)", "3 SIDE ROAD (SOUTH, EAST & WEST)", "3 SIDE ROAD (EAST, NORTH & SOUTH)", "3 SIDE ROAD (WEST, NORTH & SOUTH)",
    "4 SIDE ROAD (ISLAND / OPEN)",
  ];

  const PARKING_SIDE_OPTIONS = [
    "SOUTH", "NORTH", "EAST", "WEST",
    "SOUTH-EAST", "SOUTH-WEST", "NORTH-EAST", "NORTH-WEST",
  ];
  
  const PLOT_SHAPES = [
    "RECTANGLE", "SQUARE", "TRAPEZOIDAL", "POLYGON", "IRREGULAR", "L-SHAPE",
    "L-SHAPE (TYPE 1: FRONT-LEFT CUT)", "L-SHAPE (TYPE 2: FRONT-RIGHT CUT)",
    "L-SHAPE (TYPE 3: REAR-LEFT CUT)", "L-SHAPE (TYPE 4: REAR-RIGHT CUT)",
    "L-SHAPE (TYPE 5: LEFT-RECESSED)", "L-SHAPE (TYPE 6: RIGHT-RECESSED)",
  ] as const;

  const BHK_CONFIGURATIONS = ["AUTO", "CUSTOM", "1 BHK", "2 BHK", "3 BHK", "4 BHK", "DUPLEX"];

  const handleClientChange = (name: string) => {
    setSelectedClientName(name);
    const matches: string[] = clients
      .filter((c: any) => c.client_name === name && c.representative_name)
      .map((c: any) => c.representative_name as string);
    
    supabase.from('clients').select('estimate_fee').eq('client_name', name).maybeSingle()
      .then(({ data }) => setRegisteredFee(data?.estimate_fee || 0));
      
    if (matches.length > 0) {
      const uniqueReps = Array.from(new Set(matches)) as string[];
      setFilteredReps(uniqueReps);
      setRepresentative(uniqueReps.length === 1 ? uniqueReps[0] : "");
    } else {
      setFilteredReps(allRepresentatives);
      setRepresentative("");
    }
  };

  // ============================================================
  // ✅ FIXED: updateDimensionPart — NO nested setState
  // ============================================================
  const updateDimensionPart = (side: keyof PlotDimensions, field: "ft" | "in", val: number) => {
    setDimensionHistory(prev => [...prev, { ...plotDimensions }]);

    const currentDetail = dimDetails[side as string] || { ft: 0, in: 0 };
    const updatedDetail = { ...currentDetail, [field]: val };
    const totalFeet = Number(updatedDetail.ft || 0) + Number(updatedDetail.in || 0) / 12;

    const isRectShape = String(plotShape || "").toUpperCase() === "RECTANGLE";
    setDimDetails(prev => {
      if (plotShape === "SQUARE") {
        const next = { ...prev };
        ['A', 'B', 'C', 'D'].forEach(s => { next[s] = updatedDetail; });
        return next;
      }
      const next = { ...prev, [side]: updatedDetail };
      // Rectangle: B = A, D = C (inputs hidden hain, isliye yahin sync karo)
      if (isRectShape && side === 'A') next.B = updatedDetail;
      if (isRectShape && side === 'C') next.D = updatedDetail;
      return next;
    });

    setPlotDimensions(prevDims => {
      const next: PlotDimensions = { ...prevDims, [side]: totalFeet };

      if (plotShape === "SQUARE") {
        ['A', 'B', 'C', 'D'].forEach(s => { (next as any)[s] = totalFeet; });
        next.length = totalFeet;
        next.width = totalFeet;
        next.area = totalFeet * totalFeet;
      } else {
        if (side === 'A') next.width = totalFeet;
        if (side === 'C') next.length = totalFeet;
        if (isRectShape && side === 'A') next.B = totalFeet;
        if (isRectShape && side === 'C') next.D = totalFeet;

        const finalA = side === 'A' ? totalFeet : (Number(prevDims.A) || 0);
        const finalC = side === 'C' ? totalFeet : (Number(prevDims.C) || 0);
        next.area = finalA * finalC;
      }

      console.log('[UPDATE DIM]', { side, field, val, totalFeet, next });
      return next;
    });
  };

  const handleUndo = () => {
    if (dimensionHistory.length === 0) return;
    const last = dimensionHistory[dimensionHistory.length - 1];
    setPlotDimensions(last);
    setDimensionHistory(prev => prev.slice(0, -1));
  };

  const handleResetDimensions = () => {
    setPlotDimensions({ length: 0, width: 0, area: 0, A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 });
    setDimDetails({
      A: { ft: 0, in: 0 },
      B: { ft: 0, in: 0 },
      C: { ft: 0, in: 0 },
      D: { ft: 0, in: 0 },
    });
    setDimensionHistory([]);
    setRoadFacingOption("");
    setParkingSide("SOUTH");
    setPlotShape("");
  };

  const ensureFloorSettings = (floor: string) => {
    setFloorSettings(prev => prev[floor] ? prev : { ...prev, [floor]: { ...DEFAULT_FLOOR_PLANNING_SETTINGS, planningMode } });
  };

  const updateFloorSettings = (floor: string, settings: Partial<FloorPlanningSettingsType> | FloorPlanningSettingsType) => {
    setFloorSettings(prev => ({
      ...prev,
      [floor]: {
        ...(prev[floor] || DEFAULT_FLOOR_PLANNING_SETTINGS),
        ...settings,
      }
    }));
  };

  const applyBhkTemplate = (floor: string, bhkType: string) => {
    setFloorBhkConfig(prev => ({ ...prev, [floor]: bhkType }));
  };

  const ensureFloorRooms = (floor: string) => {
    setFloorRooms(prev => {
      if (prev[floor]) return prev;
      return { ...prev, [floor]: {} };
    });
  };

  const toggleRoom = (floor: string, roomKey: string) => {
    setFloorRooms(prev => {
      const floorMap = prev[floor] || {};
      const currentRoom = floorMap[roomKey];
      const nextSelected = !(currentRoom?.selected ?? false);

      return {
        ...prev,
        [floor]: {
          ...floorMap,
          [roomKey]: {
            ...(currentRoom || { count: 1, areaMode: "AUTO", areaPerRoom: 100 }),
            selected: nextSelected,
          },
        },
      };
    });
  };

  const updateRoom = (floor: string, roomKey: string, patch: Partial<FloorRoom>) => {
    setFloorRooms(prev => {
      const floorMap = prev[floor] || {};
      const currentRoom = floorMap[roomKey];

      const nextRoom: any = currentRoom
        ? { ...currentRoom, ...patch }
        : {
            selected: true,
            count: 1,
            areaMode: "AUTO",
            areaPerRoom: 100,
            ...patch,
          };

      if (nextRoom.selected === undefined || nextRoom.selected === null) {
        nextRoom.selected = true;
      }

      return {
        ...prev,
        [floor]: {
          ...floorMap,
          [roomKey]: nextRoom,
        },
      };
    });
  };

  const handleClearForm = () => {
    setCustomerName("");
    setPropertyAddress("");
    setSelectedClientName("");
    setRepresentative("");
    setRoadFacingOption("");
    setParkingSide("SOUTH");
    setPlotShape("");
    handleResetDimensions();
    setSelectedFloors(DEFAULT_FLOORS);
    setFloorData({ "GROUND FLOOR": { width: 30, length: 50, area: 1500 } });
    setFloorRooms({});
    setPlanningMode("AUTO");
    setFloorSettings({ "GROUND FLOOR": { ...DEFAULT_FLOOR_PLANNING_SETTINGS } });
    setSettingsFloor(null);
    setBoundaryNorth("");
    setBoundarySouth("");
    setBoundaryEast("");
    setBoundaryWest("");
    lastExtractedSignature.current = "";
    setGroundStairPos(null);
    setGroundStairOffset(null);
    setGroundFloorProgram([]);
    setShowInlinePlan(false);
    setGeneratedPreviewPayload(null);
    alert("Form cleared successfully!");
  };

  // ============================================================
  // ✅ FIXED: handleGeneratePlan
  //   - safePlotDimensions (dimDetails se fallback)
  //   - safeFloorData (1×1 detection)
  //   - floorData/floorRooms GENERATED se (input se nahi)
  // ============================================================
  const handleGeneratePlan = () => {
    try {
      const getDim = (side: 'A' | 'B' | 'C' | 'D'): number => {
        const fromState = Number(plotDimensions[side]) || 0;
        if (fromState > 0) return fromState;
        const detail = dimDetails[side] || { ft: 0, in: 0 };
        return Number(detail.ft || 0) + Number(detail.in || 0) / 12;
      };

      const shapeUpper = String(plotShape || "RECTANGLE").toUpperCase();
      const isSimpleRectShape = shapeUpper === "RECTANGLE" || shapeUpper === "RECTANGULAR" || shapeUpper === "SQUARE";
      // v26: irregular / trapezoid -> 3 sides se 4th auto (CAD / engine jaisa), polygon area
      const isQuadShapeGen = shapeUpper === "IRREGULAR" || shapeUpper === "TRAPEZOIDAL";
      const qsGen = isQuadShapeGen ? completeQuadSides(getDim('A'), getDim('B'), getDim('C'), getDim('D')) : null;
      const safeA = qsGen && qsGen.A > 0 ? qsGen.A : getDim('A');
      const safeC = qsGen && qsGen.C > 0 ? qsGen.C : getDim('C');
      // Rectangle / Square me B = A, D = C hamesha (stale B/D shape bigad dete the)
      const safeB = isSimpleRectShape ? safeA : (qsGen && qsGen.B > 0 ? qsGen.B : (getDim('B') || safeA));
      const safeD = isSimpleRectShape ? safeC : (qsGen && qsGen.D > 0 ? qsGen.D : (getDim('D') || safeC));

      const safePlotDimensions: PlotDimensions = {
        ...plotDimensions,
        A: safeA,
        B: safeB,
        C: safeC,
        D: safeD,
        E: Number(plotDimensions.E) || 0,
        F: Number(plotDimensions.F) || 0,
        width: safeA,
        length: safeC,
        area: (isQuadShapeGen || shapeUpper.includes("L-SHAPE")) && plotArea > 0 ? plotArea : safeA * safeC,   // v26: irregular = polygon area
      };

      const safePlotArea = safePlotDimensions.area > 0
        ? safePlotDimensions.area
        : (safeA * safeC);

      const safeFloorData: Record<string, any> = { ...floorData };
      Object.keys(safeFloorData).forEach(floor => {
        const fd = safeFloorData[floor];
        if (!fd || (Number(fd.width) === 1 && Number(fd.length) === 1)) {
          safeFloorData[floor] = {
            width: safeA,
            length: safeC,
            area: safePlotArea,
          };
        }
      });

      console.log("[GENERATE] State check:", {
        plotDimensions,
        dimDetails,
        safePlotDimensions,
        safePlotArea,
        customerName,
        selectedClientName,
        representative,
        roadFacingOption,
        plotShape,
        parkingSide,
        selectedFloors,
        floorData: safeFloorData,
      });

      const inputPayload = {
        sectionCuts,
        elevationSides,
        caseType,
        feeMode,
        manualFee,
        registeredFee,
        customerName: customerName || "",
        propertyAddress: propertyAddress || "",
        selectedClientName: selectedClientName || "",
        representative: representative || "",
        measurementUnit,
        roadFacingOption: roadFacingOption || "1 SIDE ROAD (SOUTH)",
        plotShape: plotShape || "RECTANGLE",
        plotAngles: plotShapeParams.angles,
        plotSlant: plotShapeParams.slant,
        parkingSide,
        plotArea: safePlotArea,
        coverageType,
        plotDimensions: safePlotDimensions,
        dimensions: safePlotDimensions,
        dimDetails: { ...dimDetails },
        setbackInputs,
        boundaries: {
          north: boundaryNorth || "",
          south: boundarySouth || "",
          east: boundaryEast || "",
          west: boundaryWest || "",
        },
        selectedFloors,
        floorData: safeFloorData,
        floorBhkConfig,
        floorRooms,
        planningMode,
        floorSettings,
        groundStairPosition: groundStairPos,
        groundStairRelativeOffset: groundStairOffset,
        groundFloorProgram,
        createdAt: new Date().toISOString(),
      };

      const generated = generateCompleteConstructionPlan(inputPayload);

      // ✅ FINAL previewPayload
      const previewPayload = {
        ...inputPayload,
        // Inputs (user entered) — preserve
        plotDimensions: safePlotDimensions,
        dimensions: safePlotDimensions,
        dimDetails: { ...dimDetails },
        plotArea: safePlotArea,
        plotShape: plotShape || "RECTANGLE",
        roadFacingOption: roadFacingOption || "1 SIDE ROAD (SOUTH)",
        customerName: customerName || "",
        propertyAddress: propertyAddress || "",
        selectedClientName: selectedClientName || "",
        representative: representative || "",
        boundaries: {
          north: boundaryNorth || "",
          south: boundarySouth || "",
          east: boundaryEast || "",
          west: boundaryWest || "",
        },

        // ✅ FIX: floorData/floorRooms GENERATED se lo (rooms, walls, staircase sab)
        // Agar generated empty ho to input ka safeFloorData fallback
        floorData: (generated?.floorData && Object.keys(generated.floorData).length > 0)
          ? generated.floorData
          : safeFloorData,
        floorRooms: (generated?.floorRooms && Object.keys(generated.floorRooms).length > 0)
          ? generated.floorRooms
          : floorRooms,

        // ✅ PURE USER INPUT (reopen/edit ke liye). Generated floorData/floorRooms me purani room
        // x,y,w,h hoti hain jo dobara input me load nahi honi chahiye.
        inputFloorData: JSON.parse(JSON.stringify(
          Object.fromEntries(Object.entries(floorData).filter(([f]) => selectedFloors.includes(f)))
        )),
        inputFloorRooms: JSON.parse(JSON.stringify(
          Object.fromEntries(Object.entries(floorRooms).filter(([f]) => selectedFloors.includes(f)))
        )),
        plotAngles: plotShapeParams.angles,
        plotSlant: plotShapeParams.slant,

        // Generated output (backup ke liye)
        generatedFloorPlans: generated.floors,
        generatedFloorData: generated.floorData,
        generatedFloorRooms: generated.floorRooms,
        generatedConstructionPlan: generated,
        plotGeometry: generated.plotGeometry,
        buildableGeometry: generated.buildableGeometry,
        setbackRules: generated.setbackRules,
        elevation: generated.elevation,
        section: generated.section,
        generatedAt: generated.generatedAt,
        previewVersion: 2,
      };

      console.log("[GENERATE] Final previewPayload:", {
        plotDimensions: previewPayload.plotDimensions,
        plotArea: previewPayload.plotArea,
        customerName: previewPayload.customerName,
        selectedClientName: previewPayload.selectedClientName,
        representative: previewPayload.representative,
        roadFacingOption: previewPayload.roadFacingOption,
        plotShape: previewPayload.plotShape,
        boundaries: previewPayload.boundaries,
        floorDataKeys: Object.keys(previewPayload.floorData || {}),
        groundFloorRoomsCount:
          (previewPayload.floorData?.["GROUND FLOOR"]?.rooms || []).length,
      });

      localStorage.setItem("construction_plan_preview_data", JSON.stringify(previewPayload));
      localStorage.setItem("constructionPlanData", JSON.stringify(previewPayload));

      router.push("/construction-plan-preview");

    } catch (error) {
      console.error("Construction plan generation failed:", error);
      alert("Plan generation failed. Please check plot, floor size and room requirements.");
    }
  };

  const currentPayload = useMemo(() => {
    return {
      dimensions: plotDimensions,
      floor_details: floorData,
      room_details: floorRooms,
      selected_floors: selectedFloors,
      road_side: roadFacingOption,
      parking_side: parkingSide,
      boundaries: { north: boundaryNorth, south: boundarySouth, east: boundaryEast, west: boundaryWest },
      planning_mode: planningMode,
      floor_settings: floorSettings
    };
  }, [plotDimensions, floorData, floorRooms, floorSettings, planningMode, selectedFloors, roadFacingOption, parkingSide, boundaryNorth, boundarySouth, boundaryEast, boundaryWest]);

  // Text and fee fields never influence the generated geometry (floor data / rooms).
  // They are read through a ref so typing in them does not re-run the heavy planning
  // engine on every keystroke.
  const planMetaRef = useRef({
    caseType, feeMode, manualFee, registeredFee, customerName, propertyAddress,
    selectedClientName, representative,
  });
  planMetaRef.current = {
    caseType, feeMode, manualFee, registeredFee, customerName, propertyAddress,
    selectedClientName, representative,
  };

  const liveGeneratedPlan = useMemo(() => {
    try {
      return generateCompleteConstructionPlan({
        ...planMetaRef.current,
        measurementUnit,
        roadFacingOption: roadFacingOption || "1 SIDE ROAD (SOUTH)",
        parkingSide,
        plotShape: plotShape || "RECTANGULAR",
        plotAngles: plotShapeParams.angles,
        plotSlant: plotShapeParams.slant,
        plotArea, coverageType, plotDimensions, dimDetails, setbackInputs,
        boundaries: { north: boundaryNorth, south: boundarySouth, east: boundaryEast, west: boundaryWest },
        selectedFloors, floorData, floorBhkConfig, floorRooms, planningMode, floorSettings,
        groundStairPosition: groundStairPos,
        groundStairRelativeOffset: groundStairOffset,
        groundFloorProgram,
      });
    } catch (error) {
      console.warn("Live construction-plan generation preview fallback:", error);
      return null;
    }
    // customerName, propertyAddress, selectedClientName, representative, caseType and
    // fee fields are intentionally excluded (see planMetaRef above).
  }, [
    measurementUnit, roadFacingOption,
    parkingSide,
    plotShape, plotShapeParams,
    plotArea, coverageType, plotDimensions, dimDetails, setbackInputs, boundaryNorth,
    boundarySouth, boundaryEast, boundaryWest, selectedFloors, floorData, floorBhkConfig,
    floorRooms, planningMode, floorSettings,
    groundStairPos, groundStairOffset, groundFloorProgram,
  ]);

  const enrichedFloorData = useMemo(() => {
    if (liveGeneratedPlan?.floorData) return liveGeneratedPlan.floorData;
    const result: Record<string, any> = {};
    selectedFloors.forEach((floor) => {
      result[floor] = floorData[floor] || { width: frontWidthFt || 30, length: depthFt || 50, area: plotArea || 1500, rooms: [] };
    });
    return result;
  }, [liveGeneratedPlan, selectedFloors, floorData, frontWidthFt, depthFt, plotArea]);

  const generatedCadFloorRooms = useMemo(() => {
    if (liveGeneratedPlan?.floorRooms) return liveGeneratedPlan.floorRooms;
    const result: Record<string, FloorRoom[]> = {};
    selectedFloors.forEach((floor) => {
      result[floor] = Array.isArray(enrichedFloorData[floor]?.rooms) ? enrichedFloorData[floor].rooms as FloorRoom[] : [];
    });
    return result;
  }, [liveGeneratedPlan, selectedFloors, enrichedFloorData]);

  // Merge engine-generated rooms with the user's selections once per change, not on every render.
  const mergedFloorRooms = useMemo(() => {
          const merged: Record<string, Record<string, FloorRoom>> = {};

          Object.entries(generatedCadFloorRooms || {}).forEach(([floor, rooms]) => {
            if (Array.isArray(rooms)) {
              merged[floor] = Object.fromEntries(
                rooms.map((r: any, idx) => [r.id || r.type || idx, { ...r }])
              );
            } else if (rooms && typeof rooms === "object") {
              const cloned: Record<string, any> = {};
              Object.entries(rooms as any).forEach(([k, v]: any) => {
                cloned[k] = { ...(v as any) };
              });
              merged[floor] = cloned;
            }
          });

          Object.entries(floorRooms || {}).forEach(([floor, roomsMap]) => {
            const existing = merged[floor] || {};
            const mergedFloor: Record<string, FloorRoom> = { ...existing };

            Object.entries(roomsMap || {}).forEach(([roomKey, room]) => {
              if (room && (room as any).selected) {
                mergedFloor[roomKey] = { ...(existing[roomKey] || {}), ...room };
              } else if (mergedFloor[roomKey]) {
                delete mergedFloor[roomKey];
              }
            });

            merged[floor] = mergedFloor;
          });

          return merged;
  }, [generatedCadFloorRooms, floorRooms]);

  const isMultiDimShape = typeof plotShape === "string" && plotShape.includes("L-SHAPE");

  const inlinePlotPoints = useMemo(() => {
    const payload = generatedPreviewPayload;
    if (!payload) return [];
    const d = payload.plotDimensions || payload.dimensions || {};
    const A = Number(d.A || d.width || 20);
    const B = Number(d.B || A);
    const C = Number(d.C || d.length || 50);
    const D = Number(d.D || C);
    const s = 5.5;
    const bw = A * s, tw = B * s, hl = C * s, hr = D * s;
    return [
      { x: -tw / 2, y: -hl / 2 },
      { x: tw / 2, y: -hr / 2 },
      { x: bw / 2, y: hl / 2 },
      { x: -bw / 2, y: hl / 2 },
    ];
  }, [generatedPreviewPayload]);

  return (
    <div className="p-6 max-w-[1400px] mx-auto bg-white text-black font-sans uppercase">
      <div className="bg-slate-900 text-white p-3 text-center font-black text-2xl mb-6 tracking-wide shadow">
        CONSTRUCTION PLAN INPUT FORM
      </div>

      <ClientDetailsSection
        caseType={caseType}
        setCaseType={setCaseType}
        feeMode={feeMode}
        setFeeMode={setFeeMode}
        setManualFee={setManualFee}
        manualFee={manualFee}
        selectedClientName={selectedClientName}
        handleClientChange={handleClientChange}
        clients={clients}
        representative={representative}
        setRepresentative={setRepresentative}
        filteredReps={filteredReps}
        customerName={customerName}
        setCustomerName={setCustomerName}
        propertyAddress={propertyAddress}
        setPropertyAddress={setPropertyAddress}
      />

      <PlotConfigSection
        measurementUnit={measurementUnit}
        setMeasurementUnit={setMeasurementUnit}
        roadFacingOption={roadFacingOption}
        setRoadFacingOption={setRoadFacingOption}
        parkingSide={parkingSide}
        setParkingSide={setParkingSide}
        parkingSideOptions={PARKING_SIDE_OPTIONS}
        plotShape={plotShape}
        setPlotShape={setPlotShape}
        plotArea={plotArea}
        coverageType={coverageType}
        setCoverageType={setCoverageType}
        setTempSelectedFloors={setTempSelectedFloors}
        selectedFloors={selectedFloors}
        setIsFloorModalOpen={setIsFloorModalOpen}
        setIsCadModalOpen={setIsCadModalOpen}
        dimensionHistory={dimensionHistory}
        handleUndo={handleUndo}
        handleResetDimensions={handleResetDimensions}
        blueprintZoom={blueprintZoom}
        setBlueprintZoom={setBlueprintZoom}
        isMultiDimShape={isMultiDimShape}
        lShapeMetrics={{ 
          points: "50,30 210,30 210,120 130,120 130,190 50,190", 
          posA: { top: "0%", left: "55%" }, 
          posB: { top: "20%", left: "86%" }, 
          posC: { top: "100%", left: "38%" }, 
          posD: { top: "51%", left: "17%" }, 
          posE: { top: "51%", left: "67%" }, 
          posF: { top: "75%", left: "51%" } 
        }}
        plotDimensions={plotDimensions}
        updateDimensionPart={updateDimensionPart}
        dimDetails={dimDetails}
        setbackInputs={setbackInputs}
        setSetbackInputs={setSetbackInputs}
        boundaryNorth={boundaryNorth}
        setBoundaryNorth={setBoundaryNorth}
        boundarySouth={boundarySouth}
        setBoundarySouth={setBoundarySouth}
        boundaryEast={boundaryEast}
        setBoundaryEast={setBoundaryEast}
        boundaryWest={boundaryWest}
        setBoundaryWest={setBoundaryWest}
        ROAD_FACING_OPTIONS={ROAD_FACING_OPTIONS}
        PLOT_SHAPES={PLOT_SHAPES as any}
        calculatedNetArea={floorData["GROUND FLOOR"]?.area || 0}
      />

      <FloorManagerSection
        selectedFloors={selectedFloors || []}
        floorData={floorData || {}}
        floorBhkConfig={floorBhkConfig || {}}
        roomEditorFloor={roomEditorFloor}
        floorRooms={floorRooms || {}}
        planningMode={planningMode as "AUTO" | "MANUAL"}
        setPlanningMode={setPlanningMode}
        floorSettings={floorSettings || {}}
        settingsFloor={settingsFloor}
        setSettingsFloor={(floor) => { if (floor) ensureFloorSettings(floor); setSettingsFloor(floor); }}
        updateFloorSettings={updateFloorSettings}
        updateFloorAreaDirect={updateFloorAreaDirect}
        shapeRect={{ status: floorRectStatus, make: makeFloorRectangular, reset: resetFloorShape,
          lShape: { enabled: (f: string) => isLPlot && !isTowerName(f), mode: floorShapeMode, setMode: setFloorShapeMode, dims: floorLDims, setDim: setFloorLDim } }}
        updateFloorDimensions={updateFloorDimensions}
        applyBhkTemplate={applyBhkTemplate}
        openFloorCadModal={(_floor) => setIsCadModalOpen(true)}
        ensureFloorRooms={ensureFloorRooms}
        setRoomEditorFloor={setRoomEditorFloor}
        toggleRoom={toggleRoom}
        updateRoom={updateRoom}
        BHK_CONFIGURATIONS={BHK_CONFIGURATIONS}
        plotWidth={frontWidthFt}
        plotLength={depthFt}
        groundCoverage={coverageType}
        parkingSide={parkingSide}
        roadFacingOption={roadFacingOption}
        groundStairPositionExternal={groundStairPos}
        groundStairRelativeOffsetExternal={groundStairOffset}
        onPlanningContextReady={(ctx) => {
          if (!groundStairPos && ctx.groundStairPosition) {
            setGroundStairPos(ctx.groundStairPosition);
          }
          if (!groundStairOffset && ctx.groundStairRelativeOffset) {
            setGroundStairOffset(ctx.groundStairRelativeOffset);
          }
          if ((!groundFloorProgram || groundFloorProgram.length === 0) && ctx.groundFloorProgram?.length) {
            setGroundFloorProgram(ctx.groundFloorProgram);
          }
        }}
      />

      <div className="flex flex-wrap gap-2 border-t-2 border-black pt-3">
        <button 
          type="button" 
          onClick={() => {
            setIsCadModalOpen(true);
          }} 
          className="bg-blue-700 hover:bg-blue-800 text-white px-6 py-3 text-xs font-black cursor-pointer uppercase transition"
        >
          OPEN CAD LAYOUT
        </button>
        <button type="button" onClick={handleGeneratePlan} className="bg-black hover:bg-zinc-800 text-white px-6 py-3 text-xs font-black cursor-pointer uppercase transition">
          GENERATE PLAN
        </button>
        <button type="button" onClick={handleClearForm} className="bg-red-600 hover:bg-red-700 text-white px-6 py-3 text-xs font-black cursor-pointer uppercase transition">
          CLEAR DATA
        </button>
      </div>

      <CadModalView
        isCadModalOpen={isCadModalOpen}
        setIsCadModalOpen={setIsCadModalOpen}
        plotShape={plotShape}
        roadFacingOption={roadFacingOption}
        cadZoom={cadZoom}
        setCadZoom={setCadZoom}
        cadTool={cadTool}
        setCadCommand={setCadCommand}
        orthMode={orthMode}
        setOrthMode={setOrthMode}
        osnapMode={osnapMode}
        setOsnapMode={setOsnapMode}
        undoLastCadAction={() => {}}
        copySelectedCadObjects={() => {}}
        rotateSelectedCadObjects={() => {}}
        deleteSelectedCadObjects={() => {}}
        cadRotation={cadRotation}
        setCadRotation={setCadRotation}
        cadText={cadText}
        setCadText={setCadText}
        cadContainerRef={cadContainerRef}
        handleMouseDown={() => {}}
        handleCadMouseMove={() => {}}
        handleMouseUp={() => {}}
        handleCadCanvasClick={() => {}}
        handleCadDoubleClick={() => {}}
        panOffset={panOffset}
        plotDimensions={plotDimensions}
        updateDimensionPart={updateDimensionPart}
        measurementUnit={measurementUnit}
        plotArea={plotArea}
        isMultiDimShape={isMultiDimShape}
        onPlotShapeParamsChange={handlePlotShapeParams}
        plotShapeParams={plotShapeParams}
        boundaryNorth={boundaryNorth}
        setBoundaryNorth={setBoundaryNorth}
        boundarySouth={boundarySouth}
        setBoundarySouth={setBoundarySouth}
        boundaryEast={boundaryEast}
        setBoundaryEast={setBoundaryEast}
        boundaryWest={boundaryWest}
        setBoundaryWest={setBoundaryWest}
        cadObjects={[]}
        selectedCadObjectIds={[]}
        toggleCadSelection={() => {}}
        activeDrawingStart={null}
        mouseCurrentPoint={null}
        totalFloors={selectedFloors.length}
        selectedFloors={selectedFloors}
        floorBuiltUpAreas={floorBuiltUpAreas}
        floorData={enrichedFloorData}
        sectionCuts={sectionCuts}
        setSectionCuts={setSectionCuts}
        elevationSides={elevationSides}
        setElevationSides={setElevationSides}
        
        frontMos={coverageType === "100_PERCENT" ? 0 : setbackInputs.front}
        rearMos={coverageType === "100_PERCENT" ? 0 : setbackInputs.rear}
        leftMos={coverageType === "100_PERCENT" ? 0 : setbackInputs.left}
        rightMos={coverageType === "100_PERCENT" ? 0 : setbackInputs.right}
        setFrontMos={(val) => setSetbackInputs(prev => ({ ...prev, front: val }))}
        setRearMos={(val) => setSetbackInputs(prev => ({ ...prev, rear: val }))}
        setLeftMos={(val) => setSetbackInputs(prev => ({ ...prev, left: val }))}
        setRightMos={(val) => setSetbackInputs(prev => ({ ...prev, right: val }))}

        floorRooms={mergedFloorRooms}

        floorSettings={floorSettings}
        floorBhkConfig={floorBhkConfig}
        planningMode={planningMode}
      />

      {isFloorModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white p-6 border border-black w-[400px] uppercase text-[9pt]">
            <h2 className="font-bold mb-4 border-b border-black pb-2 text-[11pt]">SELECT FLOORS</h2>
            <div className="space-y-2 max-h-[350px] overflow-auto mb-4">
              {[...DEFAULT_FLOORS, ...EXTRA_FLOORS].map((floor) => (
                <label key={floor} className="flex items-center gap-3 cursor-pointer p-2 border-b">
                  <input type="checkbox" checked={tempSelectedFloors.includes(floor)} onChange={() => setTempSelectedFloors(prev => prev.includes(floor) ? prev.filter(f => f !== floor) : [...prev, floor])} />
                  {floor}
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-3 mt-4">
              <button className="border border-black px-4 py-2 cursor-pointer hover:bg-gray-100" onClick={() => setIsFloorModalOpen(false)}>CANCEL</button>
              <button className="bg-black text-white px-4 py-2 font-bold cursor-pointer hover:bg-gray-800" onClick={() => {
                const sortedFloors = [...tempSelectedFloors].sort((a, b) => FLOOR_SEQUENCE.indexOf(a) - FLOOR_SEQUENCE.indexOf(b));
                // ✅ Hatayi hui floor / tower ka purana data bhi hatao, warna dobara add karne par
                // purane rooms / dimension wapas aa jate the aur saved inputs me bhi chale jate the.
                const removed = selectedFloors.filter(f => !sortedFloors.includes(f));
                if (removed.length > 0) {
                  const drop = <T,>(prev: Record<string, T>): Record<string, T> => {
                    const next = { ...prev };
                    removed.forEach(f => { delete next[f]; });
                    return next;
                  };
                  setFloorData(drop);
                  setFloorRooms(drop);
                  setFloorBhkConfig(drop);
                  setFloorSettings(drop);
                  if (removed.includes(roomEditorFloor || "")) setRoomEditorFloor(null);
                  if (removed.includes(settingsFloor || "")) setSettingsFloor(null);
                }
                setSelectedFloors(sortedFloors);
                sortedFloors.forEach(f => ensureFloorRooms(f));
                setIsFloorModalOpen(false);
              }}>ADD SELECTED</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}