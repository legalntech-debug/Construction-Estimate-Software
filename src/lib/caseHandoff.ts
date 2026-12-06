/**
 * Plan <-> Estimate data hand-over.
 * The services stay independent: they never import each other. The sender writes a neutral {@link HandoffData}
 * object, this module converts it into the storage format of the receiving input page, the receiving page restores
 * it with its normal "saved data" loader. A hand-over never carries a ref no / payment / rate, so it always starts a NEW case.
 */
export interface HandoffFloor { length: number; width: number; area: number }
export interface HandoffData {
  customer_name: string;
  client_name: string;
  representative: string;
  property_address: string;
  plot_area: string;
  floors: Record<string, HandoffFloor>;
}

export type EstimateTargetKey = "NEW_CONSTRUCTION" | "REMAINING_WORK" | "RENOVATION" | "EXTENSION";

export const ESTIMATE_TARGETS: Record<EstimateTargetKey, { label: string; route: string; storageKey: string; type: string }> = {
  NEW_CONSTRUCTION: { label: "New Construction", route: "/estimate", storageKey: "estimateData", type: "NEW CONSTRUCTION" },
  REMAINING_WORK: { label: "Remaining Work", route: "/remaining-work-estimate", storageKey: "estimateData", type: "REMAINING WORK" },
  RENOVATION: { label: "Renovation", route: "/renovation-estimate", storageKey: "renovationEstimateData", type: "RENOVATION" },
  EXTENSION: { label: "Renovation + Extension", route: "/extension-estimate", storageKey: "extensionEstimateData", type: "EXTENSION & RENOVATION" },
};

const ALL_ESTIMATE_KEYS = [
  "estimateData", "estimatePreview", "renovationEstimateData", "renovationEstimatePreview", "RenovationEstimatePreview",
  "extensionEstimateData", "extensionEstimatePreview",
];
const ALL_PLAN_KEYS = ["constructionPlanData", "construction_plan_preview_data", "CONSTRUCTION_PLAN_INPUT", "constructionPlanRefNo", "constructionPlanReopen"];

const num = (v: any): number => {
  const n = Number(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const str = (v: any) => (v === null || v === undefined ? "" : String(v));

const cleanFloor = (f: any): HandoffFloor | null => {
  const length = num(f?.length), width = num(f?.width);
  if (length <= 0 || width <= 0) return null;
  return { length, width, area: r2(length * width) };
};

/** from the construction-plan preview payload */
export function handoffFromPlan(plan: any): HandoffData {
  const floors: Record<string, HandoffFloor> = {};
  const names: string[] = Array.isArray(plan?.selectedFloors) && plan.selectedFloors.length
    ? plan.selectedFloors
    : Object.keys(plan?.floorData || plan?.inputFloorData || {});
  names.forEach((name) => {
    const fl = cleanFloor(plan?.floorData?.[name]) || cleanFloor(plan?.inputFloorData?.[name]);
    if (fl) floors[name] = fl;
  });
  const plotArea = num(plan?.plotArea) || num(plan?.plotDimensions?.area);
  return {
    customer_name: str(plan?.customerName),
    client_name: str(plan?.selectedClientName),
    representative: str(plan?.representative),
    property_address: str(plan?.propertyAddress),
    plot_area: plotArea > 0 ? String(r2(plotArea)) : "",
    floors,
  };
}

/** from any estimate preview object (plain floors or extension proposed / existing floors) */
export function handoffFromEstimate(est: any): HandoffData {
  const floors: Record<string, HandoffFloor> = {};
  const fd = est?.floor_details && typeof est.floor_details === "object" ? est.floor_details : {};
  const names: string[] = Array.isArray(est?.selected_floors) && est.selected_floors.length ? est.selected_floors : Object.keys(fd);
  names.forEach((name) => {
    const d = fd[name];
    const fl = cleanFloor(d) || cleanFloor(d?.proposed) || cleanFloor(d?.existing);
    if (fl) floors[name] = fl;
  });
  return {
    customer_name: str(est?.customer_name),
    client_name: str(est?.client_name),
    representative: str(est?.representative),
    property_address: str(est?.property_address),
    plot_area: num(est?.plot_area) > 0 ? String(num(est.plot_area)) : "",
    floors,
  };
}

/** prepares the storage of the chosen estimate input page and returns its route */
export function openEstimateWith(target: EstimateTargetKey, data: HandoffData): string {
  const t = ESTIMATE_TARGETS[target];
  const names = Object.keys(data.floors);
  let floor_details: Record<string, any> = data.floors;
  const payload: Record<string, any> = {
    customer_name: data.customer_name,
    client_name: data.client_name,
    representative: data.representative,
    property_address: data.property_address,
    plot_area: data.plot_area,
    estimate_type: t.type,
    case_type: t.type,
    rate_per_sqft: 0,
    selected_floors: names,
    handoff: true,
  };
  if (target === "EXTENSION") {
    const modes: Record<string, string> = {};
    floor_details = {};
    names.forEach((n) => {
      floor_details[n] = { proposed: data.floors[n], existing: { length: 0, width: 0, area: 0 } };
      modes[n] = "PROPOSED";
    });
    payload.floor_modes = modes;
  }
  if (target === "RENOVATION") payload.property_type = "HOUSE";
  payload.floor_details = floor_details;
  try {
    ALL_ESTIMATE_KEYS.forEach((k) => localStorage.removeItem(k));
    localStorage.setItem(t.storageKey, JSON.stringify(payload));
  } catch { /* storage unavailable */ }
  return t.route;
}

/** prepares the construction-plan input page and returns its route */
export function openPlanWith(data: HandoffData): string {
  const names = Object.keys(data.floors);
  const selectedFloors = names.includes("GROUND FLOOR") ? names : ["GROUND FLOOR", ...names];
  const inputFloorData: Record<string, any> = {};
  selectedFloors.forEach((n) => {
    const f = data.floors[n];
    inputFloorData[n] = f
      ? { width: f.width, length: f.length, area: f.area }
      : { width: 30, length: 50, area: 1500 };            // same starting values the plan form uses for GROUND FLOOR
  });
  const payload = {
    caseType: "CONSTRUCTION PLAN",
    selectedClientName: data.client_name,
    representative: data.representative,
    customerName: data.customer_name,
    propertyAddress: data.property_address,
    measurementUnit: "FEET",
    selectedFloors,
    inputFloorData,
  };
  try {
    ALL_PLAN_KEYS.forEach((k) => localStorage.removeItem(k));
    localStorage.setItem("constructionPlanData", JSON.stringify(payload));
  } catch { /* storage unavailable */ }
  return "/construction-plan";
}
