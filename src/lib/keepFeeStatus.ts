import { supabase } from "@/lib/supabase";

/**
 * MIS "fee status" (PENDING / RECEIVED / WAIVED) must survive a reopen + re-generate.
 * Looks up the status already stored for this ref_no (MIS row first, then the service tables)
 * and returns it; returns `fallback` for a brand-new case or when nothing meaningful is stored.
 */
const TABLES = ["mis_records", "estimates", "service_records"] as const;
const NEUTRAL = new Set(["", "PENDING", "FINALIZED", "NEW", "DRAFT", "NULL"]);

export async function resolveKeepStatus(refNo: string | null | undefined, fallback: string): Promise<string> {
  const ref = String(refNo || "").trim();
  if (!ref) return fallback;
  let neutralSeen: string | null = null;
  for (const t of TABLES) {
    try {
      const { data } = await supabase.from(t).select("status").eq("ref_no", ref).limit(5);
      for (const r of data || []) {
        const s = String((r as any)?.status ?? "").trim();
        if (!NEUTRAL.has(s.toUpperCase())) return s;       // RECEIVED / WAIVED / PAID ... -> keep exactly
        if (s && !neutralSeen) neutralSeen = s;
      }
    } catch { /* table may not exist for this project */ }
  }
  return fallback;
}
