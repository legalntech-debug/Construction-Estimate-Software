// Shared allocation logic for the Remaining Work estimate (input page + preview page).
//
// Amount model
//  1. "Core" items (slab, plaster, steel ...)   -> quantity x master rate (unchanged default behaviour)
//  2. Per-item overrides chosen by the user:
//       RATE    -> custom rate per SQ.FT of the built-up area where the item is selected
//       AMOUNT  -> fixed lump-sum amount
//       BALANCE -> lump-sum item that absorbs whatever budget is left (lift, modular kitchen ...)
//  3. Balance = Total Value - (core items + RATE/AMOUNT items). The balance is shared between the
//     lump-sum items so the table always adds up to the Total Value whenever a lump-sum item is selected.

export type OverrideMode = "AUTO" | "RATE" | "AMOUNT" | "BALANCE";
export interface ItemOverride { mode: OverrideMode; value?: number }
export type ItemOverrides = Record<string, ItemOverride>;

// Weight slabs for lump-sum (LS) items, keyed by the upper rate bound of the slab
export const SLAB_CONFIG: Record<number, Record<string, number>> = {
  500: { door: 0.1, plumb: 0.25, elec: 0.25, paint: 0.1,floor: 0.3 },
  600: { door: 0.1, plumb: 0.25, elec: 0.25, paint: 0.1,floor: 0.3 },
  700: { door: 0.1, plumb: 0.25, elec: 0.25, paint: 0.1,floor: 0.3 },
  800: { door: 0.1, plumb: 0.25, elec: 0.25, paint: 0.1,floor: 0.3 },
  900: { door: 0.1, plumb: 0.25, elec: 0.25, paint: 0.1,floor: 0.3 },
  1000: { door: 0.10, plumb: 0.25, elec: 0.25, paint: 0.1,floor: 0.3 },
  1100: { door: 0.14,  paint: 0.14, ms: 0.08,  plumb: 0.2, elec: 0.2, floor: 0.24},
  1150: { door: 0.14,  paint: 0.14, ms: 0.08,  plumb: 0.2, elec: 0.2, floor: 0.24},
  1200: { door: 0.14,  paint: 0.14, ms: 0.08,  plumb: 0.2, elec: 0.2, floor: 0.24},
  1250: { door: 0.14,  paint: 0.14, ms: 0.08,  plumb: 0.2, elec: 0.2, floor: 0.24},
  1300: { door: 0.14,  paint: 0.14, ms: 0.08,  plumb: 0.2, elec: 0.2, floor: 0.24},
  1350: { door: 0.14,  paint: 0.14, ms: 0.1,  plumb: 0.195, elec: 0.195, floor: 0.23},
  1400: { door: 0.14,  paint: 0.14, ms: 0.11,  plumb: 0.195, elec: 0.195, floor: 0.22},
  1500: { door: 0.131, paint: 0.125, ms: 0.13, plumb: 0.187, elec: 0.187, floor: 0.24 },
  1550: { door: 0.095, paint: 0.111, ms: 0.095, plumb: 0.16, elec: 0.16, floor: 0.17, ceiling: 0.08,water: 0.129 },
  1600: { door: 0.095, paint: 0.111, ms: 0.095, plumb: 0.16, elec: 0.16, floor: 0.18, ceiling: 0.07,water: 0.129 },
  1650: { door: 0.095, paint: 0.111, ms: 0.095, plumb: 0.16, elec: 0.16, floor: 0.18, ceiling: 0.07,water: 0.129 },
  1700: { door: 0.09, paint: 0.09, ms: 0.09, plumb: 0.13, elec: 0.13, floor: 0.15, ceiling: 0.04, kitchen: 0.15, water: 0.13 },
  1750: { door: 0.09, paint: 0.09, ms: 0.09, plumb: 0.13, elec: 0.13, floor: 0.15, ceiling: 0.04, kitchen: 0.28 },
  1800: { door: 0.078, paint: 0.08, ms: 0.078, plumb: 0.13, elec: 0.13, floor: 0.135, ceiling: 0.05, kitchen: 0.154, water: 0.1, furnish: 0.065 },
  1900: { door: 0.06, paint: 0.07, ms: 0.06, plumb: 0.13, elec: 0.13, floor: 0.13, ceiling: 0.06, kitchen: 0.14,  water: 0.1, furnish: 0.12},
  2000: { door: 0.06, paint: 0.07, ms: 0.06, plumb: 0.10, elec: 0.10, floor: 0.11, ceiling: 0.06, kitchen: 0.13, water: 0.11, furnish: 0.16, elev: 0.04 },
  2100: { door: 0.06, paint: 0.07, ms: 0.06, plumb: 0.105, elec: 0.105, floor: 0.12, ceiling: 0.06, kitchen: 0.11, water: 0.09, furnish: 0.16, elev: 0.04, cons: 0.02},
  2200: { door: 0.06, paint: 0.07, ms: 0.06, plumb: 0.105, elec: 0.105, floor: 0.12, ceiling: 0.06, kitchen: 0.11, water: 0.09, furnish: 0.12, elev: 0.035, cons: 0.02, bore: 0.045},
  2250: { door: 0.06, paint: 0.07, ms: 0.06, plumb: 0.105, elec: 0.105, floor: 0.12, ceiling: 0.06, kitchen: 0.11, water: 0.09, furnish: 0.12, elev: 0.035, cons: 0.02, bore: 0.045},
  2300: { door: 0.06, paint: 0.07, ms: 0.06, plumb: 0.105, elec: 0.105, floor: 0.12, ceiling: 0.06, kitchen: 0.11, water: 0.09, furnish: 0.12, elev: 0.035, cons: 0.02, bore: 0.045},
  2350: { door: 0.06, paint: 0.07, ms: 0.06, plumb: 0.105, elec: 0.105, floor: 0.12, ceiling: 0.06, kitchen: 0.11, water: 0.09, furnish: 0.12, elev: 0.035, cons: 0.02, bore: 0.045},
  2400: { door: 0.05, paint: 0.06, ms: 0.05, plumb: 0.09, elec: 0.09, floor: 0.12, ceiling: 0.05, kitchen: 0.12, water: 0.09, furnish: 0.18, elev: 0.035, cons: 0.02, bore: 0.045},
  2450: { door: 0.05, paint: 0.06, ms: 0.05, plumb: 0.09, elec: 0.09, floor: 0.12, ceiling: 0.05, kitchen: 0.12, water: 0.09, furnish: 0.182, elev: 0.035, cons: 0.02, bore: 0.043},
  2500: { door: 0.05, paint: 0.06, ms: 0.05, plumb: 0.09, elec: 0.09, floor: 0.12, ceiling: 0.05, kitchen: 0.12, water: 0.09, furnish: 0.18, elev: 0.035, cons: 0.02, bore: 0.045},
  2550: { door: 0.05, paint: 0.06, ms: 0.05, plumb: 0.09, elec: 0.09, floor: 0.12, ceiling: 0.05, kitchen: 0.12, water: 0.09, furnish: 0.18, elev: 0.035, cons: 0.02, bore: 0.045},
  2600: { door: 0.05, paint: 0.06, ms: 0.05, plumb: 0.09, elec: 0.09, floor: 0.12, ceiling: 0.05, kitchen: 0.12, water: 0.09, furnish: 0.18, elev: 0.035, cons: 0.02, bore: 0.045},
  2650: { door: 0.05, paint: 0.06, ms: 0.05, plumb: 0.09, elec: 0.09, floor: 0.12, ceiling: 0.05, kitchen: 0.12, water: 0.09, furnish: 0.18, elev: 0.035, cons: 0.02, bore: 0.045},
  2700: { door: 0.04, paint: 0.05, ms: 0.04, plumb: 0.07, elec: 0.07, floor: 0.08, ceiling: 0.04, kitchen: 0.05, water: 0.06, furnish: 0.09, elev: 0.02, cons: 0.02, bore: 0.035, lift: 0.335},
  2750: { door: 0.04, paint: 0.05, ms: 0.04, plumb: 0.07, elec: 0.07, floor: 0.08, ceiling: 0.04, kitchen: 0.05, water: 0.06, furnish: 0.09, elev: 0.02, cons: 0.02, bore: 0.035, lift: 0.335},
  2800: { door: 0.04, paint: 0.05, ms: 0.04, plumb: 0.07, elec: 0.07, floor: 0.08, ceiling: 0.04, kitchen: 0.05, water: 0.06, furnish: 0.1, elev: 0.02, cons: 0.02, bore: 0.025, lift: 0.335},
  2850: { door: 0.04, paint: 0.05, ms: 0.04, plumb: 0.07, elec: 0.07, floor: 0.08, ceiling: 0.04, kitchen: 0.05, water: 0.06, furnish: 0.1, elev: 0.02, cons: 0.02, bore: 0.025, lift: 0.335},
  2900: { door: 0.035, paint: 0.05, ms: 0.035, plumb: 0.07, elec: 0.07, floor: 0.08, ceiling: 0.04, kitchen: 0.05, water: 0.045, furnish: 0.11, elev: 0.02, cons: 0.02, bore: 0.035, lift: 0.34},
  3000: { door: 0.035, paint: 0.05, ms: 0.035, plumb: 0.07, elec: 0.07, floor: 0.08, ceiling: 0.04, kitchen: 0.05, water: 0.045, furnish: 0.11, elev: 0.02, cons: 0.02, bore: 0.035, lift: 0.34},
  3100: { door: 0.035, paint: 0.05, ms: 0.035, plumb: 0.07, elec: 0.07, floor: 0.08, ceiling: 0.04, kitchen: 0.05, water: 0.04, furnish: 0.11, elev: 0.02, cons: 0.02, bore: 0.03, lift: 0.35},
  3150: { door: 0.035, paint: 0.05, ms: 0.035, plumb: 0.07, elec: 0.07, floor: 0.08, ceiling: 0.04, kitchen: 0.05, water: 0.04, furnish: 0.11, elev: 0.02, cons: 0.02, bore: 0.03, lift: 0.35},
  3200: { door: 0.035, paint: 0.05, ms: 0.035, plumb: 0.075, elec: 0.07, floor: 0.085, ceiling: 0.04, kitchen: 0.07, water: 0.035, furnish: 0.17, elev: 0.02, cons: 0.02, bore: 0.02, lift: 0.275},
  3250: { door: 0.035, paint: 0.05, ms: 0.035, plumb: 0.075, elec: 0.07, floor: 0.085, ceiling: 0.04, kitchen: 0.07, water: 0.035, furnish: 0.17, elev: 0.02, cons: 0.02, bore: 0.02, lift: 0.275},
  3500: { door: 0.035, paint: 0.05, ms: 0.035, plumb: 0.075, elec: 0.07, floor: 0.095, ceiling: 0.04, kitchen: 0.07, water: 0.035, furnish: 0.195, elev: 0.02, cons: 0.023, bore: 0.017, lift: 0.24},
  3750: { door: 0.04, paint: 0.05, ms: 0.04, plumb: 0.075, elec: 0.072, floor: 0.135, ceiling: 0.042, kitchen: 0.06, water: 0.023, furnish: 0.206, elev: 0.015, cons: 0.03, bore: 0.012, lift: 0.20},
  4000: { door: 0.04, paint: 0.05, ms: 0.04, plumb: 0.075, elec: 0.072, floor: 0.135, ceiling: 0.042, kitchen: 0.04, water: 0.02, furnish: 0.356, elev: 0.01, cons: 0.03, bore: 0.005, lift: 0.085},
  4250: { door: 0.04, paint: 0.05, ms: 0.04, plumb: 0.075, elec: 0.072, floor: 0.135, ceiling: 0.042, kitchen: 0.04, water: 0.02, furnish: 0.354, elev: 0.01, cons: 0.03, bore: 0.007, lift: 0.085},
  4500: { door: 0.04, paint: 0.05, ms: 0.04, plumb: 0.075, elec: 0.072, floor: 0.135, ceiling: 0.042, kitchen: 0.04, water: 0.02, furnish: 0.354, elev: 0.01, cons: 0.03, bore: 0.007, lift: 0.085},
  4750: { door: 0.04, paint: 0.05, ms: 0.04, plumb: 0.075, elec: 0.072, floor: 0.135, ceiling: 0.042, kitchen: 0.04, water: 0.02, furnish: 0.336, elev: 0.01, cons: 0.033, bore: 0.007, lift: 0.1},
  5000: { door: 0.04, paint: 0.05, ms: 0.04, plumb: 0.075, elec: 0.072, floor: 0.135, ceiling: 0.042, kitchen: 0.04, water: 0.02, furnish: 0.337, elev: 0.01, cons: 0.033, bore: 0.006, lift: 0.1}
};

