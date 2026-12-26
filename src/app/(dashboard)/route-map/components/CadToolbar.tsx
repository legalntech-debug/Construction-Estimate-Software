"use client";
// Buttons and settings of the CAD tools (LINE, POLYLINE, RECTANGLE, CIRCLE, TEXT, SELECT, MOVE, OFFSET, TRIM, ERASE):
// a line that tells what to click next, and the style of the objects (colour, thickness, line type, hatching, text).
import { CAD_COLORS, CAD_FONTS, LINE_WEIGHTS_MM, TEXT_SIZES_PX } from "../../route-map-preview/engine/cad";
import type { HatchKind, LineType } from "../../route-map-preview/engine/cad";
import type { CadCommand, CadTools } from "../hooks/useCadTools";

const btn = "border border-black px-3 py-2 min-h-[40px] font-bold uppercase text-xs sm:text-sm bg-white hover:bg-gray-100";
const btnOn = "border border-black px-3 py-2 min-h-[40px] font-bold uppercase text-xs sm:text-sm bg-blue-700 text-white";
const field = "border border-black p-1 bg-white min-h-[36px] text-xs sm:text-sm";

const DRAW_COMMANDS: { id: CadCommand; label: string }[] = [
  { id: "line", label: "➖ LINE" },
  { id: "polyline", label: "〰 POLYLINE" },
  { id: "rect", label: "▭ RECTANGLE" },
  { id: "circle", label: "◯ CIRCLE" },
  { id: "text", label: "🔤 TEXT" },
];
const EDIT_COMMANDS: { id: CadCommand; label: string }[] = [
  { id: "select", label: "☝ SELECT" },
  { id: "move", label: "✥ MOVE" },
  { id: "offset", label: "⫲ OFFSET" },
  { id: "trim", label: "✂ TRIM" },
  { id: "merge", label: "🔗 MERGE TEXT" },
  { id: "erase", label: "🗑 ERASE" },
];
const LINE_TYPES: { id: LineType; label: string }[] = [
  { id: "solid", label: "Continuous" },
  { id: "dashed", label: "Dashed" },
  { id: "dotted", label: "Dotted" },
  { id: "center", label: "Centre line" },
];
const HATCHES: { id: HatchKind; label: string }[] = [
  { id: "none", label: "No hatch" },
  { id: "diag", label: "Lines 45°" },
  { id: "diag2", label: "Lines 135°" },
  { id: "cross", label: "Cross hatch" },
  { id: "solid", label: "Solid" },
  { id: "water", label: "Water (pond)" },
];

