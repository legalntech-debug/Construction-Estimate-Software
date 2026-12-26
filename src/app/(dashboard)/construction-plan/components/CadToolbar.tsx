"use client";

import React from "react";
import { CadTool } from "../engine/planningTypes";
import { useDimsVisible, setDimsVisible } from "./dimVisibility";

interface CadToolbarProps {
  cadTool: CadTool;
  setCadCommand: (tool: CadTool) => void;
  orthMode: boolean;
  setOrthMode: React.Dispatch<React.SetStateAction<boolean>>;
  osnapMode: boolean;
  setOsnapMode: React.Dispatch<React.SetStateAction<boolean>>;
  undoLastCadAction: () => void;
  copySelectedCadObjects: () => void;
  rotateSelectedCadObjects: (degrees: number) => void;
  deleteSelectedCadObjects: () => void;
  cadRotation: number;
  setCadRotation: (val: number) => void;
  cadText: string;
  setCadText: (val: string) => void;
}

const TOOLS: CadTool[] = [
  "SELECT",
  "LINE",
  "PLINE",
  "RECTANGLE",
  "OFFSET",
  "MOVE",
  "COPY",
  "ROTATE",
  "DELETE",
  "DIMENSION",
  "TEXT",
  "HATCH",
];

export default function CadToolbar({
  cadTool,
  setCadCommand,
  orthMode,
  setOrthMode,
  osnapMode,
  setOsnapMode,
  undoLastCadAction,
  copySelectedCadObjects,
  rotateSelectedCadObjects,
  deleteSelectedCadObjects,
  cadRotation,
  setCadRotation,
  cadText,
  setCadText,
}: CadToolbarProps) {
  const dimsOn = useDimsVisible();
  return (
    <div className="border-b border-black bg-gray-100 p-2 flex gap-1 flex-wrap items-center">
      {TOOLS.map((tool) => (
        <button
          key={tool}
          type="button"
          onClick={() => setCadCommand(tool)}
          className={`px-2 py-1 border border-black text-[9px] font-black cursor-pointer ${
            cadTool === tool ? "bg-blue-700 text-white" : "bg-white"
          }`}
        >
          {tool}
        </button>
      ))}

      <button
        type="button"
        onClick={() => setOrthMode((v) => !v)}
        className={`px-2 py-1 border border-black text-[9px] font-black cursor-pointer ${
          orthMode ? "bg-green-600 text-white" : "bg-white"
        }`}
      >
        ORTHO
      </button>

      <button
        type="button"
        onClick={() => setOsnapMode((v) => !v)}
        className={`px-2 py-1 border border-black text-[9px] font-black cursor-pointer ${
          osnapMode ? "bg-green-600 text-white" : "bg-white"
        }`}
      >
        OSNAP
      </button>

      <button
        type="button"
        onClick={() => setDimsVisible(!dimsOn)}
        title="Show or hide dimensions on plan / elevation / section"
        className={`px-2 py-1 border border-black text-[9px] font-black cursor-pointer ${dimsOn ? "bg-green-600 text-white" : "bg-white"}`}
      >
        {dimsOn ? "DIMS: ON" : "DIMS: OFF"}
      </button>

      <button
        type="button"
        onClick={undoLastCadAction}
        className="px-2 py-1 border border-black text-[9px] font-black bg-yellow-200 cursor-pointer"
      >
        UNDO
      </button>

      <button
        type="button"
        onClick={copySelectedCadObjects}
        className="px-2 py-1 border border-black text-[9px] font-black bg-white cursor-pointer"
      >
        COPY
      </button>

      <button
        type="button"
        onClick={() => rotateSelectedCadObjects(cadRotation)}
        className="px-2 py-1 border border-black text-[9px] font-black bg-white cursor-pointer"
      >
        ROTATE
      </button>

      <button
        type="button"
        onClick={deleteSelectedCadObjects}
        className="px-2 py-1 border border-black text-[9px] font-black bg-red-100 cursor-pointer"
      >
        DELETE
      </button>

      <input
        type="number"
        value={cadRotation}
        onChange={(e) => setCadRotation(Number(e.target.value) || 0)}
        className="w-16 border border-black p-1 text-[9px] text-center"
        title="Rotation"
      />

      <input
        type="text"
        value={cadText}
        onChange={(e) => setCadText(e.target.value)}
        placeholder="TEXT"
        className="w-32 border border-black p-1 text-[9px]"
      />
    </div>
  );
}