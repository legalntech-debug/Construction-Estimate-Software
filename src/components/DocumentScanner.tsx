"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import {
  extractFromText,
  formatAddress,
  formatAddressPrompt,
  resultFromAi,
  type Boundaries,
  formatAddressLocal,
  reconcileDigits,
  DOC_TYPE_LABEL,
  type AddressParts,
  type DocType,
  type ScanResult,
} from "../lib/docScan/extract";
import { applyLearned, loadLearning, saveFeedback, type FieldSnap } from "../lib/docScan/learning";

/**
 * FREE document scanner (no server, no API key, nothing is uploaded):
 *  - PDF / photo -> browser OCR (Tesseract, Hindi + English)
 *  - Sale / Gift / Release deed or Khasra -> buyer, address, plot area
 *  - Result is shown in a REVIEW popup; the form is filled only after the user confirms.
 */

export interface ScanCompleteData {
  customerName: string;
  propertyAddress: string;
  plotArea: string; // always SQ.FT (digits only) or "" if not convertible
  docType?: DocType;
  /** Same data in Devanagari (as written in the document) - for forms drafted in Hindi/Marathi */
  customerNameLocal?: string;
  boundaries?: Boundaries;
  boundariesLocal?: Boundaries;
  areaText?: string;
  propertyAddressLocal?: string;
}

interface DocumentScannerProps {
  onScanComplete: (data: ScanCompleteData) => void;
  label?: string;
  className?: string;
}

const MAX_PAGES = 12; // offline OCR: pages tried (stops early once everything is found)
const MAX_AI_PAGES = 8; // pages sent to the AI reader
const TIME_BUDGET_MS = 5000; // offline reading never runs longer than this: whatever is found by then is shown, the rest is typed by the user
const OCR_SIDE = 2000; // longest page side (px) given to the reader - smaller = much faster

/** a text layer is usable only if it really contains readable words (old Kruti-Dev style PDFs give garbage) */
const GOOD_TEXT = /(विक्रय|क्रेता|विक्रेता|भूखण्ड|भूखंड|खसरा|दानपत्र|हक\s*त्याग|तहसील|sale\s*deed|purchaser|vendee|vendor|survey|plot|khasra|gift\s*deed|release\s*deed|registration)/i;

/**
 * Clean-up for OCR: grayscale, contrast stretch, light blur and (optionally) Otsu black/white.
 * Binarising removes scan noise / highlighter colour and makes the Hindi reader far more accurate
 * on registry PDFs; `binarize=false` is kept as a second chance for uneven phone photos.
 */
function prepareCanvas(src: CanvasImageSource, w: number, h: number, binarize = true): HTMLCanvasElement {
  const target = OCR_SIDE;
  const scale = Math.min(2.2, Math.max(0.5, target / Math.max(w, h)));
  const cw = Math.round(w * scale);
  const ch = Math.round(h * scale);
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas not available");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(src, 0, 0, cw, ch);
  const img = ctx.getImageData(0, 0, cw, ch);
  const d = img.data;
  const n = cw * ch;
  // grayscale using the brightest channel -> coloured highlighter / stamps turn white, black ink stays black
  const gray = new Uint8ClampedArray(n);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    gray[p] = Math.max(d[i], d[i + 1], d[i + 2]) * 0.5 + (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 * 0.5;
  }
  // 3x3 box blur (cheap denoise)
  const blur = new Uint8ClampedArray(n);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      let sum = 0, cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= ch) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= cw) continue;
          sum += gray[yy * cw + xx];
          cnt++;
        }
      }
      blur[y * cw + x] = sum / cnt;
    }
  }
  const hist = new Uint32Array(256);
  for (let p = 0; p < n; p++) hist[blur[p]]++;
  let out: Uint8ClampedArray;
  if (binarize) {
    // Otsu threshold
    let sumAll = 0;
    for (let v = 0; v < 256; v++) sumAll += v * hist[v];
    let wB = 0, sumB = 0, best = 0, thr = 128;
    for (let v = 0; v < 256; v++) {
      wB += hist[v];
      if (!wB) continue;
      const wF = n - wB;
      if (!wF) break;
      sumB += v * hist[v];
      const mB = sumB / wB, mF = (sumAll - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = v; }
    }
    out = new Uint8ClampedArray(n);
    for (let p = 0; p < n; p++) out[p] = blur[p] > thr ? 255 : 0;
  } else {
    let lo = 0, hi = 255, acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > n * 0.01) { lo = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > n * 0.01) { hi = v; break; } }
    const range = Math.max(40, hi - lo);
    out = new Uint8ClampedArray(n);
    for (let p = 0; p < n; p++) out[p] = Math.max(0, Math.min(255, ((gray[p] - lo) * 255) / range));
  }
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    d[i] = d[i + 1] = d[i + 2] = out[p];
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