export default function CadToolbar({ cad, count, onCommand }: { cad: CadTools; count: number; onCommand: (c: CadCommand) => void }) {
  const closedOnly = cad.selected ? cad.isClosed : true;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {DRAW_COMMANDS.map((c) => (
          <button key={c.id} onClick={() => onCommand(cad.command === c.id ? "none" : c.id)} className={cad.command === c.id ? btnOn : btn}>{c.label}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {EDIT_COMMANDS.map((c) => (
          <button key={c.id} onClick={() => onCommand(cad.command === c.id ? "none" : c.id)} className={cad.command === c.id ? btnOn : btn}>{c.label}</button>
        ))}
        {cad.command === "polyline" && cad.draft.length >= 2 && (
          <button onClick={() => cad.finishPolyline(false)} className={btn}>✔ END LINE</button>
        )}
        {cad.command === "polyline" && cad.draft.length >= 3 && (
          <button onClick={() => cad.finishPolyline(true)} className={btn}>⬡ CLOSE SHAPE</button>
        )}
        <button onClick={cad.undo} disabled={!cad.canUndo} className={`${btn} disabled:opacity-40 disabled:pointer-events-none`}>↩ UNDO</button>
        <button onClick={cad.clearAll} disabled={count === 0} className={`${btn} disabled:opacity-40 disabled:pointer-events-none`}>🗑 CLEAR ALL</button>
        <span className="text-xs font-bold uppercase">{count} OBJECTS</span>
      </div>

      {cad.message && <div className="text-[11px] sm:text-xs text-blue-800 normal-case font-bold">{cad.message}</div>}

      {/* Turning the selected object (a circle needs no turning) */}
      {cad.selected && cad.selected.kind !== "circle" && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold uppercase">TURN</span>
          <button onClick={() => cad.rotateSelected(-90)} className={btn}>⟲ 90°</button>
          <button onClick={() => cad.rotateSelected(-10)} className={btn}>⟲ 10°</button>
          <button onClick={() => cad.rotateSelected(-1)} className={btn}>⟲ 1°</button>
          <button onClick={() => cad.rotateSelected(1)} className={btn}>⟳ 1°</button>
          <button onClick={() => cad.rotateSelected(10)} className={btn}>⟳ 10°</button>
          <button onClick={() => cad.rotateSelected(90)} className={btn}>⟳ 90°</button>
          <span className="text-[11px] text-gray-600 normal-case">or drag the green ↻ handle above the object</span>
        </div>
      )}

      {/* Style of the next objects (or of the selected one) */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border border-gray-400 bg-gray-50 p-2">
        <span className="text-xs font-bold uppercase">{cad.selected ? "SELECTED OBJECT" : "NEW OBJECTS"}</span>

        <span className="flex items-center gap-1">
          <span className="text-xs font-bold uppercase">COLOUR</span>
          {CAD_COLORS.map((c) => (
            <button
              key={c}
              onClick={() => cad.updateStyle({ color: c })}
              title={c}
              className={`w-7 h-7 border ${cad.style.color === c ? "border-4 border-blue-600" : "border-black"}`}
              style={{ background: c }}
            />
          ))}
        </span>

        <label className="flex items-center gap-1 text-xs font-bold uppercase">
          THICKNESS
          <select value={cad.style.weightMm} onChange={(e) => cad.updateStyle({ weightMm: parseFloat(e.target.value) })} className={field}>
            {LINE_WEIGHTS_MM.map((w) => <option key={w} value={w}>{w} mm</option>)}
          </select>
        </label>

        <label className="flex items-center gap-1 text-xs font-bold uppercase">
          LINE TYPE
          <select value={cad.style.lineType} onChange={(e) => cad.updateStyle({ lineType: e.target.value as LineType })} className={field}>
            {LINE_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>

        <label className="flex items-center gap-1 text-xs font-bold uppercase">
          HATCH
          <select
            value={cad.style.hatch}
            onChange={(e) => cad.updateStyle({ hatch: e.target.value as HatchKind })}
            disabled={!closedOnly}
            title={closedOnly ? "Hatching fills rectangles, circles and closed shapes" : "The selected object is not a closed shape"}
            className={`${field} disabled:opacity-50`}
          >
            {HATCHES.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
          </select>
        </label>
        {cad.style.hatch !== "none" && (
          <span className="flex items-center gap-1">
            <span className="text-xs font-bold uppercase">HATCH COLOUR</span>
            {CAD_COLORS.map((c) => (
              <button
                key={c}
                onClick={() => cad.updateStyle({ hatchColor: c })}
                className={`w-6 h-6 border ${cad.style.hatchColor === c ? "border-4 border-blue-600" : "border-black"}`}
                style={{ background: c }}
              />
            ))}
          </span>
        )}
      </div>

      {/* Text inside the selected shape, or the text of the selected text object */}
      {cad.selected && (cad.isClosed || cad.selected.kind === "text") && (
        <div className="flex flex-wrap items-center gap-2 border border-blue-400 bg-blue-50 p-2">
          <span className="text-xs font-bold uppercase">{cad.selected.kind === "text" ? "TEXT" : "TEXT INSIDE THIS SHAPE"}</span>
          <textarea
            rows={2}
            value={cad.selected.text ?? ""}
            onChange={(e) => cad.updateSelectedText(e.target.value.toUpperCase())}
            placeholder={cad.selected.kind === "text" ? "Type the text (Enter = new line)" : "Type a name for this shape"}
            className={`${field} flex-1 min-w-[180px]`}
          />
          {cad.selected.kind === "text" && (
            <label className="flex items-center gap-1 text-xs font-bold uppercase">
              WRAP
              <select value={cad.selected.wrapPx ?? 0} onChange={(e) => cad.updateSelectedWrap(parseInt(e.target.value, 10))} className={field}>
                <option value={0}>No wrap</option>
                <option value={60}>Narrow</option>
                <option value={90}>Medium</option>
                <option value={130}>Wide</option>
                <option value={190}>Very wide</option>
              </select>
            </label>
          )}
          {cad.selected.kind === "text" && (
            <label className="flex items-center gap-1 text-xs font-bold uppercase">
              TURN
              <input
                type="number"
                step="5"
                min={-180}
                max={180}
                value={cad.selected.angleDeg ?? 0}
                onChange={(e) => cad.updateSelectedAngle(parseFloat(e.target.value) || 0)}
                className={`${field} w-20 text-center`}
              />
              °
            </label>
          )}
          {cad.selected.kind !== "text" && <span className="text-[11px] text-gray-600 normal-case">The hatching leaves room for the text.</span>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border border-gray-400 bg-gray-50 p-2">
        <span className="text-xs font-bold uppercase">TEXT</span>
        <label className="flex items-center gap-1 text-xs font-bold uppercase">
          SIZE
          <select value={cad.selected?.kind === "text" ? cad.selected.textSizePx : cad.textSizePx} onChange={(e) => cad.updateText({ textSizePx: parseInt(e.target.value, 10) })} className={field}>
            {TEXT_SIZES_PX.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1 text-xs font-bold uppercase">
          FONT
          <select value={cad.selected?.kind === "text" ? cad.selected.font : cad.font} onChange={(e) => cad.updateText({ font: e.target.value })} className={field}>
            {CAD_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1 text-xs font-bold uppercase">
          <input type="checkbox" checked={cad.selected?.kind === "text" ? !!cad.selected.bold : cad.bold} onChange={(e) => cad.updateText({ bold: e.target.checked })} />
          BOLD
        </label>

        <span className="text-xs font-bold uppercase ml-2">OFFSET DISTANCE</span>
        <input type="text" inputMode="decimal" value={cad.offsetFt} onChange={(e) => cad.setOffsetFt(e.target.value.replace(/[^0-9.]/g, ""))} className={`${field} w-16 text-center`} />
        <span className="text-xs font-bold uppercase">FT</span>

        <label className="flex items-center gap-1 text-xs font-bold uppercase ml-2">
          <input type="checkbox" checked={cad.alignToPlot} onChange={(e) => cad.setAlignToPlot(e.target.checked)} />
          RECTANGLE PARALLEL TO THE PLOT / ROAD
        </label>
      </div>
    </div>
  );
}
