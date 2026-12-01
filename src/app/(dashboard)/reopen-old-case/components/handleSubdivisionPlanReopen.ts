// src/app/(dashboard)/reopen-old-case/components/handleSubdivisionPlanReopen.ts
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

export interface HandleSubdivisionPlanReopenArgs {
  record: any;
  router: AppRouterInstance;
}

/**
 * Re-opens a saved SUBDIVISION_PLAN service record in the preview page.
 * The saved form_snapshot holds the full input (plot shape + outline, layout config, fee ...),
 * so the layout is rebuilt exactly as it was. The Ref No. is restored so the payment gateway
 * can apply the 60-day / 15% reuse rule (no second payment for small changes).
 */
export function handleSubdivisionPlanReopen({ record, router }: HandleSubdivisionPlanReopenArgs): void {
  if (!record) return;
  const snap = record.form_snapshot || {};

  const data = {
    ...snap,
    ref_no: record.ref_no,
    refNo: record.ref_no,
    caseType: snap.caseType === "LAYOUT PLAN" ? "LAYOUT PLAN" : "SUBDIVISION PLAN",
    selectedClientName: record.client_name || snap.selectedClientName || "",
    representative: record.representative || snap.representative || "",
    customerName: record.customer_name || snap.customerName || "",
    propertyAddress: record.property_address || snap.propertyAddress || "",
    plotArea: Number(record.plot_area) || Number(snap.plotArea) || 0,
    plotShape: snap.plotShape || record.plot_shape || "RECTANGLE",
    roadFacingOption: record.road_side || snap.roadFacingOption || "",
    measurementUnit: snap.measurementUnit || record.plot_area_unit || "FEET",
    boundaries: {
      north: record.boundary_north || snap.boundaries?.north || "",
      south: record.boundary_south || snap.boundaries?.south || "",
      east: record.boundary_east || snap.boundaries?.east || "",
      west: record.boundary_west || snap.boundaries?.west || "",
    },
    feeMode: record.fee_mode || snap.feeMode || "AUTO",
    manualFee: Number(record.user_payment) || Number(snap.manualFee) || 0,
    pieces: [], // rebuilt by the preview from subdivisionConfig
    isReopenedCase: true,
  };

  // Form state to refill the INPUT page. New cases carry the raw `inputDraft`;
  // older cases are rebuilt from the saved fields.
  const draft = snap.inputDraft || {
    caseType: data.caseType,
    feeMode: data.feeMode === "Manual" ? "MANUAL" : String(data.feeMode || "AUTO").toUpperCase(),
    manualFee: data.manualFee,
    registeredFee: snap.registeredFee || 0,
    selectedClientName: data.selectedClientName,
    representative: data.representative,
    customerName: data.customerName,
    propertyAddress: data.propertyAddress,
    measurementUnit: data.measurementUnit,
    roadFacingOption: data.roadFacingOption,
    plotShape: data.plotShape,
    plotDimensions: snap.plotDimensions || {},
    dimDetails: snap.dimDetails || {},
    notchCorner: snap.notchCorner,
    freePoints: snap.freePoints,
    roadWidthNorth: snap.roadWidthNorth,
    roadWidthSouth: snap.roadWidthSouth,
    roadWidthEast: snap.roadWidthEast,
    roadWidthWest: snap.roadWidthWest,
    boundaries: data.boundaries,
    subdivisionConfig: snap.subdivisionConfig,
  };
  // values saved in service_records columns win over the snapshot
  draft.customerName = data.customerName || draft.customerName;
  draft.propertyAddress = data.propertyAddress || draft.propertyAddress;
  draft.selectedClientName = data.selectedClientName || draft.selectedClientName;
  draft.representative = data.representative || draft.representative;
  draft.boundaries = data.boundaries;
  draft.caseType = data.caseType;

  try {
    localStorage.setItem("subdivision_plan_preview_data", JSON.stringify({ ...data, inputDraft: draft }));
    localStorage.setItem("subdivision_plan_input_draft", JSON.stringify(draft));
    localStorage.setItem("subdivision_plan_return", "1");
    if (record.ref_no) {
      localStorage.setItem("subdivisionPlanRefNo", record.ref_no);
      localStorage.setItem("subdivisionPlanReopen", "true");
    }
  } catch (e) {
    console.error("[SUBDIVISION-PLAN REOPEN] Failed to save localStorage:", e);
  }

  // open the INPUT form, fully filled — Generate then goes to the preview with the same Ref No.
  router.push("/subdivision-plan");
}