type PageData = { src: CanvasImageSource; w: number; h: number };
/** pages are rendered one at a time (a 19-page deed would otherwise fill the phone memory) */
type PageSrc = { get: () => Promise<PageData>; text?: () => Promise<string> };

async function imageFileToSource(file: File): Promise<PageData> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("Image could not be opened"));
      i.src = url;
    });
    // draw once into a canvas so the object URL can be released
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext("2d")!.drawImage(img, 0, 0);
    return { src: c, w: c.width, h: c.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function pdfToSources(file: File, maxPages: number): Promise<PageSrc[]> {
  const pdfjsLib = await import("pdfjs-dist");
  if (typeof window !== "undefined" && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.mjs`;
  }
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const out: PageSrc[] = [];
  const n = Math.min(pdf.numPages, maxPages);
  for (let p = 1; p <= n; p++) {
    out.push({
      // embedded text layer: instant and exact for digital PDFs (e-registry downloads); empty for scans
      text: async () => {
        try {
          const page = await pdf.getPage(p);
          const tc = await page.getTextContent();
          let line = "", lastY: number | null = null, txt = "";
          for (const it of tc.items as any[]) {
            if (typeof it.str !== "string") continue;
            const y = it.transform?.[5] ?? 0;
            if (lastY !== null && Math.abs(y - lastY) > 3) { txt += line + "\n"; line = ""; }
            line += (line && !line.endsWith(" ") ? " " : "") + it.str;
            lastY = y;
          }
          return txt + line;
        } catch { return ""; }
      },
      get: async () => {
        const page = await pdf.getPage(p);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: OCR_SIDE / Math.max(base.width, base.height) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas not available");
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        return { src: canvas, w: canvas.width, h: canvas.height };
      },
    });
  }
  return out;
}

const isComplete = (r: ScanResult) =>
  r.buyers.length > 0 &&
  (!!r.address.plot || !!r.address.survey) &&
  !!r.address.village &&
  !!r.address.district &&
  !!r.area &&
  (r.docType === "KHASRA" || [r.boundaries.east, r.boundaries.west, r.boundaries.north, r.boundaries.south].filter(Boolean).length >= 3);

export default function DocumentScanner({ onScanComplete, label = "📄 SCAN & FILL", className }: DocumentScannerProps) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [aiEnabled, setAiEnabled] = useState(false); // server has a GEMINI_API_KEY
  const [useAi, setUseAi] = useState(true);
  const [fromAi, setFromAi] = useState(false);
  useEffect(() => { fromAiRef.current = fromAi; }, [fromAi]);
  const [partialNote, setPartialNote] = useState("");
  // learning from corrections (needs the user's tick; only field values are stored, never the document)
  const [learnConsent, setLearnConsent] = useState(false);
  const learnMap = useRef<Map<string, string>>(new Map());
  const autoSnap = useRef<FieldSnap | null>(null);
  const fromAiRef = useRef(false);
  // reader workers are created once (while the user is still choosing the file) and kept for the next scan
  const poolRef = useRef<Promise<{ h: any; e: any }[]> | null>(null);
  const getPool = () => {
    if (!poolRef.current) {
      poolRef.current = (async () => {
        const { createWorker } = await import("tesseract.js");
        setStatus("LOADING HINDI+ENGLISH READER (first time only)...");
        const mobile = typeof navigator !== "undefined" && /Mobi|Android/i.test(navigator.userAgent);
        const n = Math.max(1, Math.min(mobile ? 2 : 3, ((typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 2) - 1));
        return Promise.all(Array.from({ length: n }, async () => ({ h: await createWorker(["hin", "eng"], 1), e: await createWorker("eng") })));
      })().catch((e) => { poolRef.current = null; throw e; });
    }
    return poolRef.current;
  };
  useEffect(() => () => { poolRef.current?.then((p: { h: any; e: any }[]) => p.forEach((w: { h: any; e: any }) => { try { w.h.terminate(); w.e.terminate(); } catch {} })).catch(() => {}); }, []);

  useEffect(() => {
    try { if (localStorage.getItem("scanUseAi") === "0") setUseAi(false); } catch {}
    try { if (localStorage.getItem("scanLearnConsent") === "1") setLearnConsent(true); } catch {}
    loadLearning(supabase).then((m) => { learnMap.current = m; }).catch(() => {});
    fetch("/api/scan-document").then((r) => r.json()).then((j) => setAiEnabled(!!j?.enabled)).catch(() => {});
  }, []);

  // review state
  const [rawText, setRawText] = useState("");
  const [ocrConf, setOcrConf] = useState<number | null>(null);
  const [docType, setDocType] = useState<DocType>("UNKNOWN");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [buyerSel, setBuyerSel] = useState<{ en: string; use: boolean; role?: string; original?: string; how?: string; local?: string; auto?: string }[]>([]);
  const [parts, setParts] = useState<AddressParts>({ plot: "", colony: "", survey: "", village: "", tehsil: "", district: "" });
  const [sqft, setSqft] = useState("");
  const [showText, setShowText] = useState(false);
  const [bnd, setBnd] = useState<Boundaries>({ east: "", west: "", north: "", south: "" });
  const [addrStyle, setAddrStyle] = useState<"PROMPT" | "ON_SURVEY">("PROMPT");

  const load = (r0: ScanResult) => {
    const r = applyLearned(r0, learnMap.current); // spelling fixes learned from earlier corrections
    setResult(r);
    {
      const bs = r.parties.filter((p) => p.role === "BUYER").slice(0, 3);
      const sq = r.area?.sqft != null ? String(r.area.sqft) : "";
      autoSnap.current = {
        name: bs.map((p) => ((p as any).formal || p.en).trim().toUpperCase()).join(" & "),
        plot: r.address.plot || "", colony: r.address.colony || "", survey: r.address.survey || "", village: r.address.village || "",
        tehsil: r.address.tehsil || "", district: r.address.district || "", phNo: r.address.phNo || "", area: sq,
        east: r.boundaries.east || "", west: r.boundaries.west || "", north: r.boundaries.north || "", south: r.boundaries.south || "",
      };
    }
    // all names found, with the role the scanner understood; only BUYER ones are ticked
    const ps = r.parties.length ? r.parties : r.buyers.map((b) => ({ ...b, role: "BUYER" as const, how: "" }));
    let ticked = 0;
    setBuyerSel(ps.map((p) => ({ en: (p as any).formal || p.en, auto: (p as any).formal || p.en, original: p.original, local: (p as any).formalLocal || p.original, role: p.role, how: p.how, use: p.role === "BUYER" && ticked++ < 3 })));
    setBnd(r.boundaries);
    setParts(r.address);
    setSqft(r.area?.sqft != null ? String(r.area.sqft) : "");
  };

  const runScan = async (files: File[]) => {
    setBusy(true);
    setError("");
    setPartialNote("");
    try {
      setStatus("PREPARING...");
      const pages: PageSrc[] = [];
      for (const f of files) {
        if (pages.length >= MAX_PAGES) break;
        if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) {
          pages.push(...(await pdfToSources(f, MAX_PAGES - pages.length)));
        } else {
          pages.push({ get: () => imageFileToSource(f) });
        }
      }
      if (!pages.length) throw new Error("No readable page");

      // 1) optional AI reading (server-side Gemini, your own prompt). Any failure -> free offline reader below.
      if (aiEnabled && useAi) {
        try {
          setStatus("AI IS READING THE DOCUMENT...");
          const { data: sess } = await supabase.auth.getSession();
          const token = sess.session?.access_token;
          if (token) {
            const form = new FormData();
            for (const pg of pages.slice(0, MAX_AI_PAGES)) {
              const p = await pg.get();
              const cv = prepareCanvas(p.src, p.w, p.h, false);
              const k = Math.min(1, 1700 / Math.max(cv.width, cv.height));
              const out = document.createElement("canvas");
              out.width = Math.round(cv.width * k);
              out.height = Math.round(cv.height * k);
              out.getContext("2d")!.drawImage(cv, 0, 0, out.width, out.height);
              const blob: Blob | null = await new Promise((res) => out.toBlob(res, "image/jpeg", 0.72));
              if (blob) form.append("files", blob, "page.jpg");
            }
            const resp = await fetch("/api/scan-document", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
            const j = await resp.json().catch(() => null);
            if (resp.ok && j?.ok && j.data) {
              const r = resultFromAi(j.data);
              if (r.parties.length || r.address.survey || r.address.plot || r.area) {
                setRawText("(read by AI)");
                setOcrConf(null);
                setDocType(r.docType);
                setFromAi(true);
                load(r);
                setOpen(true);
                return;
              }
            }
          }
        } catch {
          /* fall through to offline OCR */
        }
      }
      setFromAi(false);

      // 2) free offline reader. Step A: embedded text layer (instant). Step B: parallel OCR with a hard time budget.
      const pageTexts: string[] = new Array(pages.length).fill("");
      const have: boolean[] = new Array(pages.length).fill(false);
      const ordered = () => pageTexts.filter(Boolean).join("\n");
      let last: ScanResult | null = null;
      const t0 = performance.now();
      setStatus("READING...");
      const layer = await Promise.all(pages.map(async (pg) => (pg.text ? await pg.text() : "")));
      layer.forEach((t, i) => {
        if (t.replace(/\s/g, "").length > 150 && GOOD_TEXT.test(t)) { pageTexts[i] = reconcileDigits(t, ""); have[i] = true; }
      });
      if (have.some(Boolean)) {
        last = extractFromText(ordered());
        if (isComplete(last) || have.every(Boolean)) {
          setRawText(ordered());
          setOcrConf(100);
          setDocType(last.docType);
          setPartialNote("");
          load(last);
          setOpen(true);
          return;
        }
      }

      const pool = await getPool();
      const tOcr = performance.now(); // model download / start-up time is not counted in the budget
      let confSum = 0, confN = 0, softTries = 0, finished = false, timedOut = false;
      let next = 0;
      const todo = pages.map((_, i) => i).filter((i) => !have[i]);
      const worker = async (w: { h: any; e: any }) => {
        while (!finished) {
          if (performance.now() - tOcr > TIME_BUDGET_MS) { timedOut = true; return; }
          const k = next++;
          if (k >= todo.length) return;
          const i = todo[k];
          setStatus(`READING PAGE ${i + 1} OF ${pages.length}...`);
          const pd = await pages[i].get();
          const bin = prepareCanvas(pd.src, pd.w, pd.h, true);
          const [h, e] = await Promise.all([w.h.recognize(bin), w.e.recognize(bin)]);
          pageTexts[i] = reconcileDigits(h.data.text || "", e.data.text || "");
          have[i] = true;
          confSum += h.data.confidence || 0;
          confN++;
          last = extractFromText(ordered());
          const early = performance.now() - tOcr < TIME_BUDGET_MS * 0.5;
          if (early && softTries < 1 && pageTexts[i].length > 400 && /(भूखण्ड|भूखंड|खसरा|क्रेता|विक्रय|दान|plot|survey|purchaser)/i.test(pageTexts[i]) && !isComplete(last)) {
            softTries++;
            const soft = prepareCanvas(pd.src, pd.w, pd.h, false);
            const [h2, e2] = await Promise.all([w.h.recognize(soft), w.e.recognize(soft)]);
            pageTexts[i] += "\n" + reconcileDigits(h2.data.text || "", e2.data.text || "");
            last = extractFromText(ordered());
          }
          if (isComplete(last)) finished = true; // enough found: stop early
        }
      };
      await Promise.all(pool.map(worker));
      if (!last) last = extractFromText(ordered());
      const combined = ordered();
      setPartialNote(timedOut && !isComplete(last) ? `Reading stopped after ${Math.round(TIME_BUDGET_MS / 1000)} seconds to keep things fast - please check the fields and fill any missing ones by hand.` : "");
      void t0;

      setRawText(combined);
      setOcrConf(confN ? Math.round(confSum / confN) : null);
      setDocType(last!.docType);
      load(last!);
      setOpen(true);
    } catch (err: any) {
      setError("Document could not be read. Use a clear, straight, well-lit photo or PDF and try again.");
    } finally {
      setBusy(false);
      setStatus("");
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const changeType = (t: DocType) => {
    setDocType(t);
    if (fromAi) return;
    load(extractFromText(rawText, t));
  };

  const customerName = buyerSel.filter((b) => b.use && b.en.trim()).map((b) => b.en.trim().toUpperCase()).join(" & ");
  const address = useMemo(() => (addrStyle === "PROMPT" ? formatAddressPrompt(parts) : formatAddress(parts)), [parts, addrStyle]);

  const warnings = useMemo(() => {
    const w: string[] = [];
    if (ocrConf != null && ocrConf < 60) w.push(`Scan quality is low (${ocrConf}%). Please verify every field carefully.`);
    if (partialNote) w.push(partialNote);
    if (result) w.push(...result.warnings);
    if (!customerName) w.push("Customer name is empty.");
    return w;
  }, [result, ocrConf, customerName, partialNote]);

  const apply = () => {
    const local = buyerSel
      .filter((b) => b.use && b.en.trim())
      .map((b) => (b.local && b.auto && b.en.trim().toUpperCase() === b.auto.toUpperCase() ? b.local : b.en.trim()))
      .join(" व ");
    const bLocal = (k: keyof Boundaries) => (result && bnd[k] === result.boundaries[k] && result.boundariesLocal[k] ? result.boundariesLocal[k] : bnd[k]);
    onScanComplete({
      customerNameLocal: local,
      boundaries: bnd,
      boundariesLocal: { east: bLocal("east"), west: bLocal("west"), north: bLocal("north"), south: bLocal("south") },
      areaText: result?.areaText,
      propertyAddressLocal: result ? (result.addressLocalOverride && JSON.stringify(parts) === JSON.stringify(result.address) ? result.addressLocalOverride : formatAddressLocal(parts, result.address, result.addressOriginal)) : address,
      customerName,
      propertyAddress: address,
      plotArea: sqft.replace(/[^0-9.]/g, ""),
      docType,
    });
    if (learnConsent && autoSnap.current) {
      const final: FieldSnap = {
        name: customerName, plot: parts.plot || "", colony: parts.colony || "", survey: parts.survey || "", village: parts.village || "",
        tehsil: parts.tehsil || "", district: parts.district || "", phNo: parts.phNo || "", area: sqft.replace(/[^0-9.]/g, ""),
        east: bnd.east, west: bnd.west, north: bnd.north, south: bnd.south,
      };
      void saveFeedback(supabase, { docType, source: fromAiRef.current ? "AI" : "OFFLINE", auto: autoSnap.current, final }).catch(() => {});
    }
    setOpen(false);
  };

  const field = (labelTxt: string, key: "plot" | "colony" | "survey" | "village" | "tehsil" | "district" | "phNo" | "state", orig?: string) => (
    <div>
      <label className="block text-[10px] font-bold text-gray-600">{labelTxt}</label>
      <input
        value={parts[key] ?? ""}
        onChange={(e) => setParts((p) => ({ ...p, [key]: e.target.value.toUpperCase() }))}
        className={`w-full border p-1.5 text-xs uppercase ${parts[key] ? "border-gray-400" : "border-amber-400 bg-amber-50"}`}
        placeholder="NOT FOUND"
      />
      {orig ? <div className="text-[10px] text-gray-500 normal-case">Document: {orig}</div> : null}
    </div>
  );

  return (
    <>
      <input
        type="file"
        ref={fileRef}
        accept="image/*,application/pdf"
        multiple
        onChange={(e) => {
          const fs = Array.from(e.target.files || []);
          if (fs.length) void runScan(fs);
        }}
        className="hidden"
      />

      <button
        type="button"
        onClick={() => { if (!(aiEnabled && useAi)) void getPool().catch(() => {}); fileRef.current?.click(); }}
        disabled={busy}
        title="Upload a Sale / Gift / Release deed or Khasra (PDF or photo) to auto-fill customer name, address and plot area. Free."
        className={
          className ||
          "cursor-pointer bg-blue-600 text-white px-4 py-2 text-[10pt] font-bold uppercase border border-black hover:bg-blue-700 transition flex items-center gap-2 whitespace-nowrap disabled:opacity-60"
        }
      >
        {busy ? status || "PROCESSING..." : label}
      </button>
      {aiEnabled ? (
        <label className="text-[10px] font-bold normal-case flex items-center gap-1 whitespace-nowrap" title="AI reads the document more accurately. The page images are sent to Google Gemini. Untick to use only the free offline reader.">
          <input type="checkbox" checked={useAi} onChange={(e) => { setUseAi(e.target.checked); try { localStorage.setItem("scanUseAi", e.target.checked ? "1" : "0"); } catch {} }} />
          AI
        </label>
      ) : null}
      {error ? <span className="text-red-600 text-[10px] normal-case font-semibold">{error}</span> : null}

      {open && result && (
        <div className="fixed inset-0 z-[9999] bg-black/60 flex items-center justify-center p-2 normal-case">
          <div className="bg-white text-black w-full max-w-2xl max-h-[94vh] overflow-y-auto border-2 border-black shadow-2xl">
            <div className="bg-blue-900 text-white px-4 py-2 font-bold text-sm flex justify-between items-center sticky top-0">
              <span>CHECK SCANNED DETAILS BEFORE FILLING</span>
              <button type="button" onClick={() => setOpen(false)} className="text-white text-lg leading-none">×</button>
            </div>

            <div className="p-3 space-y-3 text-xs">
              {warnings.length > 0 && (
                <ul className="bg-amber-50 border border-amber-300 p-2 space-y-0.5 list-disc pl-5 text-amber-900">
                  {warnings.map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              )}

              <div>
                <label className="block text-[10px] font-bold text-gray-600">DOCUMENT TYPE (decides who is treated as the customer)</label>
                <select value={docType} onChange={(e) => changeType(e.target.value as DocType)} className="w-full border border-gray-400 p-1.5 text-xs">
                  {(Object.keys(DOC_TYPE_LABEL) as DocType[]).map((t) => (
                    <option key={t} value={t}>{DOC_TYPE_LABEL[t]}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-600">CUSTOMER NAME (tick the right person/s)</label>
                {buyerSel.length === 0 && (
                  <button type="button" className="text-blue-700 underline" onClick={() => setBuyerSel([{ en: "", use: true }])}>+ type name manually</button>
                )}
                {buyerSel.map((b, i) => (
                  <div key={i} className="flex items-center gap-2 mb-1">
                    <input type="checkbox" checked={b.use} onChange={(e) => setBuyerSel((s) => s.map((x, j) => (j === i ? { ...x, use: e.target.checked } : x)))} />
                    <input
                      value={b.en}
                      onChange={(e) => setBuyerSel((s) => s.map((x, j) => (j === i ? { ...x, en: e.target.value.toUpperCase() } : x)))}
                      className="flex-1 border border-gray-400 p-1.5 text-xs uppercase"
                    />
                    {b.role ? (
                      <span
                        title={b.how}
                        className={`text-[9px] font-bold px-1.5 py-0.5 border whitespace-nowrap ${b.role === "BUYER" ? "bg-green-100 border-green-600 text-green-800" : b.role === "SELLER" ? "bg-red-50 border-red-400 text-red-700" : "bg-gray-100 border-gray-400 text-gray-600"}`}
                      >
                        {b.role === "BUYER" ? "BUYER / RECEIVER" : b.role === "SELLER" ? "SELLER / GIVER" : "ROLE UNCLEAR"}
                      </span>
                    ) : null}
                    {b.original && b.original !== b.en ? <span className="text-[10px] text-gray-500 hidden sm:inline">{b.original}</span> : null}
                  </div>
                ))}
                <button type="button" className="text-blue-700 underline text-[10px]" onClick={() => setBuyerSel((s) => [...s, { en: "", use: true }])}>+ add another name</button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {field("PLOT NO.", "plot")}
                {field("COLONY NAME", "colony", result.addressOriginal.colony)}
                {field("LAND SURVEY / KHASRA NO.", "survey")}
                {field("VILLAGE", "village", result.addressOriginal.village)}
                {field("PATWARI HALKA (PH) NO.", "phNo")}
                {field("TEHSIL", "tehsil", result.addressOriginal.tehsil)}
                {field("DISTRICT", "district", result.addressOriginal.district)}
                {field("STATE (SHORT, e.g. MP)", "state")}
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-600">PROPERTY ADDRESS (final, empty parts are skipped)</label>
                <select value={addrStyle} onChange={(e) => setAddrStyle(e.target.value as "PROMPT" | "ON_SURVEY")} className="border border-gray-300 text-[10px] p-1 mb-1">
                  <option value="PROMPT">Style 1: PLOT NO. x COLONY, SURVEY NO. x, VILL. …, PH NO., TEHSIL …, DISTT. …, STATE MP</option>
                  <option value="ON_SURVEY">Style 2: PLOT NO. x, COLONY ON LAND SURVEY NO. x, VILL. … TEHSIL … &amp; DISTT. …</option>
                </select>
                <div className="border border-gray-400 bg-gray-50 p-2 text-xs font-semibold uppercase min-h-[2.5rem]">{address || "—"}</div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-600">PLOT AREA (SQ.FT)</label>
                <input
                  value={sqft}
                  onChange={(e) => setSqft(e.target.value.replace(/[^0-9.]/g, ""))}
                  className={`w-full border p-1.5 text-xs ${sqft ? "border-gray-400" : "border-amber-400 bg-amber-50"}`}
                  placeholder="NOT FOUND — type SQ.FT"
                />
                {result.area ? (
                  <div className="text-[10px] text-gray-500">
                    {result.areaText || `Document says: ${result.area.raw}`} (document: {result.area.raw})
                    {result.area.sqft != null && result.area.unit !== "SQFT" ? ` → converted to ${result.area.sqft} SQ.FT` : ""}
                  </div>
                ) : null}
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-600">FOUR BOUNDARIES / चतुःसीमा (used in Deed Drafting)</label>
                <div className="grid grid-cols-2 gap-2">
                  {([["east", "EAST"], ["west", "WEST"], ["north", "NORTH"], ["south", "SOUTH"]] as [keyof Boundaries, string][]).map(([k, lab]) => (
                    <div key={k}>
                      <div className="text-[10px] text-gray-500">{lab}</div>
                      <input value={bnd[k]} onChange={(e) => setBnd((b) => ({ ...b, [k]: e.target.value.toUpperCase() }))} className={`w-full border p-1.5 text-xs uppercase ${bnd[k] ? "border-gray-400" : "border-amber-300 bg-amber-50"}`} placeholder="NOT FOUND" />
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <button type="button" onClick={() => setShowText((v) => !v)} className="text-blue-700 underline text-[10px]">
                  {showText ? "Hide" : "Show"} text read from document
                </button>
                {showText && <pre className="mt-1 max-h-40 overflow-auto bg-gray-50 border p-2 text-[10px] whitespace-pre-wrap">{rawText}</pre>}
              </div>

              <p className="text-[10px] text-gray-500">
                {fromAi ? "Read by AI: page images were sent to Google Gemini for reading and are not stored by this software." : "Scanning happens inside your browser — the document is not uploaded anywhere."} Names are converted to English automatically; always compare with the original document.
              </p>
            </div>

            <label className="flex items-start gap-2 px-3 pb-2 text-[10px] text-gray-700 normal-case border-t pt-2 bg-white sticky bottom-[52px]">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={learnConsent}
                onChange={(e) => { setLearnConsent(e.target.checked); try { localStorage.setItem("scanLearnConsent", e.target.checked ? "1" : "0"); } catch {} }}
              />
              <span>
                <b>Help the scanner learn.</b> When I confirm, save which fields I corrected (the value the scanner proposed and the value I used). The document, images, Aadhaar and PAN are never saved. I can untick this at any time.
              </span>
            </label>
            <div className="flex gap-2 p-3 border-t sticky bottom-0 bg-white">
              <button type="button" onClick={() => setOpen(false)} className="flex-1 border border-black py-2 font-bold text-xs">CANCEL</button>
              <button type="button" onClick={apply} className="flex-1 bg-green-700 text-white py-2 font-bold text-xs border border-black">CONFIRM & FILL FORM</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
