"use client";
// The CAD tools of the location plan editor: the commands (LINE, POLYLINE, RECTANGLE, CIRCLE, TEXT, SELECT, MOVE, OFFSET,
// TRIM, ERASE), the style that new objects get (colour, thickness, line type, hatching, text size and font), UNDO, and
// the one-line instruction that tells the user what to click next, like the command line of a CAD program.
import { useCallback, useMemo, useRef, useState } from "react";
import type { LatLng } from "../../route-map-preview/engine/routeMapGeo";
import { haversineMeters } from "../../route-map-preview/engine/routeMapGeo";
import {
  DEFAULT_CAD_STYLE,
  hitTest,
  isClosedShape,
  mergeTexts,
  objectPolyline,
  offsetObject,
  rectCorners,
  rotateObject,
  snapCandidates,
  snapPoint,
  translateObject,
  trimObject,
} from "../../route-map-preview/engine/cad";
import type { CadObject, CadStyle } from "../../route-map-preview/engine/cad";
import { newId } from "../../route-map-preview/engine/helpers";

export type CadCommand = "none" | "line" | "polyline" | "rect" | "circle" | "text" | "select" | "move" | "offset" | "trim" | "erase" | "merge";

const FEET_TO_METERS = 0.3048;
// How many steps UNDO can go back
const UNDO_STEPS = 40;
// Distance (pixels) within which a click picks an object or snaps to a corner; a finger needs more room than a mouse
const pickPx = () => (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches ? 18 : 10);

interface CadToolsInput {
  objects: CadObject[];
  setObjects: (update: (prev: CadObject[]) => CadObject[]) => void;
  // Turn of the plot: rectangles can be drawn parallel to the road
  plotAngle: number;
  // Corners of the plot and of the landmarks (extra snap points) and the plot outline (extra cutting line for TRIM)
  snapPoints: LatLng[];
  cutters: LatLng[][];
}