// Lump-sum item id -> key used inside SLAB_CONFIG
export const LS_WEIGHT_KEY: Record<string, string> = {
  door_frame_desc: "door",
  paint_putty_desc: "paint",
  ms_steel_desc: "ms",
  plumbing_desc: "plumb",
  electrical_desc: "elec",
  flooring_desc: "floor",
  false_ceiling_desc: "ceiling",
  modular_kitchen_desc: "kitchen",
  water_tank_desc: "water",
  full_home_furnishing_desc: "furnish",
  modern_elevation_desc: "elev",
  deep_boring_desc: "bore",
  final_finishing_desc: "final",
  lift_installation_desc: "lift",
  consultant_fee_desc: "cons",
};

// Fallback descriptions, used when the master_items row for the active rate has no text for a lump-sum item
export const DEFAULT_LS_DESCRIPTIONS: Record<string, string> = {
  door_frame_desc: "Door Frames & Shutters Work: Supplying and fixing door frames, flush door shutters, window frames and hardware as per specification.",
  paint_putty_desc: "Paint, Putty & Wall Finish: Two coats of wall putty with primer and two coats of premium emulsion paint on all internal and external surfaces.",
  ms_steel_desc: "MS Steel & Grill Work: Fabrication and fixing of MS gates, window grills, staircase and balcony railings with anti-rust primer and enamel paint.",
  plumbing_desc: "Plumbing & Sanitary Fittings: Complete water supply and drainage piping, sanitary ware, CP fittings and fixtures as per specification.",
  electrical_desc: "Electrical Conduiting & Fixtures: Concealed conduit wiring, modular switches, DB and MCBs, earthing and light/fan points complete.",
  flooring_desc: "Flooring & Tiling Work: Supplying and laying vitrified/ceramic tiles or stone flooring, skirting, dado and bathroom tiling complete.",
  false_ceiling_desc: "False Ceiling Work: Gypsum board false ceiling with GI framework, including jointing, finishing and cove lighting provision.",
  modular_kitchen_desc: "Modular Kitchen Setup: Supplying and installing modular kitchen cabinets with counter top, hardware, chimney and sink as per design.",
  water_tank_desc: "Water Tank Installation: Providing and fixing overhead water storage tank with stand, piping and float valve connections.",
  full_home_furnishing_desc: "Full Home Furnishing & Woodwork: Wardrobes, storage units, wooden paneling and furniture works as per interior design.",
  modern_elevation_desc: "Modern Elevation & Facade: Exterior elevation treatment including cladding, texture finish, architectural features and facade lighting.",
  deep_boring_desc: "Deep Boring: Drilling of borewell with casing pipe, submersible pump arrangement and related accessories.",
  final_finishing_desc: "Final Finishing & Cleaning: Final touch-up, polishing, fixing of fittings, deep cleaning and handover of the completed building.",
  lift_installation_desc: "Lift Installation: Supplying, installing, testing and commissioning of passenger lift with guide rails, car, doors and control panel.",
  consultant_fee_desc: "Consultant & Engineering Fees: Architectural design, structural design, drawings, supervision and engineering consultancy charges.",
};

