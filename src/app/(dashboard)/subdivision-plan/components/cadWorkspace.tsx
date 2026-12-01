"use client";

import { createContext, useContext } from "react";

/**
 * CAD WORKSPACE context.
 *  - `inCad`: the subdivision editor is currently shown INSIDE the CAD view panel
 *    (so it must not draw its own preview card or open another CAD view).
 *  - `open`: opens the CAD workspace (zoomable drawing + the same editor beside it).
 */
export interface CadWorkspaceValue {
  inCad: boolean;
  open?: () => void;
}

export const CadWorkspaceContext = createContext<CadWorkspaceValue>({ inCad: false });
export const useCadWorkspace = () => useContext(CadWorkspaceContext);
