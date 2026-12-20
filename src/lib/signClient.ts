import { supabase } from "@/lib/supabase";

/** Where the (transparent) digital-signature box sits on PAGE 1, as fractions of the page from the top-left. */
export const SIGN_RECTS = {
  /** portrait A4 estimate / certificate: top-right corner of the letterhead */
  portrait: { x: 0.74, y: 0.012, w: 0.22, h: 0.05 },
  /** landscape A4 drawing sheet (construction plan): over the signature picture in the right panel */
  landscape: { x: 250 / 297, y: 151 / 210, w: 36 / 297, h: 15 / 210 },
} as const;

/**
 * Adds a REAL digital signature (adbe.pkcs7.detached) through /api/sign-pdf, so Adobe Reader / Edge show
 * "Signature valid" - and "Signature invalid / document changed" if somebody edits the PDF afterwards.
 * Never throws: if signing is not configured or fails, the unsigned PDF is returned (the document still works).
 */
export async function signPdfIfPossible(
  pdf: Blob,
  refNo: string | null | undefined,
  rect: { x: number; y: number; w: number; h: number },
  reason: string
): Promise<Blob> {
  try {
    const ref = String(refNo || "").trim();
    if (!ref || ref === "DRAFT") return pdf;
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return pdf;
    const res = await fetch("/api/sign-pdf", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "x-ref-no": ref,
        "x-sign-rect": JSON.stringify(rect),
        "x-sign-reason": reason,
        "Content-Type": "application/pdf",
      },
      body: pdf,
    });
    if (!res.ok) {
      let d = ""; try { d = JSON.stringify(await res.json()); } catch { /* ignore */ }
      console.warn("[sign-pdf] PDF not signed:", res.status, d);
      return pdf;
    }
    return new Blob([await res.arrayBuffer()], { type: "application/pdf" });
  } catch (e) {
    console.warn("[sign-pdf] PDF not signed:", e);
    return pdf;
  }
}
