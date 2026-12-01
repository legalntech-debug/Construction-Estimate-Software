"use client";

import { signPdfOnServer } from "./signPdfClient";
import { useClearOnLeave } from "../subdivision-plan/useClearOnLeave";
import React, { useEffect, useState, useMemo, useCallback } from "react";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth-context";

import PaymentGateway from "./components/PaymentGateway";
import { buildPlanPdf, downloadBlob, sharePdf } from "../construction-plan-preview/planPdf";
import SubdivisionCanvas from "../subdivision-plan/components/SubdivisionCanvas";
import CadViewModal from "../subdivision-plan/components/CadViewModal";
import { generateSubdivision } from "../subdivision-plan/subdivisionGenerate";
import { buildPlotOutline, isFreeShape } from "../subdivision-plan/plotOutline";
import type { PlotOutline } from "../subdivision-plan/plotOutline";

export default function SubdivisionPlanPreview() {
  useClearOnLeave();
  const router = useRouter();
  const { currentUser } = useAuth();
  const [planData, setPlanData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refNo, setRefNo] = useState<string>("DRAFT");
  const [userState, setUserState] = useState<string>("MADHYA PRADESH");
  const [userCategory, setUserCategory] = useState<string>("INDIVIDUAL USER");
  const [screenshotBlocker, setScreenshotBlocker] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [pieces, setPieces] = useState<any[]>([]);
  const [cadOpen, setCadOpen] = useState(false); // full-screen zoom / pan CAD viewer

  // ─── Signature choice (what is placed at the bottom of the sheet after payment) ───
  //  DIGITAL = Er. Jayant Tomar's digital signature + "digitally verified" box (default)
  //  OWN     = signature image uploaded by the user, with his own name / reg. no.
  //  MANUAL  = empty box — sign by hand on the printout
  //  NONE    = QR code only
  type SignMode = "DIGITAL" | "OWN" | "MANUAL" | "NONE";
  const [signMode, setSignMode] = useState<SignMode>("DIGITAL");
  const [signName, setSignName] = useState("");
  const [signReg, setSignReg] = useState("");
  const [signImg, setSignImg] = useState<string | null>(null);
  useEffect(() => {
    try {
      const m = localStorage.getItem("subdivisionSignMode") as SignMode | null;
      if (m && ["DIGITAL", "OWN", "MANUAL", "NONE"].includes(m)) setSignMode(m);
      setSignName(localStorage.getItem("subdivisionSignName") || "");
      setSignReg(localStorage.getItem("subdivisionSignReg") || "");
      setSignImg(localStorage.getItem("subdivisionSignImg"));
    } catch {}
  }, []);
  const saveSign = (k: string, v: string | null) => {
    try {
      if (v === null || v === "") localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {}
  };
  const handleSignUpload = (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) { alert("Please choose an image (PNG / JPG) of your signature."); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        // shrink to max 500 px wide so it stays light for PDF / storage; keep PNG transparency
        const sc = Math.min(1, 500 / img.width);
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.width * sc));
        c.height = Math.max(1, Math.round(img.height * sc));
        c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
        const url = c.toDataURL("image/png");
        setSignImg(url);
        setSignMode("OWN");
        saveSign("subdivisionSignImg", url);
        saveSign("subdivisionSignMode", "OWN");
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 1024);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  // ─── Load planData ───
  useEffect(() => {
    try {
      const raw = localStorage.getItem("subdivision_plan_preview_data");
      if (raw) {
        const parsed = JSON.parse(raw);
        console.log("[SUBDIV PREVIEW] Loaded planData:", parsed);
        setPlanData(parsed);
      }
    } catch (err) {
      console.error("Error loading subdivision preview:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  // ─── Real boundary of the land (rectangle / trapezoid / L-shape / free polygon) ───
  const outline: PlotOutline | null = useMemo(() => {
    if (!planData) return null;
    const saved = planData.plotOutline;
    if (saved && Array.isArray(saved.polygon) && saved.polygon.length >= 3 && Number(saved.width) > 0 && Number(saved.depth) > 0) {
      return {
        polygon: saved.polygon,
        width: Number(saved.width),
        depth: Number(saved.depth),
        area: Number(saved.area) || 0,
        isRect: !!saved.isRect,
      };
    }
    // older saved cases: rebuild from the side lengths
    const d = planData.plotDimensions || {};
    const dd = planData.dimDetails || {};
    const pick = (k: "A" | "B" | "C" | "D" | "E" | "F") => {
      const v = Number(d[k]);
      if (v > 0) return v;
      const x = dd[k];
      return x ? Number(x.ft || 0) + Number(x.in || 0) / 12 : 0;
    };
    const shape = String(planData.plotShape || "RECTANGLE").toUpperCase();
    return buildPlotOutline({
      shape,
      A: pick("A"), B: pick("B"), C: pick("C"), D: pick("D"), E: pick("E"), F: pick("F"),
      notchCorner: planData.notchCorner,
      points: isFreeShape(shape) ? planData.freePoints : undefined,
    });
  }, [planData]);

  // ─── AUTO-GENERATE PIECES (same engine as the input form, so both always agree) ───
  const [layoutNotes, setLayoutNotes] = useState<string[]>([]);
  const [layoutIssues, setLayoutIssues] = useState<string[]>([]);
  useEffect(() => {
    if (!planData) return;
    const cfg = planData.subdivisionConfig;
    if (!cfg) return;

    const resolve = (k: "A" | "C"): number => {
      const p = planData.plotDimensions?.[k];
      if (p !== undefined && Number(p) > 0) return Number(p);
      const d = planData.dimDetails?.[k];
      if (d) {
        const t = Number(d.ft || 0) + Number(d.in || 0) / 12;
        if (t > 0) return t;
      }
      return 0;
    };

    const boxW = outline?.width || resolve("A") || 30;
    const boxD = outline?.depth || resolve("C") || 50;
    const result = generateSubdivision(boxW, boxD, cfg, planData.measurementUnit === "METERS" ? "METERS" : "FEET", outline);
    setPieces(result.pieces);
    setLayoutNotes(result.notes);
    setLayoutIssues(result.issues);
  }, [planData, outline]);

  // ─── Going BACK to the input form must refill it (the input page reads this flag) ───
  useEffect(() => {
    if (!planData) return;
    try { localStorage.setItem("subdivision_plan_return", "1"); } catch {}
  }, [planData]);

  // ─── Reopen detection ───
  useEffect(() => {
    if (!planData) return;
    try {
      const savedRef = localStorage.getItem("subdivisionPlanRefNo");
      const reopenFlag = localStorage.getItem("subdivisionPlanReopen");
      if (reopenFlag === "true" && savedRef && savedRef !== "DRAFT") {
        setRefNo(savedRef);
        localStorage.removeItem("subdivisionPlanReopen");
        return;
      }
      if (savedRef && savedRef !== "DRAFT") {
        setRefNo(savedRef);
        return;
      }
      setRefNo("DRAFT");
    } catch {
      setRefNo("DRAFT");
    }
  }, [planData]);

  // ─── Fetch profile ───
  useEffect(() => {
    const fetchProfile = async () => {
      if (!currentUser?.id) return;
      try {
        const { data } = await supabase
          .from("profiles")
          .select("state, user_type, role")
          .eq("id", currentUser.id)
          .maybeSingle();
        if (data?.state) setUserState(data.state);
        setUserCategory(
          (data?.user_type || data?.role || "INDIVIDUAL USER").toUpperCase()
        );
      } catch (err) {
        console.error("[SUBDIV PROFILE]", err);
      }
    };
    fetchProfile();
  }, [currentUser]);

  const generateRefNo = useCallback(async (): Promise<string> => {
    try {
      const now = new Date();
      const fy =
        now.getMonth() + 1 >= 4
          ? `${String(now.getFullYear()).slice(-2)}-${String(
              now.getFullYear() + 1
            ).slice(-2)}`
          : `${String(now.getFullYear() - 1).slice(-2)}-${String(
              now.getFullYear()
            ).slice(-2)}`;
      const firstName = (currentUser?.full_name || "GUEST")
        .split(" ")[0]
        .toUpperCase();
      const { count } = await supabase
        .from("service_records")
        .select("*", { count: "exact", head: true })
        .eq("case_type", "SUBDIVISION_PLAN");
      const seq = (count || 0) + 1;
      return `LnT/${fy}/${firstName}/S${String(seq).padStart(3, "0")}`;
    } catch {
      return `LnT/24-25/GUEST/S001`;
    }
  }, [currentUser]);

  // ─── Destructure planData ───
  const {
    customerName = "N/A",
    propertyAddress = "N/A",
    plotArea = 0,
    boundaries = { north: "—", south: "—", east: "—", west: "—" },
    plotDimensions = null,
    dimDetails = null,
    roadFacingOption,
    measurementUnit = "FEET",
    roadWidthNorth = 15,
    roadWidthSouth = 15,
    roadWidthEast = 15,
    roadWidthWest = 15,
    subdivisionConfig = null,
  } = planData || {};

  const activeRoadFacing = roadFacingOption || "ROAD SIDE NOT SPECIFIED";

  const resolveDim = (k: "A" | "B" | "C" | "D"): number => {
    const p = plotDimensions?.[k];
    if (p !== undefined && Number(p) > 0) return Number(p);
    const d = dimDetails?.[k];
    if (d) {
      const t = Number(d.ft || 0) + Number(d.in || 0) / 12;
      if (t > 0) return t;
    }
    return 0;
  };

  const dimA = resolveDim("A") || 30;
  const dimB = resolveDim("B") || dimA;
  const dimC = resolveDim("C") || 50;
  const dimD = resolveDim("D") || dimC;
  const safePlotArea = Number(plotArea) > 0 ? Number(plotArea) : dimA * dimC;

  // Bigger drawing for small plots so the piece text and dimensions stay readable (never below the old 5.5)
  // (large plots such as 200 × 500 ft are scaled down to fit the sheet — no lower limit)
  const boxW = outline?.width || dimA;
  const boxD = outline?.depth || dimC;
  const canvasScale = Math.min(12, Math.max(0.05, Math.min(700 / boxW, 540 / boxD)));
  const isIrregularPlot = !!outline && !outline.isRect;

  const selectedClientNameFromData = planData?.selectedClientName || "";
  const representativeFromData = planData?.representative || "";
  const plotShapeFromData = planData?.plotShape || "RECTANGLE";

  // ─── Payment ───
  const payment = PaymentGateway({
    refNo: refNo || "DRAFT",
    refNoGenerator: generateRefNo,
    caseType: "SUBDIVISION_PLAN",
    stateName: userState,
    pricingItem: "map",
    userCategory: userCategory,
    customerName,
    propertyAddress,
    clientName: selectedClientNameFromData,
    representative: representativeFromData,
    formSnapshot: {
      signMode, signName, signReg,
      ...(planData || {}),
      customerName,
      propertyAddress,
      selectedClientName: selectedClientNameFromData,
      representative: representativeFromData,
      plotShape: plotShapeFromData,
      roadFacingOption: activeRoadFacing,
      plotArea: safePlotArea,
      plotDimensions: {
        ...(plotDimensions || {}),
        A: dimA,
        B: dimB,
        C: dimC,
        D: dimD,
        width: dimA,
        length: dimC,
        area: dimA * dimC,
      },
      dimDetails: dimDetails || {},
      boundaries: {
        north: boundaries.north || "",
        south: boundaries.south || "",
        east: boundaries.east || "",
        west: boundaries.west || "",
      },
      measurementUnit,
      plotOutline: outline
        ? { polygon: outline.polygon, width: outline.width, depth: outline.depth, area: outline.area, isRect: outline.isRect }
        : null,
      pieces,
    },
    extraFields: {
      property_type: "LAND",
      deed_type: "SUBDIVISION_PLAN",
      plot_area: safePlotArea || null,
      plot_area_unit: measurementUnit,
      road_side: activeRoadFacing,
      plot_shape: plotShapeFromData,
      customer_name: customerName,
      property_address: propertyAddress,
      client_name: selectedClientNameFromData || null,
      representative: representativeFromData || null,
      boundary_east: boundaries.east || null,
      boundary_west: boundaries.west || null,
      boundary_north: boundaries.north || null,
      boundary_south: boundaries.south || null,
      city_district: planData?.cityName || planData?.city_district || null,
      // number of plots (roads / garden / open land are not counted)
      subdivision_count: pieces.filter((p: any) => p.kind === "PLOT").length,
      // Input form ka FEE (AUTO = client se fetch hui fee, MANUAL = user ki daali fee) — construction plan jaisa.
      // extraFields gateway me last me spread hota hai, isliye ye har save/update me user_payment override karega.
      user_payment: Math.max(0, Number(planData?.manualFee) || 0),
      fee_mode: String(planData?.feeMode || "AUTO").toUpperCase() === "MANUAL" ? "Manual" : "Auto",
    },
    onPaymentSuccess: (paymentId, orderId, finalRefNo) => {
      if (finalRefNo) {
        setRefNo(finalRefNo);
        try {
          localStorage.setItem("subdivisionPlanRefNo", finalRefNo);
        } catch {}
      }
    },
    onPaymentError: (err) => console.error("[SUBDIV PAYMENT ERROR]", err),
  });

  const canPrint = payment.isPaid || payment.isAdminUser;

  // ─── Print protection ───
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
      if (ctrl && k === "p") {
        e.preventDefault();
        alert("🔒 Payment required to print.");
        return false;
      }
      if (ctrl && k === "s") {
        e.preventDefault();
        return false;
      }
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
    window.addEventListener("keydown", blockKeys, true);
    return () => window.removeEventListener("keydown", blockKeys, true);
  }, [canPrint]);

  // ─── Server-side verify (service_records me paid entry honi chahiye) ───
  const verifyPaidOnServer = useCallback(async (): Promise<boolean> => {
    try {
      if (!refNo || refNo === "DRAFT") return false;
      if (payment.isAdminUser) return true;
      const { data, error } = await supabase
        .from("service_records")
        .select("payment_status, razorpay_payment_id")
        .eq("ref_no", refNo)
        .maybeSingle();
      if (error) {
        console.error("[SUBDIV SERVER VERIFY ERROR]", error);
        return false;
      }
      return (
        data?.payment_status === "paid" &&
        Boolean(data?.razorpay_payment_id) &&
        data.razorpay_payment_id !== "ADMIN_FREE"
      );
    } catch (err) {
      console.error("[SUBDIV SERVER VERIFY EXCEPTION]", err);
      return false;
    }
  }, [refNo, payment.isAdminUser]);

  // ─── PDF handlers ───
  const [pdfBusy, setPdfBusy] = useState<null | "print" | "download" | "share">(
    null
  );
  const pdfFileName = `Subdivision_Plan_${String(refNo || "DRAFT").replace(
    /[^A-Za-z0-9_-]+/g,
    "_"
  )}.pdf`;

  const makePdf = useCallback(async (): Promise<Blob | null> => {
    const verified = await verifyPaidOnServer();
    if (!verified) {
      alert("🔒 Server verification failed.");
      return null;
    }
    // Reopen + edit ke baad latest layout DB record me save karo
    const saved = await payment.syncPaidRecord();
    if (!saved) alert("⚠️ Latest changes server par save nahi ho paaye. Internet check karke dobara print karein.");
    const pdf = await buildPlanPdf({ isMobile, title: pdfFileName });
    // DIGITAL SIGN option → real cryptographic signature (certificate shows in Adobe Reader)
    if (!pdf || signMode !== "DIGITAL") return pdf;
    const res = await signPdfOnServer(pdf, refNo);
    if (res.ok) return res.blob;

    // Safe narrowing — avoids TS2339 even if TS fails to narrow the SignResult union.
    const fail = res as { ok: false; reason?: string; detail?: string };
    if (fail.reason !== "not_configured") {
      console.warn("[PDF SIGN]", fail.detail);
      alert("⚠️ Digital certificate sign nahi ho paya, PDF bina certificate ke ban gayi hai. Dobara try karein.");
    }
    return pdf;
  }, [verifyPaidOnServer, payment.syncPaidRecord, isMobile, pdfFileName, signMode, refNo]);

  const handleDownloadPdf = useCallback(async () => {
    if (!canPrint || pdfBusy) return;
    try {
      setPdfBusy("download");
      const blob = await makePdf();
      if (blob) downloadBlob(blob, pdfFileName);
    } catch (e) {
      console.error("[PDF]", e);
      alert("PDF banane me problem aayi, dobara try karein.");
    } finally {
      setPdfBusy(null);
    }
  }, [canPrint, pdfBusy, makePdf, pdfFileName]);

  const handleSharePdf = useCallback(async () => {
    if (!canPrint || pdfBusy) return;
    try {
      setPdfBusy("share");
      const blob = await makePdf();
      if (!blob) return;
      const res = await sharePdf(
        blob,
        pdfFileName,
        "Subdivision Plan",
        `Subdivision plan (Ref: ${refNo}) — LNT Consultant`
      );
      if (res === "unsupported") {
        downloadBlob(blob, pdfFileName);
        alert("PDF download ho gayi hai. Ab isse Gmail / WhatsApp me attach karke bhej dein.");
      }
    } catch (e) {
      console.error("[PDF SHARE]", e);
      alert("PDF share karne me problem aayi, dobara try karein.");
    } finally {
      setPdfBusy(null);
    }
  }, [canPrint, pdfBusy, makePdf, pdfFileName, refNo]);

  const handlePrintClick = useCallback(async () => {
    if (payment.reuseChecking) return;
    if (!canPrint) {
      payment.handlePayment();
      return;
    }
    if (isMobile) {
      // window.open user-gesture ke andar hi karna zaroori hai
      const w = window.open("", "_blank");
      try {
        if (w) w.document.write("<p style='font-family:sans-serif;padding:16px'>Preparing PDF…</p>");
        setPdfBusy("print");
        const blob = await makePdf();
        if (!blob) {
          w?.close();
          return;
        }
        if (w) w.location.href = URL.createObjectURL(blob);
        else downloadBlob(blob, pdfFileName);
      } catch (e) {
        console.error("[PDF PRINT]", e);
        w?.close();
        alert("PDF banane me problem aayi, dobara try karein.");
      } finally {
        setPdfBusy(null);
      }
      return;
    }
    const verified = await verifyPaidOnServer();
    if (!verified) {
      alert("🔒 Server verification failed.");
      return;
    }
    // Print se pehle latest edited layout save karo
    const saved = await payment.syncPaidRecord();
    if (!saved) alert("⚠️ Latest changes server par save nahi ho paaye. Internet check karke dobara print karein.");
    setTimeout(() => window.print(), 200);
  }, [payment, canPrint, isMobile, pdfFileName, makePdf, verifyPaidOnServer]);

  // qrVerifyUrl — must be computed BEFORE the early return
  const qrVerifyUrl = useMemo(() => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return `${origin}/verify-estimate?ref=${encodeURIComponent(
      refNo || "PENDING"
    )}`;
  }, [refNo]);

  // ✅ EARLY RETURN
  if (loading) {
    return (
      <div className="p-10 text-center font-bold">
        LOADING SUBDIVISION PREVIEW...
      </div>
    );
  }

  // ✅ Non-hook calculations
  const totalPieces = pieces.length;
  const plotPieces = pieces.filter((p: any) => p.kind === "PLOT").length;
  const totalPieceArea = pieces.reduce(
    (s: number, p: any) => s + (p.area || 0),
    0
  );

  // TEMPLATE / MANUAL layouts need their own layout data from the input page.
  // If it did not arrive (old input page, cleared storage) there is nothing to draw or print.
  const layoutMode = planData?.subdivisionConfig?.mode;
  const isLayoutCase = String(planData?.caseType || "").toUpperCase().startsWith("LAYOUT");
  const caseLabel = isLayoutCase ? "LAYOUT PLAN" : "SUBDIVISION PLAN";
  const layoutMissing = (layoutMode === "TEMPLATE" || layoutMode === "MANUAL") && pieces.length === 0;

  // Phones: show the SAME landscape sheet as the desktop / PDF (page rotated 90°, like the construction plan)
  const mobileWrapperStyle: React.CSSProperties = isMobile
    ? {
        position: "fixed", top: "50%", left: "50%",
        width: "100vh", height: "100vw",
        transform: "translate(-50%, -50%) rotate(90deg)",
        transformOrigin: "center center",
        backgroundColor: "#ffffff",
        padding: "6px", boxSizing: "border-box",
        overflow: "auto", zIndex: 40,
      }
    : {};

  return (
    <div
      id="print-root"
      className={
        isMobile
          ? "bg-white text-black uppercase font-sans print:p-0"
          : "min-h-screen bg-white p-3 text-black uppercase font-sans print:p-0"
      }
      style={isMobile ? mobileWrapperStyle : undefined}
    >
      <style
        dangerouslySetInnerHTML={{
          __html: `
        @media print {
          @page { size: 297mm 210mm; margin: 0; }

          body:not(.paid-user) #print-root,
          body:not(.paid-user) #print-root * { display: none !important; visibility: hidden !important; }
          body:not(.paid-user)::after {
            content: "🔒 PAYMENT REQUIRED TO PRINT";
            display: block !important; visibility: visible !important;
            font-size: 28pt; font-weight: 900;
            text-align: center; color: #cc0000; padding: 80px 40px;
            position: fixed; top: 50%; left: 50%;
            transform: translate(-50%, -50%); background: #fff;
            border: 4px dashed #cc0000; width: 80%;
          }

          html, body {
            margin: 0 !important; padding: 0 !important; background: #fff !important;
            width: 297mm !important; height: 210mm !important; overflow: hidden !important;
          }
          body.paid-user * { visibility: hidden !important; }
          body.paid-user #print-root, body.paid-user #print-grid, body.paid-user #print-grid * { visibility: visible !important; }

          html body.paid-user #print-root {
            position: fixed !important; left: 0 !important; top: 0 !important;
            width: 297mm !important; height: 210mm !important; min-height: 0 !important;
            margin: 0 !important; padding: 0 !important; transform: none !important;
            overflow: hidden !important; background: #fff !important;
          }
          html body.paid-user #print-root > *:not(#print-grid) { display: none !important; }
          html body.paid-user #print-grid {
            position: absolute !important; left: 5mm !important; top: 5mm !important;
            width: 287mm !important; height: 200mm !important; max-width: none !important;
            display: flex !important; gap: 3mm !important; margin: 0 !important; padding: 2mm !important;
            border: 1.5px solid #000 !important; box-sizing: border-box !important; overflow: hidden !important;
            page-break-inside: avoid !important; break-inside: avoid !important;
          }
          html body.paid-user #print-grid #main-cad-canvas {
            flex: 1 1 auto !important; min-width: 0 !important; width: auto !important;
            height: 100% !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important;
            border: 0 !important; overflow: hidden !important; display: block !important; position: relative !important;
          }
          html body.paid-user #print-grid #cad-svg-wrap {
            position: relative !important; display: block !important; width: 100% !important;
            height: 100% !important; min-height: 0 !important;
          }
          html body.paid-user #print-grid #cad-svg {
            position: absolute !important; left: 0 !important; top: 0 !important;
            width: 100% !important; height: 100% !important; max-height: none !important;
            aspect-ratio: auto !important; display: block !important;
          }
          html body.paid-user #print-grid #main-sidebar {
            flex: 0 0 66mm !important; width: 66mm !important; height: 100% !important; min-height: 0 !important;
            margin: 0 !important; padding: 2mm !important; border: 0 !important; border-left: 1.5px solid #000 !important;
            box-sizing: border-box !important; overflow: hidden !important; font-size: 9px !important; position: relative !important;
          }
          body.paid-user #print-grid, body.paid-user #print-grid * {
            -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;
          }
          button { display: none !important; }
          svg text[opacity] { opacity: 0.08 !important; }
        }

        /* phones: print the landscape sheet rotated onto a portrait A4 */
        @media print and (orientation: portrait) {
          @page { size: 210mm 297mm; margin: 0; }
          html, body { width: 210mm !important; height: 297mm !important; }
          html body.paid-user #print-root {
            position: absolute !important; top: 0 !important; left: 297mm !important;
            width: 297mm !important; height: 210mm !important;
            transform: rotate(90deg) !important; transform-origin: top left !important;
          }
          body:not(.paid-user)::after { white-space: normal !important; max-width: 85vw !important; }
        }
      `,
        }}
      />

      {screenshotBlocker && !canPrint && (
        <div className="fixed inset-0 z-[99999] bg-black flex items-center justify-center">
          <div className="text-white text-center">
            <div className="text-6xl mb-4">🔒</div>
            <div className="text-2xl font-black">SCREEN CAPTURE DETECTED</div>
          </div>
        </div>
      )}

      {/* HEADER */}
      <div className={`${isMobile ? "max-w-full" : "max-w-[1600px] mx-auto"} flex flex-wrap justify-between items-center gap-2 bg-slate-800 text-white p-2.5 mb-2 rounded print:hidden`}>
        <button
          onClick={() => router.back()}
          className="bg-slate-700 px-3 py-1.5 text-xs font-bold rounded cursor-pointer"
        >
          ← BACK
        </button>
        <h1 className="text-xs font-black text-amber-400 order-last w-full text-center sm:order-none sm:w-auto">
          {caseLabel} PREVIEW
        </h1>
        <button
          type="button"
          onClick={() => setCadOpen(true)}
          disabled={pieces.length === 0}
          className="bg-black border border-white/60 hover:bg-white hover:text-black px-3 py-1.5 text-xs font-bold rounded cursor-pointer disabled:opacity-40"
        >
          🖥 CAD VIEW
        </button>
        <button
          onClick={handlePrintClick}
          disabled={
            layoutMissing ||
            payment.reuseChecking ||
            payment.paymentLoading ||
            (!payment.scriptLoaded && !canPrint) ||
            payment.pricingLoading
          }
          className={`px-4 py-1.5 text-xs font-bold rounded text-white ${
            layoutMissing ||
            payment.reuseChecking ||
            payment.paymentLoading ||
            (!payment.scriptLoaded && !canPrint) ||
            payment.pricingLoading
              ? "bg-gray-400 cursor-not-allowed"
              : canPrint
              ? "bg-blue-600 hover:bg-blue-700 cursor-pointer"
              : payment.isAdminUser
              ? "bg-purple-600 hover:bg-purple-700 cursor-pointer"
              : "bg-emerald-600 hover:bg-emerald-700 cursor-pointer"
          }`}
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

      {layoutMissing && (
        <div className={`${isMobile ? "max-w-full" : "max-w-[1600px] mx-auto"} mb-2 p-3 border-2 border-red-600 bg-red-50 text-red-700 text-xs font-bold print:hidden`}>
          ⚠ NO {layoutMode} LAYOUT DATA WAS RECEIVED. GO BACK TO THE INPUT PAGE, BUILD THE LAYOUT AND PRESS
          “GENERATE SUBDIVISION PLAN” AGAIN. PRINTING IS DISABLED UNTIL THE LAYOUT IS AVAILABLE.
        </div>
      )}

      {payment.renderStatusMessage()}

      {canPrint && (
        <div className={`${isMobile ? "max-w-full" : "max-w-[1600px] mx-auto"} flex gap-2 mb-2 print:hidden`}>
          <button
            onClick={handleDownloadPdf}
            disabled={!!pdfBusy}
            className="px-4 py-1.5 text-xs font-bold rounded text-white bg-emerald-600 cursor-pointer"
          >
            {pdfBusy === "download" ? "PDF BAN RAHI HAI..." : "⬇️ DOWNLOAD PDF"}
          </button>
          <button
            onClick={handleSharePdf}
            disabled={!!pdfBusy}
            className="px-4 py-1.5 text-xs font-bold rounded text-white bg-indigo-600 hover:bg-indigo-700 cursor-pointer"
          >
            {pdfBusy === "share" ? "PDF BAN RAHI HAI..." : "📤 SHARE (WHATSAPP / MAIL)"}
          </button>
        </div>
      )}

      {canPrint && (
        <div className={`${isMobile ? "max-w-full" : "max-w-[1600px] mx-auto"} mb-2 print:hidden border border-black bg-yellow-50 p-2 flex flex-wrap items-center gap-2 text-[11px] font-bold`}>
          <span>✍️ SIGNATURE ON SHEET:</span>
          <select
            value={signMode}
            onChange={(e) => { const v = e.target.value as SignMode; setSignMode(v); saveSign("subdivisionSignMode", v); }}
            className="border border-black bg-white px-2 py-1 text-[11px] font-bold cursor-pointer"
          >
            <option value="DIGITAL">DIGITAL SIGN (ER. JAYANT TOMAR)</option>
            <option value="OWN">MY OWN SIGNATURE (UPLOAD)</option>
            <option value="MANUAL">MANUAL SIGN (SIGN BY HAND AFTER PRINT)</option>
            <option value="NONE">NO SIGNATURE (QR ONLY)</option>
          </select>
          {signMode === "OWN" && (
            <>
              <label className="bg-blue-600 text-white px-2 py-1 rounded cursor-pointer">
                {signImg ? "🔄 CHANGE IMAGE" : "📁 UPLOAD SIGNATURE"}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => { handleSignUpload(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              {signImg && (
                <button type="button" onClick={() => { setSignImg(null); saveSign("subdivisionSignImg", null); }} className="bg-red-600 text-white px-2 py-1 rounded cursor-pointer">
                  ✕ REMOVE
                </button>
              )}
            </>
          )}
          {(signMode === "OWN" || signMode === "MANUAL") && (
            <>
              <input
                value={signName}
                onChange={(e) => { setSignName(e.target.value); saveSign("subdivisionSignName", e.target.value); }}
                placeholder="SIGNER NAME"
                className="border border-black bg-white px-2 py-1 text-[11px] w-40"
              />
              <input
                value={signReg}
                onChange={(e) => { setSignReg(e.target.value); saveSign("subdivisionSignReg", e.target.value); }}
                placeholder="REG. NO. / DESIGNATION (OPTIONAL)"
                className="border border-black bg-white px-2 py-1 text-[11px] w-56 max-w-full"
              />
            </>
          )}
          {signMode === "DIGITAL" && (
            <a
              href="/api/sign-pdf?format=cer"
              className="bg-emerald-700 text-white px-2 py-1 rounded cursor-pointer no-underline"
              title="Install once in Adobe Reader (Edit → Preferences → Signatures → Identities & Trusted Certificates) to see the green tick"
            >
              🔐 DOWNLOAD CERTIFICATE (.cer)
            </a>
          )}
          <span className="font-normal text-gray-600">
            {signMode === "DIGITAL"
              ? "Downloaded / shared PDF carries a real digital signature — open it in Adobe Reader and click the signature to see the certificate."
              : "Choice is remembered; it appears in the sheet, PDF and print."}
          </span>
        </div>
      )}

      {/* LAYOUT NOTES (screen only) */}
      {(layoutIssues.length > 0 || layoutNotes.length > 0) && (
        <div className={`${isMobile ? "max-w-full" : "max-w-[1600px] mx-auto"} mb-2 p-2 border border-black bg-gray-50 text-[10px] font-bold print:hidden`}>
          {layoutIssues.slice(0, 6).map((m, i) => (
            <div key={`i${i}`}>⚠ {m}</div>
          ))}
          {layoutNotes.length > 0 && (
            <div>ℹ {layoutNotes.length} piece(s) were trimmed to the plot outline.</div>
          )}
        </div>
      )}

      {/* MAIN GRID */}
      <div id="print-grid" className={`${isMobile ? "max-w-full p-1.5" : "max-w-[1600px] mx-auto p-2.5"} bg-white border-2 border-black grid grid-cols-12 gap-3 print:border-2 print:border-black print:p-2 print:box-border`}>
        {/* LEFT: CANVAS */}
        <div id="main-cad-canvas" className="col-span-8 md:col-span-9 border-2 border-black p-1.5 flex flex-col bg-white text-black print:min-h-0 print:border-0">
          <div className={`border-b border-black pb-1 mb-1 flex flex-wrap justify-between gap-1 ${isMobile ? "text-[9px]" : "text-[11px]"} font-bold print:hidden`}>
            <span>PROJECT: {isLayoutCase ? "LAYOUT" : "SUBDIVISION LAYOUT"} ({activeRoadFacing})</span>
            <span className="text-gray-600">SCALE: N.T.S.</span>
          </div>
          <div id="cad-svg-wrap" className="flex-1 w-full flex items-center justify-center bg-white overflow-visible relative print:min-h-0">
            <svg
              id="cad-svg"
              viewBox={`-500 -460 1000 920`}
              preserveAspectRatio="xMidYMid meet"
              className="w-full h-auto"
              style={{ aspectRatio: "1000 / 920" }}
            >
              <rect
                x="-500"
                y="-460"
                width="1000"
                height="920"
                fill="#ffffff"
              />
              <SubdivisionCanvas
                plotDimensions={{
                  ...(plotDimensions || {}),
                  A: dimA,
                  B: dimB,
                  C: dimC,
                  D: dimD,
                }}
                roadFacingOption={activeRoadFacing}
                boundaries={{
                  north: boundaries.north || "",
                  south: boundaries.south || "",
                  east: boundaries.east || "",
                  west: boundaries.west || "",
                }}
                measurementUnit={measurementUnit}
                roadWidthNorth={roadWidthNorth}
                roadWidthSouth={roadWidthSouth}
                roadWidthEast={roadWidthEast}
                roadWidthWest={roadWidthWest}
                pieces={pieces}
                scale={canvasScale}
                outline={outline}
              />
            </svg>
          </div>
        </div>

        {/* RIGHT SIDEBAR */}
        <div id="main-sidebar" className={`col-span-4 md:col-span-3 border-2 border-black ${isMobile ? "p-1.5 text-[9px]" : "p-3 text-[11px]"} flex flex-col justify-between bg-white print:border-0`}>
          <div className="flex-1 min-h-0 overflow-hidden">
            <div className="text-center font-black text-lg border-b-2 border-black pb-1 mb-1">
              🏗️ LNT CONSULTANT
            </div>
            <div className="text-center text-[10px] font-bold text-gray-600 mb-1">
              {caseLabel}
            </div>

            <div className="border border-black p-1.5 mb-1 bg-gray-50">
              <div className="font-bold text-xs border-b border-black pb-1 mb-1">
                REFERENCE
              </div>
              <div className="font-mono text-[10px] font-bold text-slate-800 break-all">
                {refNo || "DRAFT"}
              </div>
              <div className="text-[9px] text-gray-600 mt-1">
                DATE: {new Date().toLocaleDateString("en-IN")}
              </div>
            </div>

            <div className="border border-black p-1.5 mb-1 bg-gray-50">
              <div className="font-bold text-xs border-b border-black pb-1 mb-1">
                CUSTOMER DETAILS
              </div>
              <div className="break-words text-[10px]">
                <strong>NAME:</strong> {customerName}
              </div>
              <div className="break-words text-[10px] mt-0.5">
                <strong>ADDRESS:</strong> {propertyAddress}
              </div>
            </div>

            <div className="border border-black p-1.5 mb-1 bg-gray-50">
              <div className="font-bold text-xs border-b border-black pb-1 mb-1">
                PLOT DETAILS
              </div>
              <div className="flex justify-between text-[10px]">
                <span>PLOT AREA:</span>
                <span>{Number(safePlotArea).toFixed(2)} SQFT</span>
              </div>
              <div className="flex justify-between text-[10px] text-gray-600 mt-1">
                <span>SIZE:</span>
                <span>
                  {isIrregularPlot ? `${boxW.toFixed(1)}' × ${boxD.toFixed(1)}' (${plotShapeFromData})` : `${dimA}' × ${dimC}'`}
                </span>
              </div>
            </div>

            <div className="border border-black p-1.5 mb-1 bg-gray-50" id="plot-schedule">
              <div className="font-bold text-xs border-b border-black pb-1 mb-1 flex justify-between">
                <span>PLOT SCHEDULE</span>
                <span className="font-normal text-[9px]">
                  {plotPieces} PLOT{plotPieces === 1 ? "" : "S"} · {pieces.length - plotPieces} ROAD/OPEN
                </span>
              </div>
              {pieces.length === 0 && (
                <div className="text-[10px] text-gray-500 italic">No pieces generated.</div>
              )}
              {/* every plot / road / open piece is listed — nothing is clipped or scrolled in print */}
              {(() => {
                const n = pieces.length;
                const cols = n > 72 ? 4 : n > 36 ? 3 : n > 14 ? 2 : 1;
                const fs = n > 72 ? "6px" : n > 36 ? "7px" : n > 14 ? "8px" : "9px";
                const showArea = cols <= 2;
                const sorted = [...pieces].sort(
                  (x: any, y: any) => (x.kind === "PLOT" ? 0 : 1) - (y.kind === "PLOT" ? 0 : 1) || (x.number || 0) - (y.number || 0)
                );
                // row-by-row grid: every plot / road / open piece is listed, nothing is scrolled or cut
                return (
                  <div className="leading-tight" style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, columnGap: "6px", fontSize: fs }}>
                    {sorted.map((p: any, i: number) => (
                      <div key={i} className="flex justify-between gap-1 border-b border-gray-300 py-px overflow-hidden">
                        <span className="font-bold whitespace-nowrap">{p.label}</span>
                        <span className="whitespace-nowrap">
                          {p.isRect ? `${Number(p.bbox.w.toFixed(1))}×${Number(p.bbox.h.toFixed(1))}` : "IRR"}
                          {showArea ? ` · ${p.area.toFixed(0)}` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })()}
              <div className={`text-[8px] text-gray-600 mt-1 flex justify-between ${pieces.length > 36 ? "hidden" : ""}`}>
                <span>AREA IN {measurementUnit === "METERS" ? "SQ.M" : "SQ.FT"}</span>
                <span>ALLOCATED: {totalPieceArea.toFixed(0)}</span>
              </div>
            </div>
          </div>

          <div className="border-t-2 border-black pt-2">
            {canPrint ? (
              <>
                <div className="flex flex-row items-center justify-between gap-2 p-1">
                  <div className="flex flex-col items-center shrink-0">
                    <QRCodeSVG value={qrVerifyUrl} size={isMobile ? 55 : 75} level="M" bgColor="#ffffff" fgColor="#000000" />
                    <p className={`${isMobile ? "text-[6px]" : "text-[7px]"} mt-1 text-gray-500 font-bold text-center`}>SCAN TO VERIFY</p>
                  </div>
                  {signMode !== "NONE" && (
                    <div className="flex flex-col items-center justify-end flex-1 min-w-0">
                      {signMode === "DIGITAL" && (
                        <>
                          <img src="/signature-jayant-tomar.png" alt="Authorised Signature" className="h-14 w-auto object-contain" />
                          <p className={`${isMobile ? "text-[7px]" : "text-[8px]"} font-bold text-slate-700 mt-0.5`}>ER. JAYANT TOMAR</p>
                          <p className={`${isMobile ? "text-[6px]" : "text-[7px]"} font-bold text-slate-600 leading-tight`}>T &amp; CP REGD. NO.</p>
                          <p className={`${isMobile ? "text-[6px]" : "text-[7px]"} font-bold text-slate-600 leading-tight`}>23IND-IER050924212</p>
                        </>
                      )}
                      {signMode === "OWN" && (
                        <>
                          {signImg ? (
                            <img src={signImg} alt="Signature" className="h-14 max-w-full w-auto object-contain" />
                          ) : (
                            <div className="h-14 w-full border border-dashed border-gray-400 flex items-center justify-center text-[7px] text-gray-400 font-bold">UPLOAD SIGNATURE</div>
                          )}
                          {signName && <p className={`${isMobile ? "text-[7px]" : "text-[8px]"} font-bold text-slate-700 mt-0.5 text-center break-words`}>{signName.toUpperCase()}</p>}
                          {signReg && <p className={`${isMobile ? "text-[6px]" : "text-[7px]"} font-bold text-slate-600 leading-tight text-center break-words`}>{signReg.toUpperCase()}</p>}
                        </>
                      )}
                      {signMode === "MANUAL" && (
                        <>
                          <div className="h-14 w-full border-b border-black" />
                          {signName && <p className={`${isMobile ? "text-[7px]" : "text-[8px]"} font-bold text-slate-700 mt-0.5 text-center break-words`}>{signName.toUpperCase()}</p>}
                          {signReg && <p className={`${isMobile ? "text-[6px]" : "text-[7px]"} font-bold text-slate-600 leading-tight text-center break-words`}>{signReg.toUpperCase()}</p>}
                        </>
                      )}
                    </div>
                  )}
                </div>
                {signMode === "DIGITAL" && (
                  <div className={`${isMobile ? "text-[8px] p-1.5" : "text-[9px] p-2"} text-blue-900 border border-blue-200 bg-blue-50 rounded text-left w-full shadow-sm mt-1`}>
                    <p className="font-bold border-b border-blue-200 mb-1">✓ DIGITALLY VERIFIED</p>
                    <p className="font-bold">Er. J.TOMAR</p>
                    <p className="mt-1 break-words">Digitally Verified &amp; Approved</p>
                  </div>
                )}
                <div className="border-t border-black pt-1 mt-1 text-center">
                  <p className={`font-bold ${isMobile ? "text-[9px]" : "text-[10px]"}`}>
                    {signMode === "NONE" ? "SCAN QR TO VERIFY" : "AUTHORISED SIGNATORY"}
                  </p>
                </div>
              </>
            ) : (
              <div className="border-2 border-dashed border-red-400 rounded p-3 text-center bg-red-50">
                <p className="text-[12px] text-red-700 font-black">
                  ⚠️ DRAFT COPY
                </p>
                <p className="text-[9px] text-red-600 font-bold mt-1">
                  NOT VALID FOR USE
                </p>
                <p className="text-[9px] text-red-600 font-bold mt-1">
                  🔒 PAY TO UNLOCK QR &amp; SIGNATURE
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
      {/* FULL-SCREEN CAD VIEWER (zoom / pan; handy on mobile where the sheet is small) */}
      <CadViewModal
        open={cadOpen}
        onClose={() => setCadOpen(false)}
        title={`CAD VIEW — ${isLayoutCase ? "LAYOUT" : "SUBDIVISION LAYOUT"}`}
        aspect={1000 / 920}
        shapeName={String(plotShapeFromData).toUpperCase()}
        road={activeRoadFacing}
        status={`${pieces.filter((p: any) => p.kind === "PLOT").length} PLOTS · ${pieces.length} PIECES · ${activeRoadFacing}`}
      >
        <svg viewBox="-500 -460 1000 920" className="w-full h-auto" style={{ aspectRatio: "1000 / 920", display: "block" }}>
          <rect x="-500" y="-460" width="1000" height="920" fill="#ffffff" />
          <SubdivisionCanvas
            plotDimensions={{ ...(plotDimensions || {}), A: dimA, B: dimB, C: dimC, D: dimD }}
            roadFacingOption={activeRoadFacing}
            boundaries={{
              north: boundaries.north || "",
              south: boundaries.south || "",
              east: boundaries.east || "",
              west: boundaries.west || "",
            }}
            measurementUnit={measurementUnit}
            roadWidthNorth={roadWidthNorth}
            roadWidthSouth={roadWidthSouth}
            roadWidthEast={roadWidthEast}
            roadWidthWest={roadWidthWest}
            pieces={pieces}
            scale={canvasScale}
            outline={outline}
          />
        </svg>
      </CadViewModal>
    </div>
  );
}