export const isLumpSumItem = (id: string) => Object.prototype.hasOwnProperty.call(LS_WEIGHT_KEY, id);

export const getSlabWeights = (rate: number): Record<string, number> => {
  const slabs = Object.keys(SLAB_CONFIG).map(Number).sort((a, b) => a - b);
  const active = slabs.find((s) => rate <= s) || 5000;
  return SLAB_CONFIG[active] || {};
};

const num = (v: any) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** Keeps only valid overrides: known mode, positive value for RATE / AMOUNT, BALANCE only for lump-sum items. */
export function sanitizeOverrides(raw: any, allowedIds?: string[]): ItemOverrides {
  const out: ItemOverrides = {};
  if (!raw || typeof raw !== "object") return out;
  Object.keys(raw).forEach((id) => {
    if (allowedIds && !allowedIds.includes(id)) return;
    const mode = raw[id]?.mode as OverrideMode;
    const value = num(raw[id]?.value);
    if ((mode === "RATE" || mode === "AMOUNT") && value > 0) out[id] = { mode, value };
    else if (mode === "BALANCE" && isLumpSumItem(id)) out[id] = { mode };
  });
  return out;
}

/** Built-up area (SQ.FT) of all floors on which the item is selected. */
export function areaForItem(
  itemId: string,
  floors: string[],
  floorWiseItems: Record<string, string[]> | undefined,
  floorDetails: Record<string, { area?: number }> | undefined,
  fallbackItems: string[] = []
): number {
  let total = 0;
  floors.forEach((f) => {
    const items = floorWiseItems && floorWiseItems[f] ? floorWiseItems[f] : fallbackItems;
    if (items.includes(itemId)) total += num(floorDetails?.[f]?.area);
  });
  return round2(total);
}

