"use client";
// Route Map / Location Plan - final view.
//
// Everything is prepared on the input page (/route-map): plot outline, maps, route, photos. This page only shows the
// finished A4 sheet and prints it; nothing here searches, calculates or moves.
//
// Folder layout:
//   page.tsx                       final view and printing
//   components/RouteMapSheet.tsx   the A4 sheet
//   components/LeafletMap.tsx      satellite view and location plan (also used by the editor of the input page)
//   components/PlotSketch.tsx      engineering style plot drawing with dimensions
//   components/PhotoPanel.tsx / NorthArrow.tsx / SheetViewport.tsx
//   engine/                        shared by the final view and the editor of the input page:
//     routeMapGeo.ts (roads, main road search)  plotShape.ts (plot outline)  labelLayout.ts (texts without overlap)
//     topoStyle.ts (topography drawing)  printSheet.ts (printing)  types.ts  constants.ts  helpers.ts  leafletSupport.ts
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { RouteMapData } from "./engine/types";
import { INSET_STORAGE_KEY, PHOTOS_STORAGE_KEY, PRINT_PREPARE_EVENT, PRINT_SETTLE_MS, RETURN_TO_FORM_FLAG, ROUTE_MAP_TYPE, SATELLITE_PICTURE_STORAGE_KEY, STORAGE_KEY } from "./engine/constants";
import { printSheet } from "./engine/printSheet";
import RouteMapSheet from "./components/RouteMapSheet";
import SheetViewport from "./components/SheetViewport";
import type { ViewMode } from "./components/SheetViewport";

const btn = "border border-black px-3 py-2 min-h-[40px] font-bold uppercase text-xs sm:text-sm bg-white hover:bg-gray-100";
const activeBtn = "border border-black px-3 py-2 min-h-[40px] font-bold uppercase text-xs sm:text-sm bg-blue-700 text-white";

export default function RouteMapFinalViewPage() {
  const router = useRouter();
  const [data, setData] = useState<RouteMapData | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [insetImage, setInsetImage] = useState<string | null>(null);
  const [satellitePicture, setSatellitePicture] = useState<string | null>(null);
  // Scaled to the screen by default, so the sheet is usable on a phone as well as on a computer
  const [viewMode, setViewMode] = useState<ViewMode>("fit");

  // Load the record prepared on the input page
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        router.replace("/route-map");
        return;
      }
      const parsed: RouteMapData = JSON.parse(raw);
      if (parsed.estimate_type && parsed.estimate_type !== ROUTE_MAP_TYPE) {
        router.replace("/route-map");
        return;
      }
      // The signature time is fixed on first load, so reopening the page does not change it
      const stamped: RouteMapData = { ...parsed, generated_at: parsed.generated_at || new Date().toISOString() };
      if (!parsed.generated_at) localStorage.setItem(STORAGE_KEY, JSON.stringify(stamped));
      setData(stamped);

      const savedPhotos = sessionStorage.getItem(PHOTOS_STORAGE_KEY);
      if (savedPhotos) setPhotos(JSON.parse(savedPhotos));
      setInsetImage(sessionStorage.getItem(INSET_STORAGE_KEY));
      setSatellitePicture(sessionStorage.getItem(SATELLITE_PICTURE_STORAGE_KEY));
    } catch (e) {
      console.error("Failed to load route map data:", e);
      router.replace("/route-map");
    }
  }, [router]);

  // The browser proposes the document title as the file name when saving as PDF
  useEffect(() => {
    if (!data) return;
    const previous = document.title;
    document.title = `${data.customer_name || "CUSTOMER"} - ROUTE MAP`.toUpperCase();
    return () => {
      document.title = previous;
    };
  }, [data?.customer_name]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleBack = () => {
    try {
      sessionStorage.setItem(RETURN_TO_FORM_FLAG, "1");
    } catch {}
    router.push("/route-map");
  };

  // Print from a clean copy of the sheet (see engine/printSheet.ts). If that is not possible, the page itself is printed.
  const handlePrint = useCallback(async () => {
    const sheet = document.getElementById("route-map-sheet");
    if (!sheet) return;
    const prepare = async () => {
      window.dispatchEvent(new Event(PRINT_PREPARE_EVENT));
      await new Promise((resolve) => setTimeout(resolve, PRINT_SETTLE_MS));
    };
    try {
      if (await printSheet(sheet, { title: document.title, css: "", prepare })) return;
    } catch (e) {
      console.error("Printing the copy of the sheet failed:", e);
    }
    await prepare();
    window.print();
  }, []);

  // Ctrl+P / Cmd+P use the same clean print
  const printRef = useRef(handlePrint);
  printRef.current = handlePrint;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        printRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!data) return <div className="p-8 text-center font-bold uppercase">LOADING ROUTE MAP...</div>;

  return (
    <div className="w-full max-w-[1200px] mx-auto p-2 sm:p-4 font-sans text-black">
      <style>{`
        @media print {
          @page { size: 297mm 210mm; margin: 0; }
          .no-print { display: none !important; }
        }
      `}</style>

      <div className="no-print flex flex-wrap items-center gap-2 border border-black bg-gray-100 p-3 mb-4 uppercase">
        <button onClick={handleBack} className={btn}>← BACK TO EDIT</button>
        <button onClick={handlePrint} className="bg-black text-white px-4 py-2 min-h-[40px] font-bold uppercase text-xs sm:text-sm hover:bg-gray-800">
          🖨️ PRINT / SAVE PDF
        </button>
        <button onClick={() => setViewMode("fit")} className={viewMode === "fit" ? activeBtn : btn}>FIT SCREEN</button>
        <button onClick={() => setViewMode("actual")} className={viewMode === "actual" ? activeBtn : btn}>100%</button>
        <span className="basis-full text-[11px] sm:text-xs text-gray-600 normal-case">
          This is the final sheet. To change anything (plot, map view, route, photos) go back to edit. In the print window choose
          "Save as PDF" (or your printer), paper A4, landscape.
        </span>
      </div>

      <SheetViewport mode={viewMode}>
        <RouteMapSheet data={data} photos={photos} insetImage={insetImage} satellitePicture={satellitePicture} />
      </SheetViewport>
    </div>
  );
}
