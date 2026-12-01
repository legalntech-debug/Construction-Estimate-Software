"use client";

import React, { useMemo, useState } from "react";
import CadPreviewCard from "./CadPreviewCard";
import {
  BandDef,
  BandDirection,
  BandKind,
  BandsConfig,
  MAX_BANDS,
  MAX_BAND_PLOTS,
  bandRowLength,
  bandStackLength,
  defaultBands,
  makePlots,
  newBandUid,
  newOpenBand,
  newPlotsBand,
  newRoadBand,
  resolveBandDepths,
} from "../bandLayout";
import { OutlineLike, TemplateConfig, buildTemplateResult, checkLayout } from "../subdivisionLayouts";

/* =========================================================
   ROWS + ROADS (MULTI-BAND) EDITOR
   Stack as many bands as needed: row of plots, road, row of
   plots, garden / remaining land ... Every row has its own
   number of plots, plot size and plot names. A band with depth
   0 (AUTO) takes the land that is left.
========================================================= */

interface Props {
  value: TemplateConfig;
  onChange: (v: TemplateConfig) => void;
  plotW: number;
  plotD: number;
  unit: "FEET" | "METERS";
  outline?: OutlineLike | null;
}

const KIND_LABEL: Record<BandKind, string> = { PLOTS: "ROW OF PLOTS", ROAD: "ROAD", OPEN: "GARDEN / OPEN LAND" };
const clampInt = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));
const r2 = (n: number) => Number(n.toFixed(2));

function Num({ label, value, onChange, step = 0.5, min = 0, disabled = false, placeholder }: { label: string; value: number; onChange: (n: number) => void; step?: number; min?: number; disabled?: boolean; placeholder?: string }) {
  return (
    <div>
      <label className="font-bold text-[10px] block mb-0.5">{label}</label>
      <input
        type="number"
        min={min}
        step={step}
        inputMode="decimal"
        disabled={disabled}
        placeholder={placeholder}
        value={value || value === 0 ? (value === 0 && placeholder ? "" : value) : ""}
        onChange={(e) => onChange(Number(e.target.value) || 0)}
        className="w-full border border-black p-1.5 text-center text-sm font-bold focus:outline-none focus:bg-gray-100 disabled:bg-gray-200"
      />
    </div>
  );
}

