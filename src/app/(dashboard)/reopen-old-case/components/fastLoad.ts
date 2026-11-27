// src/app/(dashboard)/reopen-old-case/components/fastLoad.ts
// List ko tez load karne ke helpers: sirf zaroori columns, 1000+ rows ke liye pagination, aur full row sirf click par.
import { supabase } from "@/lib/supabase";

const DB_PAGE = 1000; // Supabase ek request me max 1000 rows deta hai

// List ke liye sirf itne columns chahiye (form_snapshot / floor_details jaise bhari JSON nahi)
export const MIS_LIST_COLS = [
  "id", "ref_no", "created_date", "created_at", "customer_name", "client_name", "representative", "case_type",
];
export const SERVICE_LIST_COLS = [
  "id", "ref_no", "created_at", "created_date", "customer_name", "client_name", "representative", "case_type",
];

const memo: Record<string, string> = {};

/**
 * Table ke asli columns ek baar dekh kar (1 row) wanted columns ka intersection banata hai aur cache kar deta hai.
 * Koi column na mile to '*' par wapas — page kabhi nahi tootta.
 */
export async function getListSelect(
  table: "mis_records" | "service_records",
  wanted: string[]
): Promise<string> {
  const cacheKey = `reopen_cols_v1_${table}`;
  if (memo[table]) return memo[table];
  try {
    const cached = localStorage.getItem(cacheKey);
    if (cached) return (memo[table] = cached);
  } catch {}

  try {
    const { data, error } = await supabase.from(table).select("*").limit(1);
    if (error || !data || data.length === 0) return "*";
    const keys = Object.keys(data[0] as any);
    const cols = wanted.filter((c) => keys.includes(c));
    if (!cols.includes("id") || !cols.includes("ref_no")) return "*";
    let sel = cols.join(",");
    // Buyer ka naam seedha JSON se (poora form_snapshot download kiye bina)
    if (table === "service_records" && keys.includes("form_snapshot")) {
      sel += ",snap_buyer_name:form_snapshot->buyers->0->>name";
    }
    memo[table] = sel;
    try { localStorage.setItem(cacheKey, sel); } catch {}
    return sel;
  } catch {
    return "*";
  }
}

export function clearListSelectCache(table: "mis_records" | "service_records") {
  delete memo[table];
  try { localStorage.removeItem(`reopen_cols_v1_${table}`); } catch {}
}

/** 1000 se zyada rows ho to bhi sab laata hai. `filter` me .eq / .in laga sakte hain. */
export async function fetchAllRows(
  table: string,
  select: string,
  filter?: (q: any) => any,
  orderBy: string = "id"
): Promise<any[]> {
  const out: any[] = [];
  let from = 0;
  for (;;) {
    let q: any = supabase.from(table).select(select).order(orderBy, { ascending: true }).range(from, from + DB_PAGE - 1);
    if (filter) q = filter(q);
    const { data, error } = await q;
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < DB_PAGE) break;
    from += DB_PAGE;
  }
  return out;
}
