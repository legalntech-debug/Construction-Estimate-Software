import { supabase } from "@/lib/supabase";

/**
 * Position of the digital-signature box on the A4-landscape sheet (fractions of the page, from top-left).
 * It sits over the signature picture in the bottom of the right-hand sidebar. Clicking it in
 * Adobe Reader opens the signature panel / certificate.
 */
export const SIGN_RECT = { x: 250 / 297, y: 151 / 210, w: 36 / 297, h: 15 / 210 };

export type SignResult =
  | { ok: true; blob: Blob }
  | { ok: false; reason: "not_configured" | "failed"; detail?: string };

/** Sends the finished PDF to /api/sign-pdf and returns the digitally signed PDF. */
export async function signPdfOnServer(pdf: Blob, refNo: string): Promise<SignResult> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return { ok: false, reason: "failed", detail: "no session" };
    const res = await fetch("/api/sign-pdf", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "x-ref-no": refNo,
        "x-sign-rect": JSON.stringify(SIGN_RECT),
        "Content-Type": "application/pdf",
      },
      body: pdf,
    });
    if (res.status === 501) return { ok: false, reason: "not_configured" };
    if (!res.ok) {
      let detail = "";
      try { detail = (await res.json())?.detail || (await res.json())?.error || ""; } catch {}
      return { ok: false, reason: "failed", detail: `${res.status} ${detail}` };
    }
    return { ok: true, blob: new Blob([await res.arrayBuffer()], { type: "application/pdf" }) };
  } catch (e: any) {
    return { ok: false, reason: "failed", detail: String(e?.message || e) };
  }
}
