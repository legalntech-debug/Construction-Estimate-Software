import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { identityFromEnv, signPdf } from "@/lib/pdfSign";

// node:crypto + private key → must run on the Node.js runtime
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST  /api/sign-pdf     body = the (unsigned) PDF bytes
 *   headers: Authorization: Bearer <supabase access token>, x-ref-no, x-sign-rect (JSON {x,y,w,h} page fractions)
 *   → the same PDF with a real digital signature (adbe.pkcs7.detached) appended.
 *   Only a PAID case of the logged-in user can be signed (same rule as print / download).
 *
 * GET   /api/sign-pdf             → certificate details (JSON)
 * GET   /api/sign-pdf?format=cer  → the public certificate (.cer) — install it once as a
 *                                    "trusted certificate" in Adobe Reader to get the green tick.
 */

function certInfo() {
  const id = identityFromEnv();
  if (!id) return null;
  const pem = id.certPem;
  const x = new crypto.X509Certificate(pem);
  return {
    pem,
    der: x.raw,
    subject: x.subject.replace(/\n/g, ", "),
    issuer: x.issuer.replace(/\n/g, ", "),
    selfSigned: x.subject === x.issuer,
    validFrom: x.validFrom,
    validTo: x.validTo,
    sha256Fingerprint: x.fingerprint256,
  };
}

export async function GET(req: Request) {
  const info = certInfo();
  if (!info) return NextResponse.json({ configured: false }, { status: 501 });
  const url = new URL(req.url);
  if (url.searchParams.get("format") === "cer") {
    return new NextResponse(new Uint8Array(info.der), {
      headers: {
        "Content-Type": "application/x-x509-ca-cert",
        "Content-Disposition": 'attachment; filename="LNT-Consultant-Signing-Certificate.cer"',
      },
    });
  }
  const { pem: _pem, der: _der, ...safe } = info;
  return NextResponse.json({ configured: true, ...safe });
}

export async function POST(req: Request) {
  try {
    const identity = identityFromEnv();
    if (!identity) {
      return NextResponse.json({ error: "not_configured" }, { status: 501 });
    }

    // ── who is asking, and is this case paid? ──
    const auth = req.headers.get("authorization") || "";
    const refNo = req.headers.get("x-ref-no") || "";
    if (!auth.startsWith("Bearer ") || !refNo || refNo === "DRAFT") {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: u, error: uErr } = await sb.auth.getUser(auth.slice(7));
    if (uErr || !u?.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

    // The case may live in "estimates" (all estimate types), "service_records" (plans, maps, deeds ...) or "mis_records".
    const isPaid = (r: any) =>
      !!r &&
      (r.payment_status === "paid" || r.status === "paid" ||
        r.platform_payment_status === "paid" || r.platform_payment_status === "admin_bypass");
    let paid = false;
    for (const t of ["service_records", "estimates", "mis_records"]) {
      const { data: rec, error: rErr } = await sb.from(t).select("*").eq("ref_no", refNo).maybeSingle();
      if (!rErr && isPaid(rec)) { paid = true; break; }
    }
    if (!paid) return NextResponse.json({ error: "not_paid" }, { status: 402 });

    // ── sign ──
    const pdf = Buffer.from(await req.arrayBuffer());
    if (pdf.length < 100 || pdf.subarray(0, 5).toString("latin1") !== "%PDF-") {
      return NextResponse.json({ error: "bad_pdf" }, { status: 400 });
    }
    let rect: { x: number; y: number; w: number; h: number } | undefined;
    try {
      const r = JSON.parse(req.headers.get("x-sign-rect") || "null");
      if (r && [r.x, r.y, r.w, r.h].every((n: any) => typeof n === "number" && n >= 0 && n <= 1)) rect = r;
    } catch {}

    const signed = signPdf(pdf, identity, {
      rect,
      reason: `${(req.headers.get("x-sign-reason") || "Document approved").replace(/[^\w\-\/. ]/g, "").slice(0, 60)} - Ref ${refNo.replace(/[^\w\-\/. ]/g, "")}`,
      location: process.env.PDF_SIGN_LOCATION || "Indore, Madhya Pradesh, India",
      contactInfo: process.env.PDF_SIGN_CONTACT || undefined,
      name: process.env.PDF_SIGN_NAME || undefined,
    });
    return new NextResponse(new Uint8Array(signed), {
      status: 200,
      headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store" },
    });
  } catch (e: any) {
    console.error("[SIGN-PDF]", e);
    return NextResponse.json({ error: "sign_failed", detail: String(e?.message || e) }, { status: 500 });
  }
}
