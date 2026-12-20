"use client";
// Shows a fixed size box (the A4 sheet by default, or a map box of the editor) at a size that fits the screen. On a phone
// or a small window the box is scaled down to the width of the screen ("fit"); "actual" shows it at 100 % and the area
// scrolls sideways. The box itself is never changed (it keeps its millimetre size), so printing and the map coordinates
// stay exact.
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

const MM_TO_PX = 96 / 25.4;

export type ViewMode = "fit" | "actual";

export default function SheetViewport({
  mode,
  children,
  widthMm = 297,
  heightMm = 210,
}: {
  mode: ViewMode;
  children: ReactNode;
  widthMm?: number;
  heightMm?: number;
}) {
  const SHEET_WIDTH_PX = widthMm * MM_TO_PX;
  const SHEET_HEIGHT_PX = heightMm * MM_TO_PX;
  const hostRef = useRef<HTMLDivElement>(null);
  const [hostWidth, setHostWidth] = useState(0);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const update = () => setHostWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const scale = mode === "fit" && hostWidth > 0 ? Math.min(1, hostWidth / SHEET_WIDTH_PX) : 1;

  return (
    <div ref={hostRef} className="w-full overflow-x-auto">
      <div style={{ width: SHEET_WIDTH_PX * scale, height: SHEET_HEIGHT_PX * scale, margin: "0 auto" }}>
        <div
          style={{
            width: SHEET_WIDTH_PX,
            height: SHEET_HEIGHT_PX,
            transform: scale < 1 ? `scale(${scale})` : undefined,
            transformOrigin: "top left",
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
