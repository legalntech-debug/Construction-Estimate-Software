"use client";
import { useEffect } from "react";

// Everything the subdivision module keeps between its pages (input -> preview -> back).
// It must only survive while the user stays INSIDE /subdivision-plan* — once they leave
// the module (dashboard, other service ...), the next visit has to start with a blank form.
const KEYS = [
  "subdivision_plan_input_draft",
  "subdivision_plan_return",
  "subdivision_plan_preview_data",
  "subdivisionPlanRefNo",
  "subdivisionPlanReopen",
];

export function clearSubdivisionSession() {
  try { KEYS.forEach((k) => localStorage.removeItem(k)); } catch {}
}

/** Use in every page of the module. Clears the saved case when the user navigates outside it. */
export function useClearOnLeave() {
  useEffect(() => {
    return () => {
      // wait a moment: input <-> preview is also an unmount, then the next page is already /subdivision-plan*
      setTimeout(() => {
        try {
          if (!window.location.pathname.startsWith("/subdivision-plan")) clearSubdivisionSession();
        } catch {}
      }, 400);
    };
  }, []);
}