export default function BandsLayoutEditor({ value, onChange, plotW, plotD, unit, outline = null }: Props) {
  const u = unit === "FEET" ? "ft" : "m";
  const bandsCfg: BandsConfig = value.bands || defaultBands(plotW, plotD, unit);
  const dir: BandDirection = bandsCfg.direction === "COLUMNS" ? "COLUMNS" : "ROWS";
  const bands = bandsCfg.bands;
  const rowLen = bandRowLength(plotW, plotD, dir);
  const stackLen = bandStackLength(plotW, plotD, dir);
  const depths = useMemo(() => resolveBandDepths(bands, stackLen), [bands, stackLen]);
  const [openPlots, setOpenPlots] = useState<Record<string, boolean>>({});

  const build = useMemo(() => buildTemplateResult(plotW, plotD, value, unit, outline), [plotW, plotD, value, unit, outline]);
  const check = useMemo(() => checkLayout(plotW, plotD, build.pieces, unit, outline), [plotW, plotD, build.pieces, unit, outline]);
  const issues = [...build.issues, ...check.issues];
  const plotCount = build.pieces.filter((p) => p.kind === "PLOT").length;
  const used = bands.reduce((s, _b, i) => s + depths[i], 0);

  const setCfg = (next: BandsConfig) => onChange({ ...value, bands: next });
  const setBands = (list: BandDef[]) => setCfg({ ...bandsCfg, bands: list });
  const update = (uid: string, patch: Partial<BandDef>) => setBands(bands.map((b) => (b.uid === uid ? { ...b, ...patch } : b)));
  const remove = (uid: string) => setBands(bands.filter((b) => b.uid !== uid));
  const move = (idx: number, d: -1 | 1) => {
    const j = idx + d;
    if (j < 0 || j >= bands.length) return;
    const list = [...bands];
    [list[idx], list[j]] = [list[j], list[idx]];
    setBands(list);
  };
  const duplicate = (b: BandDef, idx: number) => {
    const copy: BandDef = { ...b, uid: newBandUid(), plots: b.plots.map((p) => ({ ...p, label: "" })) };
    const list = [...bands];
    list.splice(idx + 1, 0, copy);
    setBands(list);
  };

  const lastPlots = [...bands].reverse().find((b) => b.kind === "PLOTS");
  const addBand = (b: BandDef) => bands.length < MAX_BANDS && setBands([...bands, b]);
  const addPlotRow = () => {
    const depth = lastPlots ? lastPlots.depthFt : Math.max(0, (stackLen - used) / 2);
    const nb = newPlotsBand(rowLen, depth, unit);
    if (lastPlots) {
      nb.count = lastPlots.count;
      nb.plotWidthFt = lastPlots.plotWidthFt;
      nb.restMode = lastPlots.restMode;
      nb.plots = lastPlots.plots.map((p) => ({ ...p, label: "" }));
    }
    addBand(nb);
  };
  const addRoad = () => addBand(newRoadBand(unit === "METERS" ? 3 : 10));
  const addGarden = () => addBand(newOpenBand(0, "GARDEN"));
  const addRemaining = () => {
    const nb = newPlotsBand(rowLen, 0, unit, "REMAINING");
    addBand(nb);
  };

  const setCount = (b: BandDef, n: number) => {
    const count = clampInt(n, 0, MAX_BAND_PLOTS);
    update(b.uid, { count, plots: makePlots(count, b.plotWidthFt, b.plots) });
  };
  // Width of every plot in the row changes together
  const setRowWidth = (b: BandDef, w: number) =>
    update(b.uid, { plotWidthFt: w, plots: b.plots.map((p) => ({ ...p, widthFt: w })) });
  const fitRow = (b: BandDef) => {
    const w = b.plotWidthFt > 0 ? b.plotWidthFt : unit === "METERS" ? 6 : 20;
    const count = clampInt(Math.floor(rowLen / w + 1e-6), 1, MAX_BAND_PLOTS);
    update(b.uid, { plotWidthFt: w, count, plots: makePlots(count, w, b.plots).map((p, i) => (b.plots[i] ? { ...p, widthFt: w } : p)) });
  };
  const updatePlot = (b: BandDef, i: number, patch: Partial<BandDef["plots"][number]>) =>
    update(b.uid, { plots: b.plots.map((p, k) => (k === i ? { ...p, ...patch } : p)) });

  const reset = () => {
    if (window.confirm("Reset the bands to the starting layout?")) setCfg(defaultBands(plotW, plotD, unit));
  };

  return (
    <div className="p-4 bg-white space-y-4">
      <div className="border-2 border-black p-3 text-xs font-bold leading-relaxed">
        Add rows one after another — for example <span className="underline">row of 20×50 plots → road → facing row → back row → road → garden / remaining land</span>.
        Set the number of plots and the size of each plot in a row; a band with depth 0 (AUTO) takes the land that is left. Plot size: {plotW.toFixed(2)} × {plotD.toFixed(2)} {u}.
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="font-black text-sm">BANDS RUN:</span>
        {([
          ["ROWS", "⇄ ROWS (STACKED TOP → BOTTOM)"],
          ["COLUMNS", "⇅ COLUMNS (STACKED LEFT → RIGHT)"],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setCfg({ ...bandsCfg, direction: id })}
            className={`border-2 border-black px-3 py-1.5 text-xs font-black cursor-pointer ${dir === id ? "bg-black text-white" : "bg-white"}`}
          >
            {label}
          </button>
        ))}
        <button type="button" onClick={reset} className="ml-auto border-2 border-black bg-white hover:bg-black hover:text-white px-3 py-1.5 text-xs font-black cursor-pointer">
          ↺ RESET
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="font-black text-sm mr-1">ADD:</span>
        <button type="button" onClick={addPlotRow} className="border-2 border-black bg-white hover:bg-black hover:text-white px-3 py-1.5 text-xs font-black cursor-pointer">+ ROW OF PLOTS</button>
        <button type="button" onClick={addRoad} className="border-2 border-dashed border-black bg-white hover:bg-black hover:text-white px-3 py-1.5 text-xs font-black cursor-pointer">+ ROAD</button>
        <button type="button" onClick={addGarden} className="border-2 border-dashed border-black bg-white hover:bg-black hover:text-white px-3 py-1.5 text-xs font-black cursor-pointer">+ GARDEN / OPEN LAND (REMAINING)</button>
        <button type="button" onClick={addRemaining} className="border-2 border-black bg-white hover:bg-black hover:text-white px-3 py-1.5 text-xs font-black cursor-pointer">+ PLOTS ON REMAINING LAND</button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-4 items-start">
        <div className="space-y-3 min-w-0">
          {bands.length === 0 && (
            <div className="border-2 border-dashed border-gray-400 p-8 text-center text-xs font-bold text-gray-500">No bands yet. Use “ADD” to start.</div>
          )}

          {bands.map((b, idx) => {
            const depth = depths[idx];
            const auto = !(b.depthFt > 0);
            const rowSum = b.plots.reduce((s, p) => s + (p.widthFt || 0), 0);
            return (
              <div key={b.uid} className="border-2 border-black bg-white">
                <div className="flex flex-wrap items-center gap-2 p-2 bg-gray-100 border-b border-black">
                  <span className="w-6 h-6 border-2 border-black rounded-full flex items-center justify-center text-[11px] font-black bg-white">{idx + 1}</span>
                  <span className="text-[11px] font-black bg-black text-white px-2 py-1">{KIND_LABEL[b.kind]}</span>
                  <input
                    type="text"
                    value={b.label}
                    placeholder={b.kind === "PLOTS" ? "ROW NAME (OPTIONAL)" : b.kind === "ROAD" ? "ROAD NAME (OPTIONAL)" : "GARDEN / PARK / OPEN LAND"}
                    onChange={(e) => update(b.uid, { label: e.target.value.toUpperCase() })}
                    className="flex-1 min-w-[140px] border border-black p-1.5 text-xs font-bold uppercase"
                  />
                  <button type="button" title="Move up" onClick={() => move(idx, -1)} disabled={idx === 0} className="border border-black px-2 py-1 text-xs font-black bg-white hover:bg-black hover:text-white disabled:opacity-30 cursor-pointer">↑</button>
                  <button type="button" title="Move down" onClick={() => move(idx, 1)} disabled={idx === bands.length - 1} className="border border-black px-2 py-1 text-xs font-black bg-white hover:bg-black hover:text-white disabled:opacity-30 cursor-pointer">↓</button>
                  <button type="button" title="Duplicate" onClick={() => duplicate(b, idx)} className="border border-black px-2 py-1 text-xs font-black bg-white hover:bg-black hover:text-white cursor-pointer">⧉</button>
                  <button type="button" title="Delete" onClick={() => remove(b.uid)} className="border border-black px-2 py-1 text-xs font-black bg-white hover:bg-black hover:text-white cursor-pointer">✕</button>
                </div>

                <div className="p-3 space-y-2">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                    <div>
                      <Num
                        label={b.kind === "ROAD" ? `ROAD WIDTH (${u})` : `DEPTH OF BAND (${u})`}
                        value={b.depthFt}
                        placeholder="AUTO"
                        onChange={(n) => update(b.uid, { depthFt: n })}
                      />
                    </div>
                    <div className="text-[10px] font-bold pb-2">
                      {auto ? `AUTO = ${r2(depth)} ${u} (REMAINING)` : `${r2(depth)} ${u}`}
                      <button type="button" onClick={() => update(b.uid, { depthFt: 0 })} className="ml-1 underline cursor-pointer">AUTO</button>
                    </div>

                    {b.kind === "PLOTS" && (
                      <>
                        <Num label="NO. OF PLOTS IN ROW" value={b.count} step={1} min={0} onChange={(n) => setCount(b, n)} />
                        <Num label={`WIDTH OF EACH PLOT (${u})`} value={b.plotWidthFt} onChange={(n) => setRowWidth(b, n)} />
                      </>
                    )}
                  </div>

                  {b.kind === "PLOTS" && (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                        <div>
                          <label className="font-bold text-[10px] block mb-0.5">NAME PREFIX (A → A1, A2 …)</label>
                          <input
                            type="text"
                            value={b.namePrefix}
                            placeholder="PLOT n"
                            onChange={(e) => update(b.uid, { namePrefix: e.target.value.toUpperCase().slice(0, 8) })}
                            className="w-full border border-black p-1.5 text-center text-sm font-bold uppercase"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-[10px] block mb-0.5">LEFT-OVER WIDTH</label>
                          <select
                            value={b.restMode}
                            onChange={(e) => update(b.uid, { restMode: e.target.value as BandDef["restMode"] })}
                            className="w-full border border-black p-1.5 text-sm font-bold bg-white"
                          >
                            <option value="OPEN">OPEN LAND</option>
                            <option value="PLOT">ONE MORE PLOT</option>
                            <option value="NONE">LEAVE EMPTY</option>
                          </select>
                        </div>
                        {b.restMode === "OPEN" && (
                          <div>
                            <label className="font-bold text-[10px] block mb-0.5">LEFT-OVER NAME</label>
                            <input
                              type="text"
                              value={b.restLabel}
                              placeholder="OPEN LAND"
                              onChange={(e) => update(b.uid, { restLabel: e.target.value.toUpperCase() })}
                              className="w-full border border-black p-1.5 text-sm font-bold uppercase"
                            />
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => fitRow(b)}
                          className="border-2 border-black bg-white hover:bg-black hover:text-white px-2 py-2 text-[11px] font-black cursor-pointer"
                          title="Put as many plots of this width as fit in the row"
                        >
                          ⚡ FIT MAX PLOTS
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
                        <span>
                          ROW: {r2(rowSum)} / {r2(rowLen)} {u}
                          {rowSum > rowLen + 0.01 && <span className="ml-1">⚠ TOO WIDE</span>}
                        </span>
                        <button
                          type="button"
                          onClick={() => setOpenPlots((o) => ({ ...o, [b.uid]: !o[b.uid] }))}
                          className="border border-black px-2 py-1 text-[10px] font-black bg-white hover:bg-black hover:text-white cursor-pointer"
                        >
                          {openPlots[b.uid] ? "▲ HIDE" : "▼ NAME / SIZE EACH PLOT"} ({b.plots.length})
                        </button>
                      </div>

                      {openPlots[b.uid] && (
                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse text-sm">
                            <thead className="bg-black text-white">
                              <tr>
                                <th className="border border-black p-1.5 w-10">#</th>
                                <th className="border border-black p-1.5 text-left">NAME</th>
                                <th className="border border-black p-1.5 w-28">WIDTH ({u})</th>
                                <th className="border border-black p-1.5 w-28">DEPTH ({u})</th>
                                <th className="border border-black p-1.5 w-24">AREA</th>
                              </tr>
                            </thead>
                            <tbody>
                              {b.plots.map((p, i) => {
                                const d = p.depthFt > 0 ? p.depthFt : depth;
                                return (
                                  <tr key={i}>
                                    <td className="border border-black p-1.5 text-center font-black">{i + 1}</td>
                                    <td className="border border-black p-1">
                                      <input
                                        type="text"
                                        value={p.label}
                                        placeholder={b.namePrefix ? `${b.namePrefix}${i + 1}` : "AUTO"}
                                        onChange={(e) => updatePlot(b, i, { label: e.target.value.toUpperCase() })}
                                        className="w-full p-1.5 text-sm font-bold uppercase focus:outline-none focus:bg-gray-100"
                                      />
                                    </td>
                                    <td className="border border-black p-1">
                                      <input
                                        type="number"
                                        min={0}
                                        step="0.5"
                                        value={p.widthFt || ""}
                                        onChange={(e) => updatePlot(b, i, { widthFt: Number(e.target.value) || 0 })}
                                        className="w-full p-1.5 text-center text-sm font-bold focus:outline-none focus:bg-gray-100"
                                      />
                                    </td>
                                    <td className="border border-black p-1">
                                      <input
                                        type="number"
                                        min={0}
                                        step="0.5"
                                        value={p.depthFt || ""}
                                        placeholder={String(r2(depth))}
                                        onChange={(e) => updatePlot(b, i, { depthFt: Number(e.target.value) || 0 })}
                                        className="w-full p-1.5 text-center text-sm font-bold focus:outline-none focus:bg-gray-100"
                                      />
                                    </td>
                                    <td className="border border-black p-1.5 text-center text-xs font-bold">{((p.widthFt || 0) * d).toFixed(1)}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}

          <div className="border-2 border-black bg-gray-100 p-2 text-xs font-bold flex flex-wrap justify-between gap-2">
            <span>BANDS TOTAL: {r2(used)} / {r2(stackLen)} {u}</span>
            <span>{plotCount} PLOTS · {build.pieces.length} PIECES</span>
          </div>

          {issues.length > 0 || build.notes.length > 0 ? (
            <ul className="border-2 border-black bg-gray-100 p-3 text-xs font-bold space-y-1">
              {issues.map((m, i) => <li key={`i${i}`}>⚠ {m}</li>)}
              {build.notes.slice(0, 12).map((m, i) => <li key={`n${i}`}>ℹ {m}</li>)}
              {build.notes.length > 12 && <li>ℹ … and {build.notes.length - 12} more pieces trimmed to the plot outline.</li>}
            </ul>
          ) : (
            bands.length > 0 && <div className="border-2 border-black bg-gray-100 p-2 text-xs font-bold">✔ All pieces fit inside the plot.</div>
          )}
        </div>

        <div className="lg:sticky lg:top-4">
          <CadPreviewCard
            plotW={plotW}
            plotD={plotD}
            pieces={build.pieces}
            unit={unit}
            outline={outline?.polygon}
            idPrefix="band-live"
            plotArea={check.plotArea}
            allocatedArea={check.allocatedArea}
            balanceArea={check.balanceArea}
          />
        </div>
      </div>
    </div>
  );
}
