import { supabase } from "@/lib/supabase";

/**
 * Input-form choices that the estimate tables do not keep (remaining-work items per floor, extension floor modes ...).
 * Saved against the ref no after a successful save and read back when the case is reopened.
 * Stored in table case_input_snapshots (supabase_case_inputs.sql) and, as a same-device backup, in localStorage.
 */
const LS = (ref: string) => `caseInput:${ref.trim().toLowerCase()}`;

export async function saveCaseInput(refNo: string | null | undefined, service: string, payload: Record<string, any>): Promise<void> {
  const ref = String(refNo || "").trim();
  if (!ref) return;
  try { localStorage.setItem(LS(ref), JSON.stringify(payload)); } catch { /* storage unavailable */ }
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) return;
    await supabase.from("case_input_snapshots").upsert(
      { ref_no: ref, user_id: uid, service, payload, updated_at: new Date().toISOString() },
      { onConflict: "ref_no" }
    );
  } catch { /* table not installed yet - local backup still works */ }
}

export async function loadCaseInput(refNo: string | null | undefined): Promise<Record<string, any> | null> {
  const ref = String(refNo || "").trim();
  if (!ref) return null;
  try {
    const { data } = await supabase.from("case_input_snapshots").select("payload").eq("ref_no", ref).maybeSingle();
    if (data?.payload && typeof data.payload === "object") return data.payload as Record<string, any>;
  } catch { /* fall through */ }
  try {
    const raw = localStorage.getItem(LS(ref));
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return null;
}
