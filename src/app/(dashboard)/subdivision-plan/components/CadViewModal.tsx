"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/* =========================================================
   CAD VIEW MODAL
   Full-screen viewer for a drawing: zoom (wheel / pinch /
   buttons), pan (drag), fit-to-screen, optional grid.
   Works on desktop (mouse + keyboard) and on mobile (touch).
   The caller renders the drawing as an <svg className="w-full h-auto">
   child; `aspect` is that drawing's width / height.
========================================================= */

interface CadViewModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** width / height of the drawing (used to fit it on screen) */
  aspect: number;
  /** text shown in the status bar */
  status?: string;
  /** yellow chip in the header, e.g. the plot shape */
  shapeName?: string;
  /** road / front side text shown in the header */
  road?: string;
  /** editor shown beside (desktop) / below (mobile) the drawing, so the layout can be edited while zooming */
  panel?: React.ReactNode;
  panelTitle?: string;
  children: React.ReactNode;
}

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 10;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export default function CadViewModal({ open, onClose, title, aspect, status, shapeName, road, panel, panelTitle, children }: CadViewModalProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState({ z: 1, tx: 0, ty: 0 });
  const [baseW, setBaseW] = useState(800);
  const [grid, setGrid] = useState(true);
  const [panelOpen, setPanelOpen] = useState(true);
  const viewRef = useRef(view);
  viewRef.current = view;
  const fitRef = useRef<() => void>(() => {});
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStart = useRef<{ dist: number; z: number } | null>(null);
  const dragLast = useRef<{ x: number; y: number } | null>(null);

  // Fit the drawing inside the stage and centre it
  const fit = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const bw = Math.max(200, Math.min(w - 24, (h - 24) * aspect));
    setBaseW(bw);
    setView({ z: 1, tx: (w - bw) / 2, ty: Math.max(8, (h - bw / aspect) / 2) });
  }, [aspect]);

  fitRef.current = fit;

  // the stage changes size when the editor panel opens / closes or the phone is rotated:
  // re-fit, but only while the user has not zoomed in (so typing never resets the zoom)
  useEffect(() => {
    if (!open) return;
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (Math.abs(viewRef.current.z - 1) < 0.001) fitRef.current();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, panelOpen]);

  // Lock page scrolling while the viewer is open, close on Esc
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const t = setTimeout(fit, 30);
    window.addEventListener("resize", fit);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", fit);
      clearTimeout(t);
    };
  }, [open, onClose, fit]);

  // Zoom keeping the point (px, py) of the stage fixed
  const zoomAt = useCallback((factor: number, px?: number, py?: number) => {
    const el = stageRef.current;
    const cx = px ?? (el ? el.clientWidth / 2 : 0);
    const cy = py ?? (el ? el.clientHeight / 2 : 0);
    setView((v) => {
      const nz = clampZoom(v.z * factor);
      const k = nz / v.z;
      return { z: nz, tx: cx - (cx - v.tx) * k, ty: cy - (cy - v.ty) * k };
    });
  }, []);

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - rect.left, e.clientY - rect.top);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) dragLast.current = { x: e.clientX, y: e.clientY };
    if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      pinchStart.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), z: view.z };
      dragLast.current = null;
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.current.size === 2 && pinchStart.current) {
      const [a, b] = Array.from(pointers.current.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const rect = e.currentTarget.getBoundingClientRect();
      const mx = (a.x + b.x) / 2 - rect.left;
      const my = (a.y + b.y) / 2 - rect.top;
      const target = clampZoom(pinchStart.current.z * (dist / pinchStart.current.dist));
      setView((v) => {
        const k = target / v.z;
        return { z: target, tx: mx - (mx - v.tx) * k, ty: my - (my - v.ty) * k };
      });
      return;
    }

    if (pointers.current.size === 1 && dragLast.current) {
      const dx = e.clientX - dragLast.current.x;
      const dy = e.clientY - dragLast.current.y;
      dragLast.current = { x: e.clientX, y: e.clientY };
      setView((v) => ({ ...v, tx: v.tx + dx, ty: v.ty + dy }));
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinchStart.current = null;
    if (pointers.current.size === 1) {
      const [p] = Array.from(pointers.current.values());
      dragLast.current = { x: p.x, y: p.y };
    } else {
      dragLast.current = null;
    }
  };

  if (!open) return null;

  const pill = "px-1.5 font-black hover:bg-gray-200 cursor-pointer select-none";

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[2147483000] bg-black/80 p-0 sm:p-2 flex flex-col uppercase font-sans" role="dialog" aria-modal="true" aria-label={title}>
      <div className="bg-white w-full h-full border-2 border-black flex flex-col relative overflow-hidden">
      {/* header — same look as the construction plan CAD view */}
      <div className="bg-slate-950 text-white p-1 md:p-2 flex items-center justify-between shrink-0 gap-2">
        <div className="flex items-center gap-1 md:gap-2 min-w-0">
          {shapeName && (
            <span className="bg-yellow-400 text-black px-1 md:px-1.5 py-0.5 text-[8px] md:text-[10px] font-black rounded-sm truncate max-w-[110px] md:max-w-none">
              SHAPE: {shapeName}
            </span>
          )}
          <div className="font-black text-[9px] md:text-xs truncate">
            <span className="hidden sm:inline">{title}</span><span className="sm:hidden">CAD VIEW</span>{road ? ` | ROAD: ${road}` : ""}
          </div>
        </div>
        <div className="flex items-center gap-1 md:gap-2 shrink-0">
          <div className="flex items-center gap-0.5 md:gap-1 bg-white text-black px-1 md:px-2 py-0.5 text-[8px] md:text-[10px] font-black border border-black">
            <span>ZOOM: {Math.round(view.z * 100)}%</span>
            <button type="button" className={pill} onClick={() => zoomAt(1 / 1.25)} aria-label="Zoom out">-</button>
            <button type="button" className={pill} onClick={() => zoomAt(1.25)} aria-label="Zoom in">+</button>
            <button type="button" className={`${pill} text-red-600`} onClick={fit}>RESET</button>
          </div>
          <button
            type="button"
            onClick={() => setGrid((g) => !g)}
            className={`px-1.5 md:px-2 py-0.5 text-[8px] md:text-[10px] font-black border border-black cursor-pointer ${grid ? "bg-blue-600 text-white" : "bg-white text-black"}`}
          >
            GRID {grid ? "ON" : "OFF"}
          </button>
          {panel && (
            <button
              type="button"
              onClick={() => setPanelOpen((o) => !o)}
              className={`px-1.5 md:px-2 py-0.5 text-[8px] md:text-[10px] font-black border border-black cursor-pointer ${panelOpen ? "bg-yellow-400 text-black" : "bg-white text-black"}`}
            >
              ✏ {panelOpen ? "HIDE EDITOR" : "EDIT LAYOUT"}
            </button>
          )}
          <button type="button" onClick={onClose} className="bg-red-600 px-2 md:px-4 py-0.5 md:py-1 font-black text-[9px] md:text-xs cursor-pointer text-white">CLOSE</button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
      {/* stage */}
      <div
        ref={stageRef}
        className="relative flex-1 min-h-[160px] min-w-0 overflow-hidden bg-white cursor-grab active:cursor-grabbing"
        style={{
          touchAction: "none",
          backgroundImage: grid
            ? "linear-gradient(#e5e7eb 1px, transparent 1px), linear-gradient(90deg, #e5e7eb 1px, transparent 1px)"
            : "none",
          backgroundSize: "24px 24px",
        }}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={fit}
      >
        <div
          style={{
            width: baseW,
            transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.z})`,
            transformOrigin: "0 0",
            background: "#ffffff",
            boxShadow: "0 0 0 1px #000",
            pointerEvents: "none",
          }}
        >
          {children}
        </div>
      </div>

      {/* editor panel: right side on desktop, bottom sheet on phones */}
      {panel && panelOpen && (
        <div className="shrink-0 h-[46vh] md:h-auto md:w-[460px] lg:w-[540px] border-t-2 md:border-t-0 md:border-l-2 border-black bg-white overflow-y-auto overscroll-contain" style={{ WebkitOverflowScrolling: "touch" }}>
          <div className="sticky top-0 z-10 bg-slate-800 text-white text-[10px] font-black px-2 py-1 flex justify-between items-center">
            <span>{panelTitle || "EDIT SUBDIVISION"}</span>
            <span className="opacity-70 hidden sm:inline">DRAWING UPDATES LIVE</span>
          </div>
          {panel}
        </div>
      )}
      </div>

      {/* status bar */}
      <div className="bg-slate-950 text-white text-[10px] sm:text-xs font-bold px-3 py-1.5 flex flex-wrap gap-x-4 gap-y-1 shrink-0">
        <span>{status || "CAD VIEW"}</span>
        <span className="ml-auto opacity-80 hidden sm:inline">Drag = pan · Wheel / pinch = zoom · Double-click = fit · Esc = close</span>
      </div>
      </div>
    </div>,
    document.body
  );
}