export interface AllocInputRow {
  id: string;
  isLumpSum: boolean;
  autoAmount: number; // quantity x rate for core items (ignored for lump-sum items)
  weight: number;     // slab weight (0..1) for lump-sum items
}

export interface AllocResult {
  amount: number;
  source: "CORE" | "RATE" | "AMOUNT" | "SHARE" | "BALANCE";
  area?: number; // SQ.FT used for RATE rows
}

export interface AllocSummary {
  fixedTotal: number;   // core + RATE + AMOUNT
  balance: number;      // budget left for lump-sum items
  unallocated: number;  // balance that could not be placed (no lump-sum receiver)
  overrun: number;      // how much fixedTotal exceeds the Total Value
  grandTotal: number;
}

export function allocateAmounts(params: {
  totalValue: number;
  rows: AllocInputRow[];
  overrides: ItemOverrides;
  areaFor: (id: string) => number;
}): { byId: Record<string, AllocResult>; summary: AllocSummary } {
  const { totalValue, rows, overrides, areaFor } = params;
  const byId: Record<string, AllocResult> = {};
  const autoLs: AllocInputRow[] = [];
  const balLs: AllocInputRow[] = [];
  let fixedTotal = 0;

  rows.forEach((row) => {
    const ov = overrides[row.id];
    if (ov?.mode === "RATE" && num(ov.value) > 0) {
      const area = areaFor(row.id);
      const amount = round2(area * num(ov.value));
      byId[row.id] = { amount, source: "RATE", area };
      fixedTotal += amount;
    } else if (ov?.mode === "AMOUNT" && num(ov.value) > 0) {
      const amount = round2(num(ov.value));
      byId[row.id] = { amount, source: "AMOUNT" };
      fixedTotal += amount;
    } else if (!row.isLumpSum) {
      const amount = round2(num(row.autoAmount));
      byId[row.id] = { amount, source: "CORE" };
      fixedTotal += amount;
    } else if (ov?.mode === "BALANCE") {
      balLs.push(row);
    } else {
      autoLs.push(row);
    }
  });

  const balance = Math.max(0, round2(num(totalValue) - fixedTotal));
  const overrun = Math.max(0, round2(fixedTotal - num(totalValue)));
  let allocated = 0;

  const give = (list: AllocInputRow[], pool: number, source: "SHARE" | "BALANCE", normalise: boolean) => {
    if (!list.length || pool <= 0) {
      list.forEach((r) => { byId[r.id] = { amount: 0, source }; });
      return 0;
    }
    const sumW = list.reduce((s, r) => s + num(r.weight), 0);
    const parts = list.map((r) => {
      if (sumW > 0) return pool * (normalise ? num(r.weight) / sumW : num(r.weight));
      // No slab weight at all: split equally, but only when the group must absorb the whole pool
      return normalise ? pool / list.length : 0;
    });
    const amounts = parts.map(round2);
    let given = amounts.reduce((s, a) => s + a, 0);
    if (normalise) {
      // Put the rounding residue on the largest receiver so the pool is used exactly
      const drift = round2(pool - given);
      if (drift !== 0) {
        let k = 0;
        amounts.forEach((a, i) => { if (a > amounts[k]) k = i; });
        amounts[k] = round2(amounts[k] + drift);
        given = round2(given + drift);
      }
    }
    list.forEach((r, i) => { byId[r.id] = { amount: amounts[i], source }; });
    return given;
  };

  if (balLs.length > 0) {
    // AUTO lump-sum items keep their slab share; BALANCE items take everything that is left.
    allocated += give(autoLs, balance, "SHARE", false);
    allocated += give(balLs, Math.max(0, round2(balance - allocated)), "BALANCE", true);
  } else if (autoLs.length > 0) {
    allocated += give(autoLs, balance, "SHARE", true);
  }

  const unallocated = Math.max(0, round2(balance - allocated));
  const grandTotal = round2(Object.values(byId).reduce((s, r) => s + r.amount, 0));
  return { byId, summary: { fixedTotal: round2(fixedTotal), balance, unallocated, overrun, grandTotal } };
}
