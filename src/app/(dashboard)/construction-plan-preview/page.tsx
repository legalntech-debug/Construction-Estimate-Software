'use client';

import { useSignChoice } from "@/lib/useSignChoice";
import SignChoiceBar from "@/components/SignChoiceBar";
import { saveIssuedPdf } from "@/lib/issuedPdf";
import { signPdfIfPossible, SIGN_RECTS } from "@/lib/signClient";
import React, { useEffect, useLayoutEffect, useState, useMemo, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import CadFloorElevationRenderer from "../construction-plan/components/CadFloorElevationRenderer";
import PlotPolygonRenderer from "../construction-plan/components/PlotPolygonRenderer";
import BoundaryLabels from "../construction-plan/components/BoundaryLabels";
import RoadRenderer from "../construction-plan/components/RoadRenderer";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";
import PaymentGateway from "./components/PaymentGateway";
import { MakeEstimateButton } from "@/app/components/CaseHandoffButtons";
import { useDimsVisible, setDimsVisible } from "../construction-plan/components/dimVisibility";
import { buildPlanPdf, downloadBlob, sharePdf } from "./planPdf";

export default function ConstructionPlanPreview() {
  const router = useRouter();
  const { currentUser } = useAuth();
  const [planData, setPlanData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refNo, setRefNo] = useState<string>("DRAFT");
  const [userState, setUserState] = useState<string>("MADHYA PRADESH");
  const [userCategory, setUserCategory] = useState<string>("INDIVIDUAL USER");
  const [screenshotBlocker, setScreenshotBlocker] = useState(false);
  const dimsOn = useDimsVisible();   // v8: dimensions show / hide

  // ✅ Mobile detection + REAL viewport size (px)
  //   Pehle wrapper `100vh x 100vw` (CSS units) se rotate hota tha. Mobile browser me vh/vw first paint par
  //   address-bar / in-app-browser / orientation ke karan galat hota hai aur resize par update nahi hota ->
  //   page adhura (screenshot jaisa) dikhta tha, refresh karne par theek hota tha.
  //   Ab size JS se measure hota hai (innerWidth/innerHeight/visualViewport) aur resize / orientationchange /
  //   pageshow / visibilitychange / load par + mount ke baad kuch timers par dobara measure hota hai.
  const [isMobile, setIsMobile] = useState(false);
  const [vp, setVp] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const sentinelRef = useRef<HTMLDivElement | null>(null);   // v8: fixed inset-0 hidden div - uska asli size hi screen ka size (ResizeObserver se track)
  const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;
  useIsoLayoutEffect(() => {
    let alive = true;
    const read = () => {
      if (!alive) return;
      const sr = sentinelRef.current?.getBoundingClientRect();
      if (sr && sr.width > 50 && sr.height > 50) {
        const sw = Math.round(sr.width), sh = Math.round(sr.height);
        setIsMobile(sw < 1024);
        setVp((p) => (p.w === sw && p.h === sh ? p : { w: sw, h: sh }));
        return;
      }
      const vv = window.visualViewport;
      const w = Math.round(Math.max(window.innerWidth || 0, 0) || (vv ? vv.width : 0) || document.documentElement.clientWidth || 0);
      const h = Math.round(Math.max(window.innerHeight || 0, 0) || (vv ? vv.height : 0) || document.documentElement.clientHeight || 0);
      if (!w || !h) return;
      setIsMobile(w < 1024);
      setVp((p) => (p.w === w && p.h === h ? p : { w, h }));
    };
    read();
    const onVis = () => { if (document.visibilityState === "visible") read(); };
    // orientation change ke baad browser size kuch der baad settle karta hai
    const onOrient = () => { read(); [120, 350, 800].forEach((t) => setTimeout(read, t)); };
    window.addEventListener("resize", read);
    window.addEventListener("orientationchange", onOrient);
    window.addEventListener("pageshow", read);
    window.addEventListener("load", read);
    document.addEventListener("visibilitychange", onVis);
    window.visualViewport?.addEventListener("resize", read);
    const timers = [60, 200, 500, 1000, 2000].map((t) => setTimeout(read, t));
    return () => {
      alive = false;
      timers.forEach(clearTimeout);
      window.removeEventListener("resize", read);
      window.removeEventListener("orientationchange", onOrient);
      window.removeEventListener("pageshow", read);
      window.removeEventListener("load", read);
      document.removeEventListener("visibilitychange", onVis);
      window.visualViewport?.removeEventListener("resize", read);
    };
  }, []);

  // v8: sentinel size badalte hi (address bar hide/show, in-app browser expand, rotate) viewport dobara measure - half-screen bug ka pakka ilaaj
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const apply = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 50 && r.height > 50) {
        const w = Math.round(r.width), h = Math.round(r.height);
        setIsMobile(w < 1024);
        setVp((p) => (p.w === w && p.h === h ? p : { w, h }));
      }
    };
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    apply();
    const iv = setInterval(apply, 1500);      // kuch in-app browsers resize event nahi dete
    return () => { ro.disconnect(); clearInterval(iv); };
  }, [loading]);

  // ============================================================
  // LOAD PLAN DATA
  // ============================================================
  useEffect(() => {
    try {
      const rawData =
        localStorage.getItem("constructionPlanData") ||
        localStorage.getItem("construction_plan_preview_data") ||
        localStorage.getItem("CONSTRUCTION_PLAN_INPUT");
      if (rawData) setPlanData(JSON.parse(rawData));
    } catch (err) {
      
    } finally {
      setLoading(false);
    }
  }, []);

   // ============================================================
  // ✅ REOPEN DETECTION — ab 60-day / 15% rule bhi handle karta hai
  //    (Exact hash match nahi — refNo DRAFT nahi hoga agar savedRef hai.
  //    PaymentGateway khud checkReprintStatus() se verify karega.)
  // ============================================================
  useEffect(() => {
    if (!planData) return;
    try {
      const savedRefNo = localStorage.getItem("constructionPlanRefNo");
      const reopenFlag = localStorage.getItem("constructionPlanReopen");

      

      // ✅ CASE 1: Explicit reopen flag (verify/dashboard page se aaya) → ref restore
      if (reopenFlag === "true" && savedRefNo && savedRefNo !== "DRAFT") {
        
        setRefNo(savedRefNo);
        localStorage.removeItem("constructionPlanReopen");
        return;
      }

      // ✅ CASE 2: savedRef maujood hai → usi ko use karo.
      //    PaymentGateway.tsx me checkReprintStatus() khud decide karega:
      //      - same data / ≤15% change / 60 din ke andar → direct print (no charge)
      //      - >15% change ya 60+ din → naya payment
      //    Isliye yahan ref delete MAT karo, warna reuse check skip ho jayega.
      if (savedRefNo && savedRefNo !== "DRAFT") {
        
        setRefNo(savedRefNo);
        return;
      }

      // ✅ CASE 3: Koi saved ref nahi → fresh DRAFT
      
      setRefNo("DRAFT");
    } catch (err) {
      
      setRefNo("DRAFT");
    }
  }, [planData]);

  // ============================================================
  // FETCH USER PROFILE
  // ============================================================
  useEffect(() => {
    const fetchUserProfile = async () => {
      if (!currentUser?.id) return;
      try {
        const { data } = await supabase
          .from("profiles")
          .select("state, user_type, role")
          .eq("id", currentUser.id)
          .maybeSingle();
        if (data?.state) setUserState(data.state);
        const category = data?.user_type || data?.role || "INDIVIDUAL USER";
        setUserCategory(category.toUpperCase());
      } catch (err) {
        
      }
    };
    fetchUserProfile();
  }, [currentUser]);

  // ============================================================
  // REF NO GENERATOR
  // ============================================================
  const generateRefNo = useCallback(async (): Promise<string> => {
    try {
      const now = new Date();
      const fy = (now.getMonth() + 1) >= 4
        ? `${String(now.getFullYear()).slice(-2)}-${String(now.getFullYear() + 1).slice(-2)}`
        : `${String(now.getFullYear() - 1).slice(-2)}-${String(now.getFullYear()).slice(-2)}`;
      const firstName = (currentUser?.full_name || "GUEST").split(' ')[0].toUpperCase();
      // ✅ GLOBAL counter (DB sequence). Pehle yahan service_records ka count liya jata tha, lekin
      // RLS ki wajah se har user ko sirf apni rows dikhti thi -> P-number har user ka alag chalta tha.
      // next_construction_plan_seq() SECURITY DEFINER hai aur atomic hai (do user ek hi number nahi pate).
      const { data: seqVal, error: seqErr } = await supabase.rpc("next_construction_plan_seq");
      if (seqErr || seqVal === null || seqVal === undefined) {
        throw seqErr || new Error("next_construction_plan_seq returned empty");
      }
      const globalSeq = Number(seqVal);
      const formattedSeq = `P${String(globalSeq).padStart(3, '0')}`;
      return `LnT/${fy}/${firstName}/${formattedSeq}`;
    } catch (err) {
      
      const now = new Date();
      const fy = `${String(now.getFullYear()).slice(-2)}-${String(now.getFullYear() + 1).slice(-2)}`;
      // Fallback: kabhi P001 mat do (primary key ref_no collide hoga aur payment ke baad save fail hoga).
      // Unique timestamp-based number; SQL setup (next_construction_plan_seq) hone par ye kabhi nahi chalega.
      const fbName = (currentUser?.full_name || "GUEST").split(' ')[0].toUpperCase();
      return `LnT/${fy}/${fbName}/P${String(Date.now()).slice(-7)}`;
    }
  }, [currentUser]);

  // ============================================================
  // DATA DESTRUCTURING
  // ============================================================
  const {
    customerName = "N/A",
    propertyAddress = "N/A",
    plotArea = 1000,
    boundaries = { north: "—", south: "—", east: "—", west: "—" },
    dimensions = null,
    plotDimensions = null,
    dimDetails = null,
    roadFacingOption,
    totalFloors = 1,
    selectedFloors = ["GROUND FLOOR"],
    measurementUnit = "FEET",
    roadWidthNorth = 20,
    roadWidthSouth = 15,
    roadWidthEast = 15,
    roadWidthWest = 15,
    frontMos = 0,
    rearMos = 0,
    leftMos = 0,
    rightMos = 0,
    floorRooms = {},
  } = planData || {};

  const activeRoadFacing = roadFacingOption || "ROAD SIDE NOT SPECIFIED";

  const resolveDimension = (key: "A" | "B" | "C" | "D"): number => {
    if (dimensions?.[key] !== undefined && Number(dimensions[key]) > 0) return Number(dimensions[key]);
    if (plotDimensions?.[key] !== undefined && Number(plotDimensions[key]) > 0) return Number(plotDimensions[key]);
    if (dimDetails?.[key] !== undefined) {
      const ft = Number(dimDetails[key]?.ft || 0);
      const inch = Number(dimDetails[key]?.in || 0);
      const total = ft + inch / 12;
      if (total > 0) return total;
    }
    return 0;
  };

  const rawDimA = resolveDimension("A");
  const rawDimB = resolveDimension("B");
  const rawDimC = resolveDimension("C");
  const rawDimD = resolveDimension("D");

  const fallbackFromFloorData = (() => {
    const fd = planData?.floorData || {};
    const gf = fd["GROUND FLOOR"] || {};
    return { w: Number(gf.width) || 0, l: Number(gf.length) || 0 };
  })();

  const dimA = rawDimA > 0 ? rawDimA : (fallbackFromFloorData.w > 0 ? fallbackFromFloorData.w : (Number(dimensions?.width) || Number(plotDimensions?.width) || 20));
  const dimB = rawDimB > 0 ? rawDimB : dimA;
  const dimC = rawDimC > 0 ? rawDimC : (fallbackFromFloorData.l > 0 ? fallbackFromFloorData.l : (Number(dimensions?.length) || Number(plotDimensions?.length) || 50));
  const dimD = rawDimD > 0 ? rawDimD : dimC;

  const safePlotArea = Number(plotArea) > 0 ? Number(plotArea) : (dimA * dimC);

  const pickNum = (...vals: any[]): number => {
    for (const v of vals) { const n = Number(v); if (Number.isFinite(n) && n > 0) return n; }
    return 0;
  };
  let fMos = pickNum(frontMos, planData?.sideMos?.A, planData?.mos?.A, planData?.mos?.front, planData?.frontMOS, planData?.front_mos, planData?.plotDimensions?.frontMos);
  const rMos = pickNum(rearMos, planData?.sideMos?.B, planData?.mos?.B, planData?.mos?.rear, planData?.rearMOS, planData?.rear_mos, planData?.plotDimensions?.rearMos);
  const lMos = pickNum(leftMos, planData?.sideMos?.C, planData?.mos?.C, planData?.mos?.left, planData?.leftMOS, planData?.left_mos, planData?.plotDimensions?.leftMos);
  const rtMos = pickNum(rightMos, planData?.sideMos?.D, planData?.mos?.D, planData?.mos?.right, planData?.rightMOS, planData?.right_mos, planData?.plotDimensions?.rightMos);
  // FALLBACK: MOS data localStorage me save nahi hua, par ground floor plot se chhota hai -> front MOS maano
  if (fMos === 0 && rMos === 0 && lMos === 0 && rtMos === 0) {
    const gfRaw = planData?.floorData?.["GROUND FLOOR"] || {};
    let gW = Number(gfRaw.width) || 0, gL = Number(gfRaw.length) || 0;
    if (gW > gL) { const t = gW; gW = gL; gL = t; }
    if (gL > 0 && gL < dimC - 0.01) fMos = Math.round((dimC - gL) * 100) / 100;
  }
  if (typeof window !== "undefined" && planData) {
    
  }

  const builtWidth = dimA - lMos - rtMos;
  const builtLength = dimC - fMos - rMos;

  const scale = 5;

  const bottomWidth = dimA * scale;
  const topWidth = dimB * scale;
  const heightLeft = dimC * scale;
  const heightRight = dimD * scale;

  const pBottomLeft = { x: -bottomWidth / 2, y: heightLeft / 2 };
  const pBottomRight = { x: bottomWidth / 2, y: heightLeft / 2 };
  const pTopLeft = { x: -topWidth / 2, y: -heightLeft / 2 };
  const pTopRight = { x: topWidth / 2, y: -heightRight / 2 };

  const correctedPoints = [pTopLeft, pTopRight, pBottomRight, pBottomLeft];
  const xs = correctedPoints.map(p => p.x);
  const ys = correctedPoints.map(p => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  const builtUpPoints = useMemo(() => {
    const mosFront = fMos * scale;
    const mosBack = rMos * scale;
    const mosLeft = lMos * scale;
    const mosRight = rtMos * scale;
    const isFullPlot = fMos === 0 && rMos === 0 && lMos === 0 && rtMos === 0;
    if (isFullPlot) return correctedPoints;
    return [
      { x: pTopLeft.x + mosLeft, y: pTopLeft.y + mosBack },
      { x: pTopRight.x - mosRight, y: pTopRight.y + mosBack },
      { x: pBottomRight.x - mosRight, y: pBottomRight.y - mosFront },
      { x: pBottomLeft.x + mosLeft, y: pBottomLeft.y - mosFront }
    ];
  }, [pTopLeft, pTopRight, pBottomRight, pBottomLeft, fMos, rMos, lMos, rtMos, scale]);

  // ============================================================
  // AUTO-FIT VIEWBOX
  // ============================================================
  const autoFitViewBox = useMemo(() => {
    const plotW = Math.max(bottomWidth, topWidth);
    const plotH = Math.max(heightLeft, heightRight);
    const baseGap = 60 * scale;
    const interFloorGap = 15 * scale;
    const rowHeightGap = plotH + 25 * scale;
    const MANUAL_ELEV_Y_OFFSET = -25 * scale;
    const sectionGap = 40 * scale;
    const floorCount = (selectedFloors || []).length || 1;
    const itemsPerRow = floorCount > 6 ? 4 : 3;

    let leftmostX = Infinity;
    let topmostY = Infinity;
    for (let i = 0; i < floorCount; i++) {
      const rowIndex = Math.floor(i / itemsPerRow);
      const colIndex = rowIndex % 2 === 0 ? (itemsPerRow - 1) - (i % itemsPerRow) : (i % itemsPerRow);
      const shiftX = baseGap + (colIndex * (plotW + interFloorGap));
      const shiftY = rowIndex * rowHeightGap;
      const minX = -(plotW / 2) - shiftX;
      const minY = -(plotH / 2) - shiftY;
      if (minX < leftmostX) leftmostX = minX;
      if (minY < topmostY) topmostY = minY;
    }

    const elevationStartX = leftmostX;
    const elevationRowStartY = topmostY + MANUAL_ELEV_Y_OFFSET;
    const plotLeftX = elevationStartX - 30;
    const tableRightX = elevationStartX + plotW + sectionGap + plotH + 30; // structural table hata di gayi
    const tableTopY = elevationRowStartY - 30;
    const maxRows = Math.ceil(floorCount / itemsPerRow);
    const plotBottomY = topmostY + (maxRows - 1) * rowHeightGap + plotH / 2 + 40;
    const drawingW = tableRightX - plotLeftX;
    const drawingH = plotBottomY - tableTopY;
    const drawingCenterX = (plotLeftX + tableRightX) / 2;
    const drawingCenterY = (tableTopY + plotBottomY) / 2;
    const finalCenterX = drawingCenterX;
    const finalCenterY = drawingCenterY;
    const targetAspect = 1.18;
    const currentAspect = drawingW / drawingH;
    let finalW = drawingW;
    let finalH = drawingH;
    if (currentAspect < targetAspect) finalW = drawingH * targetAspect;
    else finalH = drawingW / targetAspect;
    const finalX = finalCenterX - finalW / 2;
    const finalY = finalCenterY - finalH / 2;
    const pad = 5;
    return { x: finalX - pad, y: finalY - pad, w: finalW + pad * 2, h: finalH + pad * 2 };
  }, [bottomWidth, topWidth, heightLeft, heightRight, scale, selectedFloors]);

  const roadOptUpper = (activeRoadFacing || "").toUpperCase();
  const activeNorth = roadOptUpper.includes("NORTH") || roadOptUpper.includes("ALL") || roadOptUpper.includes("MULTI") || roadOptUpper.includes("CORNER");
  const activeSouth = roadOptUpper.includes("SOUTH") || roadOptUpper.includes("ALL") || roadOptUpper.includes("MULTI") || roadOptUpper.includes("CORNER");
  const activeEast = roadOptUpper.includes("EAST") || roadOptUpper.includes("ALL") || roadOptUpper.includes("MULTI") || roadOptUpper.includes("CORNER");
  const activeWest = roadOptUpper.includes("WEST") || roadOptUpper.includes("ALL") || roadOptUpper.includes("MULTI");

  const currentNorthRoad = Number(roadWidthNorth) || 15;
  const currentSouthRoad = Number(roadWidthSouth) || 15;
  const currentEastRoad = Number(roadWidthEast) || 15;
  const currentWestRoad = Number(roadWidthWest) || 15;
  const activeRoadWidth = roadOptUpper.includes("NORTH") ? currentNorthRoad : currentSouthRoad;

  const normalizedSelectedFloors = useMemo(() => {
    if (Array.isArray(selectedFloors) && selectedFloors.length > 0) return selectedFloors;
    return ["GROUND FLOOR"];
  }, [selectedFloors]);

  const normalizedFloorData = useMemo(() => {
    const rawFloorData = planData?.floorData || {};
    const result: Record<string, any> = {};
    normalizedSelectedFloors.forEach((floorKey: string) => {
      const isTower = floorKey.toUpperCase().includes("TOWER") || floorKey.toUpperCase().includes("MUMTY");
      const fData = rawFloorData[floorKey] || {};
      let fW = Number(fData.width) || builtWidth;
      let fL = Number(fData.length) || builtLength;
      if (isTower) {
        fW = Math.min(10, builtWidth);
        fL = Math.min(10, builtLength);
      } else if (floorKey.toUpperCase().includes("GROUND") && fW > fL && fL <= builtWidth) {
        const temp = fW; fW = fL; fL = temp;
      }
      result[floorKey] = {
        width: fW, length: fL,
        area: Number(fData.area) || (fW * fL),
        rooms: fData.rooms || [],
        isValid: true, ...fData,
      };
    });
    return result;
  }, [planData, normalizedSelectedFloors, builtWidth, builtLength]);

  const computedFloorWiseTotal = useMemo(() => {
    let total = 0;
    normalizedSelectedFloors.forEach((floor: string) => {
      const floorInfo = normalizedFloorData[floor] || {};
      const floorArea = Number(floorInfo.area) || (Number(floorInfo.width) * Number(floorInfo.length)) || 0;
      total += floorArea;
    });
    return total;
  }, [normalizedSelectedFloors, normalizedFloorData]);

  const selectedClientNameFromData = planData?.selectedClientName || planData?.clientName || "";
  const representativeFromData = planData?.representative || "";
  const cityDistrictFromData = planData?.cityName || planData?.city_district || "";
  const plotShapeFromData = planData?.plotShape || "RECTANGLE";

  // ============================================================
  // PAYMENT GATEWAY
  // ============================================================
  const payment = PaymentGateway({
    refNo: refNo || "DRAFT",
    refNoGenerator: generateRefNo,
    caseType: "CONSTRUCTION_PLAN",
    stateName: userState,
    pricingItem: "map",
    userCategory: userCategory,
    customerName: customerName,
    propertyAddress: propertyAddress,
    clientName: selectedClientNameFromData,
    representative: representativeFromData,
    formSnapshot: {
      ...(planData || {}),
      customerName: customerName || planData?.customerName || "",
      propertyAddress: propertyAddress || planData?.propertyAddress || "",
      selectedClientName: selectedClientNameFromData,
      representative: representativeFromData,
      plotShape: plotShapeFromData,
      roadFacingOption: activeRoadFacing,
      plotArea: safePlotArea,
      plotDimensions: {
        ...(planData?.plotDimensions || {}),
        A: dimA, B: dimB, C: dimC, D: dimD,
        width: dimA, length: dimC, area: dimA * dimC,
      },
      dimDetails: planData?.dimDetails || {},
      selectedFloors: normalizedSelectedFloors,
      floorData: planData?.floorData || {},
      floorRooms: planData?.floorRooms || {},
      boundaries: {
        north: boundaries.north || "",
        south: boundaries.south || "",
        east: boundaries.east || "",
        west: boundaries.west || "",
      },
      measurementUnit: measurementUnit,
      coverageType: planData?.coverageType || "100_PERCENT",
      parkingSide: planData?.parkingSide || "SOUTH",
      planningMode: planData?.planningMode || "AUTO",
      floorSettings: planData?.floorSettings || {},
      totalFloors: normalizedSelectedFloors.length,
    },
    extraFields: {
      property_type: "HOUSE",
      deed_type: "CONSTRUCTION_PLAN",
      plot_area: safePlotArea || null,
      plot_area_unit: measurementUnit || "SQFT",
      road_side: activeRoadFacing,
      plot_shape: plotShapeFromData,
      ground_coverage: planData?.coverageType || "",
      total_builtup_area: computedFloorWiseTotal,
      customer_name: customerName || null,
      property_address: propertyAddress || null,
      client_name: selectedClientNameFromData || null,
      representative: representativeFromData || null,
      city_district: cityDistrictFromData || null,
      boundary_east: boundaries.east || null,
      boundary_west: boundaries.west || null,
      boundary_north: boundaries.north || null,
      boundary_south: boundaries.south || null,
      floor_details: planData?.floorData || normalizedFloorData,
      // ✅ Input form ka FEE (AUTO = client se fetch hui fee, MANUAL = user ki daali fee).
      // Dono case me input page `manualFee` me effective fee rakhta hai. Pehle yahan fee_mode
      // hardcoded "Auto" tha aur user_payment kabhi set nahi hota tha (0 hi jata tha).
      // extraFields PaymentGateway me last me spread hota hai, isliye ye har save/update
      // (naya payment, admin bypass, reprint sync) me user_payment ko override karega.
      user_payment: Math.max(0, Number(planData?.manualFee) || 0),
      fee_mode: String(planData?.feeMode || "AUTO").toUpperCase() === "MANUAL" ? "Manual" : "Auto",
    },
    onPaymentSuccess: (paymentId, orderId, finalRefNo) => {
      
      if (finalRefNo) {
        setRefNo(finalRefNo);
        try { localStorage.setItem("constructionPlanRefNo", finalRefNo); } catch {}
      }
    },
    onPaymentError: (error) => void 0,
  });

  const canPrint = payment.isPaid || payment.isAdminUser;

  // ============================================================
  // 🛡️ STRICT PRINT PROTECTION + SCREENSHOT BLOCKER
  // ============================================================
  useEffect(() => {
    if (canPrint) {
      document.body.classList.add("paid-user");
      return () => document.body.classList.remove("paid-user");
    }
    document.body.classList.remove("paid-user");

    const blockKeys = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      const shift = e.shiftKey;

      if (ctrl && k === "p") { e.preventDefault(); e.stopPropagation(); alert("🔒 Payment required to print."); return false; }
      if (ctrl && k === "s") { e.preventDefault(); return false; }
      if (ctrl && k === "u") { e.preventDefault(); return false; }
      if (ctrl && shift && (k === "i" || k === "j" || k === "c")) { e.preventDefault(); return false; }
      if (k === "f12") { e.preventDefault(); return false; }
      if (ctrl && k === "a") { e.preventDefault(); return false; }
      if (ctrl && k === "c") { e.preventDefault(); return false; }
      if (ctrl && shift && k === "s") { e.preventDefault(); return false; }
      if (ctrl && shift && ["3", "4", "5"].includes(k)) {
        e.preventDefault();
        setScreenshotBlocker(true);
        setTimeout(() => setScreenshotBlocker(false), 2000);
        return false;
      }
      if (k === "printscreen") {
        e.preventDefault();
        navigator.clipboard.writeText("").catch(() => {});
        setScreenshotBlocker(true);
        setTimeout(() => setScreenshotBlocker(false), 2000);
        return false;
      }
    };

    const blockContext = (e: MouseEvent) => { e.preventDefault(); return false; };
    const blockPrintEvent = (e: Event) => { e.preventDefault(); return false; };
    const blockCopy = (e: ClipboardEvent | DragEvent) => { e.preventDefault(); return false; };

    const onBlur = () => {
      setScreenshotBlocker(true);
      setTimeout(() => setScreenshotBlocker(false), 1500);
    };

    window.addEventListener("keydown", blockKeys, true);
    window.addEventListener("contextmenu", blockContext, true);
    window.addEventListener("beforeprint", blockPrintEvent, true);
    document.addEventListener("copy", blockCopy as any, true);
    document.addEventListener("cut", blockCopy as any, true);
    document.addEventListener("dragstart", blockCopy as any, true);
    window.addEventListener("blur", onBlur);

    return () => {
      window.removeEventListener("keydown", blockKeys, true);
      window.removeEventListener("contextmenu", blockContext, true);
      window.removeEventListener("beforeprint", blockPrintEvent, true);
      document.removeEventListener("copy", blockCopy as any, true);
      document.removeEventListener("cut", blockCopy as any, true);
      document.removeEventListener("dragstart", blockCopy as any, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [canPrint]);

  // ============================================================
  // SERVER-SIDE VERIFY
  // ============================================================
  const verifyPaidOnServer = useCallback(async (): Promise<boolean> => {
    try {
      if (!refNo || refNo === "DRAFT") return false;
      if (payment.isAdminUser) return true;
      const { data, error } = await supabase
        .from("service_records")
        .select("payment_status, razorpay_payment_id")
        .eq("ref_no", refNo)
        .maybeSingle();
      if (error) {  return false; }
      const isPaid = data?.payment_status === "paid" && Boolean(data?.razorpay_payment_id) && data.razorpay_payment_id !== "ADMIN_FREE";
      
      return isPaid;
    } catch (err) {
      
      return false;
    }
  }, [refNo, payment.isAdminUser]);

  // ============================================================
  // 📄 PDF (Print / Download / Share) — mobile + desktop me same A4 landscape
  // ============================================================
  const [pdfBusy, setPdfBusy] = useState<null | "print" | "download" | "share">(null);
  const sc = useSignChoice("constructionPlan");
  const pdfFileName = `Construction_Plan_${String(refNo || "DRAFT").replace(/[^A-Za-z0-9_-]+/g, "_")}.pdf`;

  const makePdf = useCallback(async (): Promise<Blob | null> => {
    const verified = await verifyPaidOnServer();
    if (!verified) { alert("🔒 Server verification failed."); return null; }
    // ✅ Reopen + edit ke baad latest plan DB record me save karo (pehle sirf print hota tha)
    const saved = await payment.syncPaidRecord();
    if (!saved) alert("⚠️ The latest changes could not be saved to the server. Check your internet connection and print again.");
    const __raw = await buildPlanPdf({ isMobile, title: pdfFileName });
    const __b = __raw ? await signPdfIfPossible(__raw, refNo, SIGN_RECTS.landscape, "Construction plan approved") : __raw;
    saveIssuedPdf(refNo, __b);
    return __b;
  }, [verifyPaidOnServer, payment.syncPaidRecord, isMobile, pdfFileName]);

  const handleDownloadPdf = useCallback(async () => {
    if (!canPrint || pdfBusy) return;
    try {
      setPdfBusy("download");
      const blob = await makePdf();
      if (blob) downloadBlob(blob, pdfFileName);
    } catch (e) {
      
      alert("There was a problem creating the PDF. Please try again.");
    } finally { setPdfBusy(null); }
  }, [canPrint, pdfBusy, makePdf, pdfFileName]);

  const handleSharePdf = useCallback(async () => {
    if (!canPrint || pdfBusy) return;
    try {
      setPdfBusy("share");
      const blob = await makePdf();
      if (!blob) return;
      const res = await sharePdf(
        blob, pdfFileName, "Construction Plan",
        `Construction plan (Ref: ${refNo}) — LNT Consultant`
      );
      if (res === "unsupported") {
        // Browser file-share support nahi karta -> PDF download kar do
        downloadBlob(blob, pdfFileName);
        alert("The PDF has been downloaded. You can now attach it in Gmail / WhatsApp and send it.");
      }
    } catch (e) {
      
      alert("There was a problem sharing the PDF. Please try again.");
    } finally { setPdfBusy(null); }
  }, [canPrint, pdfBusy, makePdf, pdfFileName, refNo]);

  // Mobile par window.print() page ko A4 me fit nahi karta -> PDF banakar kholte hain
  // (user viewer se print / save kar sakta hai, drawing desktop jaisi hi aayegi)
  const handleMobilePrint = useCallback(async () => {
    const w = window.open("", "_blank"); // user-gesture ke andar hi kholna zaroori hai
    try {
      if (w) w.document.write("<p style='font-family:sans-serif;padding:16px'>Preparing PDF…</p>");
      setPdfBusy("print");
      const blob = await makePdf();
      if (!blob) { w?.close(); return; }
      if (w) w.location.href = URL.createObjectURL(blob);
      else downloadBlob(blob, pdfFileName);
    } catch (e) {
      
      w?.close();
      alert("There was a problem creating the PDF. Please try again.");
    } finally { setPdfBusy(null); }
  }, [makePdf, pdfFileName]);

    const handlePrintClick = useCallback(async () => {
    // ✅ Reuse check pending ho to wait karo
    if (payment.reuseChecking) return;

    if (!canPrint) { payment.handlePayment(); return; }
    if (isMobile) { await handleMobilePrint(); return; }
    const verified = await verifyPaidOnServer();
    if (!verified) { alert("🔒 Server verification failed."); return; }
    // ✅ Print se pehle latest edited plan save karo
    const saved = await payment.syncPaidRecord();
    if (!saved) alert("⚠️ The latest changes could not be saved to the server. Check your internet connection and print again.");
    setTimeout(() => window.print(), 200);
  }, [payment.reuseChecking, canPrint, payment, verifyPaidOnServer, isMobile, handleMobilePrint]);

  // ============================================================
  // PRINT FIT
  // ============================================================
  const drawingRef = useRef<SVGGElement | null>(null);
  const [contentBox, setContentBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  useEffect(() => {
    if (loading) return;
    let alive = true;
    let raf = 0;
    const measure = () => {
      if (!alive) return;
      const g = drawingRef.current;
      if (!g) return;
      try {
        const rootCtm = g.getCTM();
        if (!rootCtm) return;
        const inv = rootCtm.inverse();
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const els = g.querySelectorAll("line,path,polyline,polygon,rect,circle,ellipse,text,image");
        els.forEach((node) => {
          const el = node as unknown as SVGGraphicsElement;
          // hatch lines clip hote hain par bbox badha dete hain -> ignore
          if (el.tagName.toLowerCase() === "line" && el.closest("[clip-path]")) return;
          if (el.closest("defs,clipPath,pattern,marker,mask")) return;
          let bb: DOMRect;
          try { bb = el.getBBox(); } catch { return; }
          if (!Number.isFinite(bb.x) || (bb.width === 0 && bb.height === 0)) return;
          const ctm = el.getCTM();
          if (!ctm) return;
          const m = inv.multiply(ctm);
          const pts = [
            [bb.x, bb.y], [bb.x + bb.width, bb.y],
            [bb.x, bb.y + bb.height], [bb.x + bb.width, bb.y + bb.height],
          ];
          pts.forEach(([px, py]) => {
            const tx = m.a * px + m.c * py + m.e;
            const ty = m.b * px + m.d * py + m.f;
            if (tx < x0) x0 = tx; if (tx > x1) x1 = tx;
            if (ty < y0) y0 = ty; if (ty > y1) y1 = ty;
          });
        });
        const w = x1 - x0, h = y1 - y0;
        if (![x0, y0, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return;
        setContentBox((prev) =>
          prev && Math.abs(prev.x - x0) < 0.5 && Math.abs(prev.y - y0) < 0.5 &&
          Math.abs(prev.w - w) < 0.5 && Math.abs(prev.h - h) < 0.5
            ? prev : { x: x0, y: y0, w, h }
        );
      } catch {}
    };
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    schedule();
    const timers = [150, 400, 900, 1800, 3500].map((t) => setTimeout(measure, t));
    // renderer baad me draw kare to bhi dobara measure ho
    let mo: MutationObserver | null = null;
    if (drawingRef.current && typeof MutationObserver !== "undefined") {
      mo = new MutationObserver(schedule);
      mo.observe(drawingRef.current, { childList: true, subtree: true, attributes: true });
    }
    window.addEventListener("beforeprint", measure);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
      mo?.disconnect();
      window.removeEventListener("beforeprint", measure);
    };
  }, [loading, planData, floorRooms, normalizedSelectedFloors, normalizedFloorData, canPrint, measurementUnit]);

  const viewBoxFit = useMemo(() => {
    if (!contentBox) return autoFitViewBox;
    const pad = Math.max(8, Math.max(contentBox.w, contentBox.h) * 0.012);
    const baseH = contentBox.h + pad * 2;
    // header bar (top) drawing ke upar na aaye; unpaid me red footer bar bhi alag jagah le
    const topExtra = baseH * 0.06;
    const bottomExtra = canPrint ? 0 : baseH * 0.07;
    return {
      x: contentBox.x - pad,
      y: contentBox.y - pad - topExtra,
      w: contentBox.w + pad * 2,
      h: baseH + topExtra + bottomExtra,
    };
  }, [contentBox, autoFitViewBox, canPrint]);

  // ============================================================
  // DYNAMIC SHEET SIZE
  // ============================================================
  const sheet = useMemo(() => {
    const MARGIN = 4, GAP = 3, PAD = 2, SIDEBAR = 66;
    const MIN_W = 297, TARGET_MM_PER_UNIT = 0.18;
    // sidebar ki content (wrapped name/address, floors, boundaries) poori aaye isliye height estimate
    const LINE_CH = 24;
    const nameLines = Math.max(1, Math.ceil(String(customerName || "").length / LINE_CH));
    const addrLines = Math.max(1, Math.ceil(String(propertyAddress || "").length / LINE_CH));
    const extraLines = cityDistrictFromData ? 1 : 0;
    const boundLines = 0;
    const floorsCount = (normalizedSelectedFloors || []).length || 1;
    const sidebarNeedMM = 140 + floorsCount * 5.5 + (nameLines + addrLines + extraLines + boundLines) * 3.6;
    const MIN_SHEET_H_MM = Math.max(210, Math.ceil(sidebarNeedMM + 2 * MARGIN + 2 * PAD));
    const MAX_W = 841, MAX_H = 1189;
    let sheetW = MIN_W;
    let drawW = sheetW - 2 * MARGIN - SIDEBAR - GAP - 2 * PAD;
    let k = drawW / viewBoxFit.w;
    if (k < TARGET_MM_PER_UNIT) {
      k = TARGET_MM_PER_UNIT;
      drawW = viewBoxFit.w * k;
      sheetW = Math.min(MAX_W, drawW + 2 * PAD + SIDEBAR + GAP + 2 * MARGIN);
    }
    const drawH = viewBoxFit.h * k;
    const sheetH = Math.min(MAX_H, Math.max(MIN_SHEET_H_MM, drawH + 2 * PAD + 2 * MARGIN));
    const r = (v: number) => Math.round(v * 10) / 10;
    return {
      W: r(sheetW), H: r(sheetH), MARGIN, GAP, SIDEBAR,
      innerW: r(sheetW - 2 * MARGIN), innerH: r(sheetH - 2 * MARGIN),
      canvasW: r(sheetW - 2 * MARGIN - SIDEBAR - GAP),
    };
  }, [viewBoxFit, customerName, propertyAddress, cityDistrictFromData, selectedClientNameFromData, representativeFromData, boundaries, normalizedSelectedFloors]);

  // ============================================================
  // 🛡️ UNIQUE DRAFT WATERMARK TEXT
  // ============================================================
  const draftWatermarkText = useMemo(() => {
    const date = new Date().toLocaleDateString('en-IN');
    const user = currentUser?.email || "GUEST";
    return `DRAFT • NOT FOR CONSTRUCTION • ${user} • ${date}`;
  }, [currentUser]);

  // ============================================================
  // ✅ QR CODE VALUE (safe for SSR)
  // ============================================================
  const qrVerifyUrl = useMemo(() => {
    const origin = typeof window !== "undefined"
      ? window.location.origin
      : "https://your-production-domain.com";
    return `${origin}/verify-estimate?ref=${encodeURIComponent(refNo || "PENDING")}`;
  }, [refNo]);

  if (loading) {
    return (
      <div className="p-10 text-center font-bold text-black bg-white min-h-screen">
        LOADING ARCHITECTURAL CAD PREVIEW...
      </div>
    );
  }

  // Phone portrait me ho to page 90deg ghuma ke landscape sheet dikhate hain.
  // Exact px size + top-left origin: element (left = viewport width, top = 0) se rotate hota hai,
  // isse wo poori screen ko hamesha cover karta hai (vh/vw ya -50% translate par depend nahi).
  // Phone already landscape ho (w > h) to rotate nahi - normal full-screen scroll.
  const mobilePortrait = isMobile && vp.w > 0 && vp.h > vp.w;
  const mobileWrapperStyle: React.CSSProperties = isMobile
    ? (mobilePortrait
        ? {
            position: "fixed", top: 0, left: vp.w,
            width: vp.h, height: vp.w,
            transform: "rotate(90deg)", transformOrigin: "top left",
            backgroundColor: "#ffffff",
            padding: "6px", boxSizing: "border-box",
            overflow: "auto", zIndex: 40,
            WebkitOverflowScrolling: "touch",
          }
        : {
            position: "fixed", top: 0, left: 0,
            width: vp.w || "100vw", height: vp.h || "100vh",
            backgroundColor: "#ffffff",
            padding: "6px", boxSizing: "border-box",
            overflow: "auto", zIndex: 40,
            WebkitOverflowScrolling: "touch",
          })
    : {};

  return (
    <>
    <div ref={sentinelRef} aria-hidden="true" style={{ position: "fixed", top: 0, left: 0, width: "100%", height: "100%", pointerEvents: "none", visibility: "hidden", zIndex: -1 }} />
    <div
      id="print-root"
      className={
        isMobile
          ? "bg-white text-black uppercase font-sans print:p-0"
          : "min-h-screen bg-white p-3 text-black uppercase font-sans print:p-0 print:bg-white"
      }
      style={isMobile ? mobileWrapperStyle : undefined}
    >
      <style
        dangerouslySetInnerHTML={{
          __html: `
        @media print {
          @page { size: ${sheet.W}mm ${sheet.H}mm; margin: 0; }

          body:not(.paid-user) #print-root,
          body:not(.paid-user) #print-root * {
            display: none !important;
            visibility: hidden !important;
          }
          body:not(.paid-user)::after {
            content: "🔒 PAYMENT REQUIRED TO PRINT THIS DOCUMENT";
            display: block !important;
            visibility: visible !important;
            font-size: 28pt; font-weight: 900;
            text-align: center; color: #cc0000;
            padding: 80px 40px;
            position: fixed; top: 50%; left: 50%;
            transform: translate(-50%, -50%);
            background: #fff;
            border: 4px dashed #cc0000;
            width: 80%;
          }

          html, body {
            margin: 0 !important; padding: 0 !important; background: #fff !important;
            width: ${sheet.W}mm !important; height: ${sheet.H}mm !important; overflow: visible !important;
          }
          html body #print-root {
            margin: 0 !important; padding: 0 !important; background: #fff !important;
            width: ${sheet.W}mm !important; height: ${sheet.H}mm !important; min-height: 0 !important;
            position: relative !important; overflow: hidden !important;
            transform: none !important;
          }
          html body #print-root > *:not(#print-grid) { display: none !important; }
          html body #print-grid {
            display: block !important; position: relative !important;
            width: ${sheet.W}mm !important; height: ${sheet.H}mm !important; max-width: none !important;
            margin: 0 !important; padding: 0 !important; border: none !important; overflow: hidden !important;
          }
          html body #print-grid #main-cad-canvas {
            position: absolute !important;
            left: ${sheet.MARGIN}mm !important; top: ${sheet.MARGIN}mm !important;
            width: ${sheet.canvasW}mm !important; height: ${sheet.innerH}mm !important;
            min-height: 0 !important; margin: 0 !important; padding: 2mm !important;
            border: 1.5px solid #000 !important; box-sizing: border-box !important;
            display: block !important; overflow: hidden !important; page-break-inside: avoid !important;
          }
          html body #print-grid #cad-svg-wrap {
            position: relative !important; width: 100% !important; height: 100% !important;
            min-height: 0 !important; display: block !important;
          }
          html body #print-grid #cad-svg {
            position: absolute !important; left: 0 !important; top: 0 !important;
            width: 100% !important; height: 100% !important; max-height: none !important;
            aspect-ratio: auto !important; display: block !important;
          }
          html body #print-grid #main-sidebar {
            position: absolute !important;
            right: ${sheet.MARGIN}mm !important; top: ${sheet.MARGIN}mm !important;
            width: ${sheet.SIDEBAR}mm !important; height: ${sheet.innerH}mm !important;
            min-height: 0 !important; margin: 0 !important; padding: 2mm !important;
            border: 1.5px solid #000 !important; box-sizing: border-box !important;
            overflow: hidden !important; page-break-inside: avoid !important;
          }
          button { display: none !important; }
          svg text[opacity] { opacity: 0.08 !important; }
        }
      `,
        }}
      />

      {/* ✅ SCREENSHOT BLOCKER OVERLAY */}
      {screenshotBlocker && !canPrint && (
        <div className="fixed inset-0 z-[99999] bg-black flex items-center justify-center">
          <div className="text-white text-center">
            <div className="text-6xl mb-4">🔒</div>
            <div className="text-2xl font-black">SCREEN CAPTURE DETECTED</div>
            <div className="text-sm mt-2">This content is protected. Payment required.</div>
          </div>
        </div>
      )}

            {/* ACTION HEADER */}
      <div className={`${isMobile ? "max-w-full" : "max-w-[1600px] mx-auto"} flex flex-wrap justify-between items-center bg-slate-800 text-white ${isMobile ? "p-1.5 gap-1" : "p-2.5 mb-2 gap-2"} rounded shadow print:hidden border border-slate-700`}>
        <button
          onClick={() => router.back()}
          className={`bg-slate-700 hover:bg-slate-600 text-white ${isMobile ? "px-2 py-1 text-[10px]" : "px-3 py-1.5 text-xs"} font-bold transition rounded cursor-pointer`}
        >
          ← BACK
        </button>

        <h1 className={`${isMobile ? "text-[10px]" : "text-xs"} font-black tracking-wider text-amber-400`}>
          CONSTRUCTION CAD PLAN PREVIEW
        </h1>

        <button
          type="button"
          onClick={() => setDimsVisible(!dimsOn)}
          className={`${isMobile ? "px-2 py-1 text-[10px]" : "px-3 py-1.5 text-xs"} font-bold transition rounded cursor-pointer text-white ${dimsOn ? "bg-teal-600 hover:bg-teal-700" : "bg-slate-500 hover:bg-slate-600"}`}
        >
          {dimsOn ? "📏 DIMENSIONS: ON" : "📏 DIMENSIONS: OFF"}
        </button>

        <button
          onClick={handlePrintClick}
          disabled={
            payment.reuseChecking ||
            payment.paymentLoading ||
            (!payment.scriptLoaded && !canPrint) ||
            payment.pricingLoading
          }
          className={`${isMobile ? "px-2 py-1 text-[10px]" : "px-4 py-1.5 text-xs"} font-bold transition rounded cursor-pointer ${
            payment.reuseChecking ||
            payment.paymentLoading ||
            (!payment.scriptLoaded && !canPrint) ||
            payment.pricingLoading
              ? "bg-gray-400 cursor-not-allowed"
              : canPrint
              ? "bg-blue-600 hover:bg-blue-700"
              : payment.isAdminUser
              ? "bg-purple-600 hover:bg-purple-700"
              : "bg-emerald-600 hover:bg-emerald-700"
          } text-white`}
        >
          {payment.reuseChecking
            ? "CHECKING PREVIOUS RECORD..."
            : payment.pricingLoading
            ? "LOADING PRICE..."
            : payment.paymentLoading
            ? "PROCESSING..."
            : canPrint
            ? payment.reuseStatus?.type === "reuse_same" || payment.reuseStatus?.type === "reuse_minor"
              ? "🖨️ PRINT (NO CHARGE)"
              : "🖨️ PRINT NOW"
            : payment.isAdminUser
            ? "🖨️ FREE (ADMIN)"
            : `💳 PAY ₹${payment.price || 0} & PRINT`}
        </button>
      </div>

      <div className={`${isMobile ? "max-w-full" : "max-w-[1600px] mx-auto"}`}>
        {payment.renderStatusMessage()}
      </div>

      {/* Make an estimate from this plan (client, customer, address, plot area and floor sizes are carried over) */}
      <div className={`${isMobile ? "max-w-full" : "max-w-[1600px] mx-auto"} flex flex-wrap items-center gap-2 mb-2 print:hidden`}>
        <MakeEstimateButton planData={planData} compact={isMobile} />
      </div>

      {canPrint && <div className={isMobile ? "max-w-full" : "max-w-[1600px] mx-auto"}><SignChoiceBar sc={sc} /></div>}

      {/* ✅ PAID: DOWNLOAD / SHARE PDF */}
      {canPrint && (
        <div className={`${isMobile ? "max-w-full" : "max-w-[1600px] mx-auto"} flex flex-wrap items-center gap-2 mb-2 print:hidden`}>
          <button
            onClick={handleDownloadPdf}
            disabled={!!pdfBusy}
            className={`${isMobile ? "px-2 py-1 text-[10px]" : "px-4 py-1.5 text-xs"} font-bold rounded text-white ${pdfBusy ? "bg-gray-400 cursor-not-allowed" : "bg-emerald-600 hover:bg-emerald-700 cursor-pointer"}`}
          >
            {pdfBusy === "download" ? "CREATING PDF..." : "⬇️ DOWNLOAD PDF"}
          </button>
          <button
            onClick={handleSharePdf}
            disabled={!!pdfBusy}
            className={`${isMobile ? "px-2 py-1 text-[10px]" : "px-4 py-1.5 text-xs"} font-bold rounded text-white ${pdfBusy ? "bg-gray-400 cursor-not-allowed" : "bg-indigo-600 hover:bg-indigo-700 cursor-pointer"}`}
          >
            {pdfBusy === "share" ? "CREATING PDF..." : "📤 SHARE (WHATSAPP / MAIL)"}
          </button>
        </div>
      )}

      {/* LAUNCH OFFER BANNER */}
      {!canPrint && !payment.isAdminUser && (
        <div className={`${isMobile ? "max-w-full" : "max-w-[1600px] mx-auto"} mb-2 print:hidden`}>
          <div className={`bg-gradient-to-r from-amber-50 via-orange-50 to-amber-100 border-2 border-dashed border-amber-400 rounded-xl ${isMobile ? "p-1.5" : "p-3"} shadow-md flex flex-col sm:flex-row items-center justify-between gap-3`}>
            <div className="flex items-center gap-3">
              <span className={`bg-red-600 text-white ${isMobile ? "text-[9px] px-1.5 py-0.5" : "text-[11px] px-2.5 py-1"} rounded shadow uppercase tracking-wider animate-pulse font-extrabold`}>
                ⚡ LIMITED TIME
              </span>
              <div>
                <h4 className={`${isMobile ? "text-[10px]" : "text-xs"} font-extrabold text-slate-900 uppercase`}>
                  Professional Construction Plan Print
                </h4>
                <p className={`${isMobile ? "text-[9px]" : "text-[10px]"} text-slate-600 font-medium`}>
                  Includes Instant PDF Download, Digital Sealing & Verification QR Code.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-lg border border-amber-200 shadow-inner">
              <div className="text-right">
                <div className="flex items-center justify-end gap-2">
                  {payment.discountEnabled && payment.discountPercent > 0 && (
                    <>
                      <span className="text-[10px] text-gray-400 line-through font-semibold">₹ {payment.mrp}/-</span>
                      <span className="bg-green-100 text-green-800 text-[9px] font-bold px-1.5 py-0.5 rounded">{payment.discountPercent}% OFF</span>
                    </>
                  )}
                </div>
                <div className={`${isMobile ? "text-sm" : "text-base"} font-black text-emerald-600 leading-tight`}>
                  ₹ {payment.price || 0} <span className="text-[10px] font-bold text-slate-700">Only</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MAIN GRID */}
      <div id="print-grid" className={`${isMobile ? "max-w-full" : "max-w-[1600px] mx-auto"} bg-white border-2 border-black ${isMobile ? "p-1.5" : "p-2.5"} grid grid-cols-12 gap-3 print:border-2 print:border-black print:p-2 print:box-border`}>

        {/* LEFT CAD CANVAS */}
        <div id="main-cad-canvas" className="col-span-8 md:col-span-9 border-2 border-black p-1.5 flex flex-col justify-between bg-white text-black print:min-h-0 print:border-0">
          <div className={`border-b border-black pb-1 mb-1 flex flex-wrap justify-between items-center ${isMobile ? "text-[9px]" : "text-[11px]"} gap-1 print:hidden`}>
            <span className="font-bold text-black truncate">PROJECT: PROPOSED RESIDENTIAL BUILDING ({activeRoadFacing})</span>
            <span className="font-bold text-gray-600">SCALE: N.T.S. (AUTO-FIT)</span>
          </div>

          <div id="cad-svg-wrap" className="flex-1 w-full flex items-center justify-center bg-white overflow-visible rounded relative print:min-h-0">
            <svg
              id="cad-svg"
              viewBox={`${viewBoxFit.x} ${viewBoxFit.y} ${viewBoxFit.w} ${viewBoxFit.h}`}
              preserveAspectRatio="xMidYMid meet"
              className="w-full h-auto"
              style={{ aspectRatio: `${viewBoxFit.w} / ${viewBoxFit.h}` }}
            >
              {/* ✅ FIRST: White background rect */}
              <rect
                x={viewBoxFit.x}
                y={viewBoxFit.y}
                width={viewBoxFit.w}
                height={viewBoxFit.h}
                fill="#ffffff"
              />

              {/* ✅ THEN: Drawing Group */}
              <g ref={drawingRef} transform="translate(0, 0) scale(1)">
                <PlotPolygonRenderer
                  plotPolygon={correctedPoints}
                  proposedSitePolygon={builtUpPoints}
                  cadZoom={1}
                  isSelected={false}
                  handlePolygonClick={() => {}}
                />

                {/* MOS dimension + labels (CAD ke SITE LAYOUT jaisa) */}
                {!(fMos === 0 && rMos === 0 && lMos === 0 && rtMos === 0) && (() => {
                  const [bTL, bTR, bBR, bBL] = builtUpPoints;
                  const lbl = (txt: string, x: number, y: number, rot = false) => (
                    <text x={x} y={y} fill="#000" fontSize="7" fontWeight="900" textAnchor="middle" dominantBaseline="middle"
                      transform={rot ? `rotate(-90, ${x}, ${y})` : undefined}>{txt}</text>
                  );
                  return (
                    <g>
                      {rMos > 0 && (() => { const dx = pTopLeft.x - 5.5, my = (pTopLeft.y + bTL.y) / 2; return (
                        <g>
                          <line x1={dx} y1={pTopLeft.y} x2={dx} y2={bTL.y} stroke="#000" strokeWidth="1" />
                          <polygon points={`${dx},${pTopLeft.y} ${dx - 3},${pTopLeft.y + 6} ${dx + 3},${pTopLeft.y + 6}`} fill="#000" />
                          <polygon points={`${dx},${bTL.y} ${dx - 3},${bTL.y - 6} ${dx + 3},${bTL.y - 6}`} fill="#000" />
                          <text x={dx - 10} y={my} fill="#000" fontSize="8" fontWeight="900" textAnchor="middle" dominantBaseline="middle" transform={`rotate(-90, ${dx - 10}, ${my})`}>{rMos}'</text>
                          {lbl("REAR MOS", (bTL.x + bTR.x) / 2, my)}
                        </g>); })()}
                      {fMos > 0 && (() => { const dx = pBottomLeft.x - 5.5, my = (pBottomLeft.y + bBL.y) / 2; return (
                        <g>
                          <line x1={dx} y1={pBottomLeft.y} x2={dx} y2={bBL.y} stroke="#000" strokeWidth="1" />
                          <polygon points={`${dx},${pBottomLeft.y} ${dx - 3},${pBottomLeft.y - 6} ${dx + 3},${pBottomLeft.y - 6}`} fill="#000" />
                          <polygon points={`${dx},${bBL.y} ${dx - 3},${bBL.y + 6} ${dx + 3},${bBL.y + 6}`} fill="#000" />
                          <text x={dx - 10} y={my} fill="#000" fontSize="8" fontWeight="900" textAnchor="middle" dominantBaseline="middle" transform={`rotate(-90, ${dx - 10}, ${my})`}>{fMos}'</text>
                          {lbl("FRONT MOS", (bBL.x + bBR.x) / 2, my)}
                        </g>); })()}
                      {lMos > 0 && (() => { const dy = pTopLeft.y - 5.5, mx = (pTopLeft.x + bTL.x) / 2; return (
                        <g>
                          <line x1={pTopLeft.x} y1={dy} x2={bTL.x} y2={dy} stroke="#000" strokeWidth="1" />
                          <polygon points={`${pTopLeft.x},${dy} ${pTopLeft.x + 6},${dy - 3} ${pTopLeft.x + 6},${dy + 3}`} fill="#000" />
                          <polygon points={`${bTL.x},${dy} ${bTL.x - 6},${dy - 3} ${bTL.x - 6},${dy + 3}`} fill="#000" />
                          <text x={mx} y={dy - 8} fill="#000" fontSize="8" fontWeight="900" textAnchor="middle" dominantBaseline="middle">{lMos}'</text>
                          {lbl("LEFT MOS", mx, (bTL.y + bBL.y) / 2, true)}
                        </g>); })()}
                      {rtMos > 0 && (() => { const dy = pTopRight.y - 5.5, mx = (pTopRight.x + bTR.x) / 2; return (
                        <g>
                          <line x1={pTopRight.x} y1={dy} x2={bTR.x} y2={dy} stroke="#000" strokeWidth="1" />
                          <polygon points={`${pTopRight.x},${dy} ${pTopRight.x + 6},${dy - 3} ${pTopRight.x + 6},${dy + 3}`} fill="#000" />
                          <polygon points={`${bTR.x},${dy} ${bTR.x - 6},${dy - 3} ${bTR.x - 6},${dy + 3}`} fill="#000" />
                          <text x={mx} y={dy - 8} fill="#000" fontSize="8" fontWeight="900" textAnchor="middle" dominantBaseline="middle">{rtMos}'</text>
                          {lbl("RIGHT MOS", mx, (bTR.y + bBR.y) / 2, true)}
                        </g>); })()}
                    </g>
                  );
                })()}

                {(() => {
                  const builtUpCenterX = builtUpPoints.reduce((sum, p) => sum + p.x, 0) / builtUpPoints.length;
                  const builtUpCenterY = builtUpPoints.reduce((sum, p) => sum + p.y, 0) / builtUpPoints.length;
                  const builtUpWidth = Math.abs(builtUpPoints[1].x - builtUpPoints[0].x);
                  const isNarrowBuiltUp = builtUpWidth < 80;
                  const textRotation = isNarrowBuiltUp ? -90 : 0;

                  return (
                    <g transform={`translate(${builtUpCenterX}, ${builtUpCenterY})`}>
                      <text
                        x="0"
                        y="1"
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill="#000000"
                        transform={`rotate(${textRotation})`}
                        style={{
                          fontWeight: "900",
                          fontSize: "7.5px",
                          fontFamily: "sans-serif",
                          paintOrder: "stroke",
                          stroke: "#ffffff",
                          strokeWidth: "3px",
                        }}
                      >
                        PROPOSED SITE
                      </text>
                    </g>
                  );
                })()}

                <CadFloorElevationRenderer
                  totalFloors={totalFloors}
                  builtUpPoints={builtUpPoints}
                  scale={scale}
                  selectedFloors={normalizedSelectedFloors}
                  roadWidth={activeRoadWidth}
                  roadFacingOption={activeRoadFacing}
                  floorBuiltUpAreas={planData?.floorBuiltUpAreas || { "GROUND FLOOR": builtWidth * builtLength }}
                  floorData={normalizedFloorData}
                  floorRooms={floorRooms || planData?.floorRooms || {}}
                  frontMos={fMos}
                  backMos={rMos}
                  leftMos={lMos}
                  rightMos={rtMos}
                  sectionCuts={planData?.sectionCuts}
                  elevationSides={planData?.elevationSides}
                  measurementUnit={measurementUnit}
                />

                <BoundaryLabels
                  topBoundary={boundaries.north}
                  bottomBoundary={boundaries.south}
                  leftBoundary={boundaries.west}
                  rightBoundary={boundaries.east}
                  dimA={dimA} dimB={dimB} dimC={dimC} dimD={dimD}
                  pTopLeft={pTopLeft} pTopRight={pTopRight}
                  pBottomLeft={pBottomLeft} pBottomRight={pBottomRight}
                  centerX={centerX} centerY={centerY}
                  minX={minX} maxX={maxX}
                  roadFacingOption={activeRoadFacing}
                  roadWidth={activeRoadWidth}
                  measurementUnit={measurementUnit}
                />

                <RoadRenderer
                  roadFacingOption={activeRoadFacing}
                  bottomBoundary={boundaries.south}
                  topBoundary={boundaries.north}
                  boundaryEast={boundaries.east}
                  boundaryWest={boundaries.west}
                  pTopLeft={pTopLeft} pTopRight={pTopRight}
                  pBottomLeft={pBottomLeft} pBottomRight={pBottomRight}
                  roadWidthNorth={activeNorth ? currentNorthRoad : 0}
                  roadWidthSouth={activeSouth ? currentSouthRoad : 0}
                  roadWidthEast={activeEast ? currentEastRoad : 0}
                  roadWidthWest={activeWest ? currentWestRoad : 0}
                />
              </g>

              {/* ✅ LAST: Watermark overlay — ON TOP of drawing (payment se pehle) */}
              {!canPrint && (
                <>
                  <defs>
                    <pattern
                      id="watermark-pattern"
                      x="0" y="0"
                      width="400" height="300"
                      patternUnits="userSpaceOnUse"
                      patternTransform="rotate(-30)"
                    >
                      <text x="0" y="40" fontSize="28" fontWeight="900" fill="#000" fillOpacity="0.10" fontFamily="Arial, sans-serif" letterSpacing="2">
                        {draftWatermarkText}
                      </text>
                      <text x="-200" y="140" fontSize="28" fontWeight="900" fill="#cc0000" fillOpacity="0.08" fontFamily="Arial, sans-serif" letterSpacing="2">
                        ⚠ DRAFT — NOT FOR CONSTRUCTION ⚠
                      </text>
                      <text x="0" y="240" fontSize="28" fontWeight="900" fill="#000" fillOpacity="0.10" fontFamily="Arial, sans-serif" letterSpacing="2">
                        {draftWatermarkText}
                      </text>
                    </pattern>
                  </defs>

                  <rect
                    x={viewBoxFit.x}
                    y={viewBoxFit.y}
                    width={viewBoxFit.w}
                    height={viewBoxFit.h}
                    fill="url(#watermark-pattern)"
                    pointerEvents="none"
                  />

                  <g opacity="0.20" pointerEvents="none">
                    <text
                      x={viewBoxFit.x + viewBoxFit.w / 2}
                      y={viewBoxFit.y + viewBoxFit.h / 2}
                      textAnchor="middle"
                      fontSize={Math.round(viewBoxFit.w * 0.20)}
                      fontWeight="900"
                      fill="#cc0000"
                      fontFamily="Arial Black, sans-serif"
                      transform={`rotate(-30, ${viewBoxFit.x + viewBoxFit.w / 2}, ${viewBoxFit.y + viewBoxFit.h / 2})`}
                    >
                      DRAFT
                    </text>
                  </g>

                  <g opacity="0.12" pointerEvents="none">
                    <text
                      x={viewBoxFit.x + viewBoxFit.w * 0.05}
                      y={viewBoxFit.y + viewBoxFit.h * 0.95}
                      fontSize={Math.round(viewBoxFit.w * 0.025)}
                      fontWeight="900"
                      fill="#1e3a8a"
                      fontFamily="Arial, sans-serif"
                    >
                      🏗️ LNT CONSULTANT
                    </text>
                    <text
                      x={viewBoxFit.x + viewBoxFit.w * 0.55}
                      y={viewBoxFit.y + viewBoxFit.h * 0.08}
                      fontSize={Math.round(viewBoxFit.w * 0.025)}
                      fontWeight="900"
                      fill="#1e3a8a"
                      fontFamily="Arial, sans-serif"
                    >
                      🏗️ LNT CONSULTANT
                    </text>
                  </g>

                  <g pointerEvents="none">
                    <rect
                      x={viewBoxFit.x}
                      y={viewBoxFit.y + viewBoxFit.h - viewBoxFit.h * 0.06}
                      width={viewBoxFit.w}
                      height={viewBoxFit.h * 0.06}
                      fill="#cc0000"
                      fillOpacity="0.85"
                    />
                    <text
                      x={viewBoxFit.x + viewBoxFit.w / 2}
                      y={viewBoxFit.y + viewBoxFit.h - viewBoxFit.h * 0.018}
                      textAnchor="middle"
                      fontSize={Math.round(viewBoxFit.w * 0.022)}
                      fontWeight="900"
                      fill="#ffffff"
                      fontFamily="Arial, sans-serif"
                    >
                      ⚠️ UNAUTHORIZED COPY - DRAFT - PRINT AFTER PAYMENT ONLY ⚠️
                    </text>
                  </g>
                </>
              )}

              {/* Header bar */}
              <g pointerEvents="none">
                <rect
                  x={viewBoxFit.x}
                  y={viewBoxFit.y}
                  width={viewBoxFit.w}
                  height={viewBoxFit.h * 0.035}
                  fill="#1e3a8a"
                  fillOpacity="0.95"
                />
                <text
                  x={viewBoxFit.x + viewBoxFit.w * 0.02}
                  y={viewBoxFit.y + viewBoxFit.h * 0.024}
                  fontSize={Math.round(viewBoxFit.w * 0.018)}
                  fontWeight="900"
                  fill="#ffffff"
                  fontFamily="Arial, sans-serif"
                >
                  🏗️ LNT CONSULTANT
                </text>
                <text
                  x={viewBoxFit.x + viewBoxFit.w * 0.98}
                  y={viewBoxFit.y + viewBoxFit.h * 0.024}
                  textAnchor="end"
                  fontSize={Math.round(viewBoxFit.w * 0.014)}
                  fontWeight="700"
                  fill="#ffffff"
                  fontFamily="Arial, sans-serif"
                >
                  {canPrint ? `REF: ${refNo}` : "DRAFT COPY"}
                </text>
              </g>
            </svg>
          </div>
        </div>

        {/* RIGHT SIDEBAR */}
        <div id="main-sidebar" className={`col-span-4 md:col-span-3 border-2 border-black ${isMobile ? "p-1.5 text-[9px]" : "p-3 text-[11px]"} flex flex-col justify-between bg-white print:border-0`}>
          <div>
            <div className={`text-center font-black ${isMobile ? "text-base" : "text-2xl"} border-b-2 border-black pb-1.5 mb-2`}>
              🏗️ LNT CONSULTANT
            </div>
            <div className="text-center text-xs font-bold text-gray-600 mb-1.5">
              CONSTRUCTION PLAN / FLOOR PLAN
            </div>

            <div className={`border border-black ${isMobile ? "p-1.5" : "p-2.5"} mb-2 bg-gray-50`}>
              <div className={`font-bold border-b border-black pb-1 mb-1 ${isMobile ? "text-[10px]" : "text-xs"}`}>REFERENCE</div>
              <div className={`font-mono ${isMobile ? "text-[9px]" : "text-[10px]"} font-bold text-slate-800 break-all`}>
                {refNo || "DRAFT"}
              </div>
              <div className={`${isMobile ? "text-[8px]" : "text-[9px]"} text-gray-600 mt-1`}>
                DATE: {new Date().toLocaleDateString('en-IN')}
              </div>
            </div>

            <div className={`border border-black ${isMobile ? "p-1.5" : "p-2.5"} mb-2 bg-gray-50`}>
              <div className={`font-bold border-b border-black pb-1 mb-1 ${isMobile ? "text-[10px]" : "text-xs"}`}>CUSTOMER & LOCATION DETAILS</div>
              <div className="break-words whitespace-normal leading-snug"><strong>NAME:</strong> {customerName}</div>
              <div className="break-words whitespace-normal leading-snug mt-0.5"><strong>ADDRESS:</strong> {propertyAddress}</div>
              {cityDistrictFromData && (
                <div className="break-words whitespace-normal leading-snug mt-0.5"><strong>CITY / DISTRICT:</strong> {cityDistrictFromData}</div>
              )}
            </div>

            <div className={`border border-black ${isMobile ? "p-1.5" : "p-2.5"} mb-2 bg-gray-50`}>
              <div className={`font-bold border-b border-black pb-1 mb-1 ${isMobile ? "text-[10px]" : "text-xs"}`}>AREA STATEMENT</div>
              <div className="flex justify-between">
                <span>PLOT AREA:</span>
                <span>{Number(plotArea).toFixed(2)} SQFT.</span>
              </div>
            </div>

            <div className={`border border-black ${isMobile ? "p-1.5" : "p-2.5"} mb-2 bg-gray-50`}>
              <div className={`font-bold border-b border-black pb-1 mb-1 ${isMobile ? "text-[10px]" : "text-xs"}`}>FLOOR-WISE BUILT-UP AREA</div>
              <div className="grid grid-cols-1 gap-1">
                {normalizedSelectedFloors.map((floor: string, idx: number) => {
                  const floorInfo = normalizedFloorData[floor] || {};
                  const floorArea = Number(floorInfo.area) || (Number(floorInfo.width) * Number(floorInfo.length)) || 0;
                  const isTower = floor.toUpperCase().includes("TOWER") || floor.toUpperCase().includes("MUMTY");
                  return (
                    <div key={idx} className="flex justify-between">
                      <span className="font-bold">{floor}:{isTower ? " (MUMTY)" : ""}</span>
                      <span>{floorArea.toFixed(2)} SQFT.</span>
                    </div>
                  );
                })}
                <div className="flex justify-between font-bold border-t-2 border-black pt-1 mt-1">
                  <span>TOTAL BUILT-UP:</span>
                  <span>{computedFloorWiseTotal.toFixed(2)} SQFT.</span>
                </div>
              </div>
            </div>
          </div>

          <div className="border-t-2 border-black pt-2">
            {canPrint ? (
              <>
                <div className="flex flex-row items-center justify-between gap-2 p-1">
                  <div className="flex flex-col items-center shrink-0">
                    {/* ✅ FIXED QR CODE — Uses window.location.origin + correct route */}
                    <QRCodeSVG
                      value={qrVerifyUrl}
                      size={isMobile ? 55 : 75}
                      level="M"
                      bgColor="#ffffff"
                      fgColor="#000000"
                    />
                    <p className={`${isMobile ? "text-[6px]" : "text-[7px]"} mt-1 text-gray-500 font-bold text-center`}>SCAN TO VERIFY</p>
                  </div>
                  {sc.mode !== "NONE" && (
                    <div className="flex flex-col items-center justify-end flex-1 min-w-0">
                      {sc.mode === "DIGITAL" && (
                        <>
                          <img src="/signature-jayant-tomar.png" alt="Authorised Signature" className={`${isMobile ? "h-16" : "h-24"} w-auto object-contain`} />
                          <p className={`${isMobile ? "text-[7px]" : "text-[8px]"} font-bold text-slate-700 mt-0.5`}>ER. JAYANT TOMAR</p>
                          <p className={`${isMobile ? "text-[6px]" : "text-[7px]"} font-bold text-slate-600 leading-tight`}>T &amp; CP REGD. NO.</p>
                          <p className={`${isMobile ? "text-[6px]" : "text-[7px]"} font-bold text-slate-600 leading-tight`}>23IND-IER050924212</p>
                        </>
                      )}
                      {sc.mode === "OWN" && (
                        <>
                          {sc.img ? <img src={sc.img} alt="Signature" className="h-14 max-w-full w-auto object-contain" />
                            : <div className="h-14 w-full border border-dashed border-gray-400 flex items-center justify-center text-[7px] text-gray-400 font-bold">UPLOAD SIGNATURE</div>}
                          {sc.name && <p className="text-[8px] font-bold text-slate-700 mt-0.5 text-center break-words">{sc.name.toUpperCase()}</p>}
                          {sc.reg && <p className="text-[7px] font-bold text-slate-600 leading-tight text-center break-words">{sc.reg.toUpperCase()}</p>}
                        </>
                      )}
                      {sc.mode === "MANUAL" && (
                        <>
                          <div className="h-14 w-full border-b border-black" />
                          {sc.name && <p className="text-[8px] font-bold text-slate-700 mt-0.5 text-center break-words">{sc.name.toUpperCase()}</p>}
                          {sc.reg && <p className="text-[7px] font-bold text-slate-600 leading-tight text-center break-words">{sc.reg.toUpperCase()}</p>}
                        </>
                      )}
                    </div>
                  )}
                </div>
                {sc.mode === "DIGITAL" && (
                <div className={`${isMobile ? "text-[8px] p-1.5" : "text-[9px] p-2"} text-blue-900 border border-blue-200 bg-blue-50 rounded text-left w-full shadow-sm mt-1`}>
                  <p className="font-bold border-b border-blue-200 mb-1">✓ DIGITALLY VERIFIED</p>
                  <p className="font-bold">Er. J.TOMAR</p>
                  <p className="mt-1 break-words">Digitally Verified &amp; Approved</p>
                </div>
                )}
                <div className="border-t border-black pt-1 mt-1 text-center">
                  <p className={`font-bold ${isMobile ? "text-[9px]" : "text-[10px]"}`}>{sc.mode === "NONE" ? "SCAN QR TO VERIFY" : "AUTHORISED SIGNATORY"}</p>
                </div>
              </>
            ) : (
              <div className="border-2 border-dashed border-red-400 rounded p-3 text-center bg-red-50">
                <p className={`${isMobile ? "text-[10px]" : "text-[12px]"} text-red-700 font-black`}>⚠️ DRAFT COPY</p>
                <p className={`${isMobile ? "text-[8px]" : "text-[9px]"} text-red-600 font-bold mt-1`}>NOT VALID FOR CONSTRUCTION</p>
                <p className={`${isMobile ? "text-[8px]" : "text-[9px]"} text-red-600 font-bold mt-1`}>🔒 PAY TO UNLOCK QR &amp; SIGNATURE</p>
              </div>
            )}
          </div>
        </div>

      </div>
    </div>
    </>
  );
}
