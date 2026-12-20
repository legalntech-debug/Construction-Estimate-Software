import { supabase } from "@/lib/supabase";

/**
 * Keeps the EXACT PDF that a user generated (estimate, plan, certificate ...) so the public
 * verification portal can show the very same document (view-only) for cross-verification.
 * Stored in private bucket "issued-pdfs" as <ref_no>.pdf (see supabase_issued_pdfs.sql).
 * Never blocks or breaks the real PDF flow: all errors are swallowed.
 */
export function saveIssuedPdf(refNo: string | null | undefined, blob: Blob | null | undefined): void {
  const ref = String(refNo || "").trim();
  if (!ref || !blob || /^(DRAFT|P0+1)$/i.test(ref)) return;
  void (async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user?.id) return;
      const path = `${ref.replace(/[^A-Za-z0-9_.-]+/g, "_")}.pdf`;
      await supabase.storage.from("issued-pdfs").upload(path, blob, { contentType: "application/pdf", upsert: true });
    } catch { /* bucket not installed yet - ignore */ }
  })();
}

export function issuedPdfPath(refNo: string): string {
  return `${String(refNo).trim().replace(/[^A-Za-z0-9_.-]+/g, "_")}.pdf`;
}