export function useCadTools({ objects, setObjects, plotAngle, snapPoints, cutters }: CadToolsInput) {
  const [command, setCommandState] = useState<CadCommand>("none");
  const [style, setStyle] = useState<CadStyle>(DEFAULT_CAD_STYLE);
  const [textSizePx, setTextSizePx] = useState(13);
  const [font, setFont] = useState("Arial");
  const [bold, setBold] = useState(true);
  const [offsetFt, setOffsetFt] = useState("10");
  const [alignToPlot, setAlignToPlot] = useState(true);
  const [draft, setDraft] = useState<LatLng[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Object that OFFSET or MOVE works on, and the point where MOVE started
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [moveBase, setMoveBase] = useState<LatLng | null>(null);
  const [message, setMessage] = useState("");
  const undoStack = useRef<CadObject[][]>([]);

  const selected = useMemo(() => objects.find((o) => o.id === selectedId) ?? null, [objects, selectedId]);

  // Every change of the drawing goes through here, so that UNDO can take it back
  const change = useCallback(
    (update: (prev: CadObject[]) => CadObject[]) => {
      setObjects((prev) => {
        undoStack.current = [...undoStack.current.slice(-(UNDO_STEPS - 1)), prev];
        return update(prev);
      });
    },
    [setObjects]
  );

  const reset = () => {
    setDraft([]);
    setSourceId(null);
    setMoveBase(null);
  };

  // Another command ends the one that is running: a polyline that already has two points is kept (what was drawn stays),
  // a shape that is only started is dropped
  const setCommand = (next: CadCommand) => {
    if (command === "polyline" && draft.length >= 2) {
      add({ kind: "polyline", pts: draft, closed: false });
    }
    setCommandState(next);
    setDraft([]);
    setSourceId(null);
    setMoveBase(null);
    setMessage(PROMPTS[next]);
    if (next === "none") setSelectedId(null);
  };

  // CANCEL: the unfinished drawing is thrown away; objects that are already drawn stay
  const cancel = () => {
    setCommandState("none");
    setDraft([]);
    setSourceId(null);
    setMoveBase(null);
    setSelectedId(null);
    setMessage("");
  };

  // ---- style of the next objects, or of the selected one ----
  const updateStyle = (input: Partial<CadStyle>) => {
    // Water is hatched in blue
    const patch = input.hatch === "water" && !input.hatchColor ? { ...input, hatchColor: "#2563eb" } : input;
    setStyle((prev) => ({ ...prev, ...patch }));
    if (selectedId) change((prev) => prev.map((o) => (o.id === selectedId ? { ...o, style: { ...o.style, ...patch } } : o)));
  };
  const updateText = (patch: { textSizePx?: number; font?: string; bold?: boolean }) => {
    if (patch.textSizePx !== undefined) setTextSizePx(patch.textSizePx);
    if (patch.font !== undefined) setFont(patch.font);
    if (patch.bold !== undefined) setBold(patch.bold);
    if (selected?.kind === "text") change((prev) => prev.map((o) => (o.id === selectedId ? { ...o, ...patch } : o)));
  };

  // A new object is selected at once, with its handles: it can be dragged into place with the mouse or a finger
  const add = (o: Omit<CadObject, "id" | "style"> & { style?: CadStyle }) => {
    const object: CadObject = { ...o, id: newId(), style: o.style ?? style };
    change((prev) => [...prev, object]);
    setSelectedId(object.id);
    setCommandState("select");
    setDraft([]);
    setSourceId(null);
    setMoveBase(null);
    setMessage("Drag the handles to adjust it (✥ moves the whole object). Press LINE, RECTANGLE ... again to draw another.");
    return object;
  };

  // The handles of the selected object were dragged
  const updateObject = useCallback(
    (o: CadObject) => change((prev) => prev.map((x) => (x.id === o.id ? o : x))),
    [change]
  );
  // Text written inside the selected shape (rectangle, circle, closed polyline), or the text of a text object
  const updateSelectedText = (text: string) => {
    if (!selectedId) return;
    change((prev) => prev.map((o) => (o.id === selectedId ? { ...o, text } : o)));
  };
  // Turns the selected object around its centre
  const rotateSelected = (deg: number) => {
    if (!selectedId) return;
    change((prev) => prev.map((o) => (o.id === selectedId ? rotateObject(o, deg) : o)));
  };
  // Width after which the selected text goes to the next line (0 = never)
  const updateSelectedWrap = (wrapPx: number) => {
    if (!selectedId) return;
    change((prev) => prev.map((o) => (o.id === selectedId ? { ...o, wrapPx } : o)));
  };
  const updateSelectedAngle = (angleDeg: number) => {
    if (!selectedId) return;
    change((prev) => prev.map((o) => (o.id === selectedId ? { ...o, angleDeg } : o)));
  };

  const finishPolyline = (closed = false) => {
    if (draft.length >= 2) add({ kind: "polyline", pts: draft, closed: closed && draft.length >= 3 });
    else reset();
  };

  const undo = () => {
    const previous = undoStack.current.pop();
    if (previous) setObjects(() => previous);
    reset();
  };

  const clearAll = () => {
    if (objects.length === 0 || !window.confirm("Remove all drawn objects?")) return;
    change(() => []);
    setSelectedId(null);
    reset();
  };

  // ---- a click on the map ----
  const handlePick = (rawPoint: LatLng, context: { metersPerPx: number }) => {
    const tol = pickPx() * context.metersPerPx;
    const p = snapPoint(rawPoint, [...snapCandidates(objects), ...snapPoints], tol);

    switch (command) {
      case "line": {
        if (draft.length === 0) {
          setDraft([p]);
          setMessage("LINE: click the second point");
        } else {
          add({ kind: "line", pts: [draft[0], p] });
          setDraft([]);
        }
        return;
      }
      case "polyline": {
        const last = draft[draft.length - 1];
        const first = draft[0];
        if (last && draft.length >= 2 && haversineMeters(last, rawPoint) <= tol) return finishPolyline(false);
        if (first && draft.length >= 3 && haversineMeters(first, rawPoint) <= tol) return finishPolyline(true);
        setDraft([...draft, p]);
        setMessage(`POLYLINE: click the next point (${draft.length + 1} points). Click the last point again to end, the first point to close it`);
        return;
      }
      case "rect": {
        if (draft.length === 0) {
          setDraft([p]);
          setMessage("RECTANGLE: click the opposite corner");
        } else {
          add({ kind: "rect", pts: rectCorners(draft[0], p, alignToPlot ? plotAngle : 0) });
          setDraft([]);
        }
        return;
      }
      case "circle": {
        if (draft.length === 0) {
          setDraft([p]);
          setMessage("CIRCLE: click a point on the circle (this sets the radius)");
        } else {
          const radiusM = haversineMeters(draft[0], p);
          if (radiusM > 0.05) add({ kind: "circle", pts: [draft[0]], radiusM });
          setDraft([]);
        }
        return;
      }
      case "text": {
        const text = window.prompt("Text to write:");
        if (text && text.trim()) add({ kind: "text", pts: [p], text: text.trim(), textSizePx, font, bold, angleDeg: 0 });
        return;
      }
      case "select": {
        const hit = hitTest(objects, rawPoint, tol, context.metersPerPx);
        setSelectedId(hit ? hit.id : null);
        if (hit) setStyle(hit.style);
        setMessage(hit ? "SELECTED: change its colour, thickness, line type or hatch below. Press ERASE to delete it" : PROMPTS.select);
        return;
      }
      case "erase": {
        const hit = hitTest(objects, rawPoint, tol);
        if (hit) {
          change((prev) => prev.filter((o) => o.id !== hit.id));
          if (hit.id === selectedId) setSelectedId(null);
        }
        return;
      }
      case "move": {
        if (!sourceId) {
          const hit = hitTest(objects, rawPoint, tol);
          if (!hit) return;
          setSourceId(hit.id);
          setMoveBase(p);
          setSelectedId(hit.id);
          setMessage("MOVE: click the new place");
        } else if (moveBase) {
          const dLat = p.lat - moveBase.lat;
          const dLng = p.lng - moveBase.lng;
          change((prev) => prev.map((o) => (o.id === sourceId ? translateObject(o, dLat, dLng) : o)));
          reset();
          setMessage(PROMPTS.move);
        }
        return;
      }
      case "merge": {
        // First text, then the text that is joined under it
        const hit = hitTest(objects.filter((o) => o.kind === "text"), rawPoint, tol);
        if (!hit) return;
        if (!sourceId) {
          setSourceId(hit.id);
          setSelectedId(hit.id);
          setMessage("MERGE: click the second text; it is joined under the first one");
        } else if (hit.id !== sourceId) {
          const first = objects.find((o) => o.id === sourceId);
          if (first) change((prev) => prev.filter((o) => o.id !== hit.id).map((o) => (o.id === sourceId ? mergeTexts(first, hit) : o)));
          setSourceId(null);
          setMessage(PROMPTS.merge);
        }
        return;
      }
      case "offset": {
        if (!sourceId) {
          const hit = hitTest(objects, rawPoint, tol);
          if (!hit) return;
          setSourceId(hit.id);
          setSelectedId(hit.id);
          setMessage("OFFSET: click on the side where the copy should be made");
        } else {
          const source = objects.find((o) => o.id === sourceId);
          const distanceM = (parseFloat(offsetFt) || 0) * FEET_TO_METERS;
          const copy = source ? offsetObject(source, distanceM, rawPoint, newId()) : null;
          if (copy) change((prev) => [...prev, copy]);
          else setMessage("OFFSET: this object cannot be offset by that distance");
          setSourceId(null);
          if (copy) setMessage(PROMPTS.offset);
        }
        return;
      }
      case "trim": {
        const hit = hitTest(objects, rawPoint, tol);
        if (!hit) return;
        const others = objects.filter((o) => o.id !== hit.id).map(objectPolyline).filter((l) => l.length >= 2);
        const pieces = trimObject(hit, rawPoint, [...others, ...cutters], newId);
        if (pieces === null) {
          setMessage(hit.kind === "circle" ? "TRIM: a circle cannot be trimmed" : "TRIM: no other line crosses this one");
          return;
        }
        change((prev) => prev.flatMap((o) => (o.id === hit.id ? pieces : [o])));
        setSelectedId(null);
        setMessage(PROMPTS.trim);
        return;
      }
      default:
        return;
    }
  };

  // The selected object gets handles on the map (not while another object is being drawn)
  // Handles are shown only while the object is being adjusted (SELECT): in TRIM, OFFSET, ERASE, MOVE and the drawing commands the
  // handles would take the clicks that are meant for the object
  const edit = { object: draft.length === 0 && command === "select" ? selected : null, onChange: updateObject };
  // The object follows the cursor while it is drawn
  const draftInfo = useMemo(
    () => ({
      preview: command === "polyline" && draft.length >= 2 ? ({ id: "draft", kind: "polyline", pts: draft, style } as CadObject) : null,
      points: draft,
      kind: command === "line" || command === "polyline" || command === "rect" || command === "circle" ? command : undefined,
      style,
      rectAngle: alignToPlot ? plotAngle : 0,
    }),
    [command, draft, style, alignToPlot, plotAngle]
  );

  // A click on the map while no tool is running: a drawn object under the click is selected (with its handles), like clicking an object in a CAD program
  const selectAt = (rawPoint: LatLng, context: { metersPerPx: number }) => {
    const hit = hitTest(objects, rawPoint, pickPx() * context.metersPerPx, context.metersPerPx);
    if (!hit) {
      setSelectedId(null);
      return;
    }
    setSelectedId(hit.id);
    setStyle(hit.style);
    setCommandState("select");
    setMessage("SELECTED: drag the handles to adjust it, ✥ to move it, ↻ to turn it. Press Delete to remove it.");
  };

  // Deletes the selected object (Delete key)
  const eraseSelected = () => {
    if (!selectedId) return;
    change((prev) => prev.filter((o) => o.id !== selectedId));
    setSelectedId(null);
  };

  // What the map shows while an object is being drawn: the points clicked so far
  const preview: CadObject | null =
    command === "polyline" && draft.length >= 2 ? { id: "draft", kind: "polyline", pts: draft, style } : null;

  return {
    command, setCommand, style, updateStyle, textSizePx, font, bold, updateText, offsetFt, setOffsetFt, alignToPlot, setAlignToPlot,
    draft, preview, draftInfo, selectAt, eraseSelected, edit, selectedId, setSelectedId, selected, message, handlePick, finishPolyline, undo, clearAll,
    updateSelectedText, updateSelectedAngle, updateSelectedWrap, rotateSelected, addObject: add, cancel,
    canUndo: undoStack.current.length > 0, isClosed: selected ? isClosedShape(selected) : false,
  };
}

const PROMPTS: Record<CadCommand, string> = {
  none: "",
  line: "LINE: click the first point",
  polyline: "POLYLINE: click the first point",
  rect: "RECTANGLE: click the first corner",
  circle: "CIRCLE: click the centre",
  text: "TEXT: click where the text should be written",
  select: "SELECT: click on a line or shape to select it",
  move: "MOVE: click the object to move",
  offset: "OFFSET: set the distance, then click the object",
  trim: "TRIM: click the part of a line that should be cut away (between the lines that cross it)",
  erase: "ERASE: click an object to delete it",
  merge: "MERGE: click the first text",
};

export type CadTools = ReturnType<typeof useCadTools>;
