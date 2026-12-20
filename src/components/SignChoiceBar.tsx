"use client";
import { useEffect, useState } from "react";
import type { SignChoice, SignMode } from "@/lib/useSignChoice";

/** The "✍️ SIGNATURE ON DOCUMENT" chooser. Screen only (class no-print). QR code is always included. */
export default function SignChoiceBar({ sc }: { sc: SignChoice }) {
  // is the server able to put a real digital signature into the PDF?
  const [signer, setSigner] = useState<"checking" | "on" | "off">("checking");
  useEffect(() => {
    let alive = true;
    fetch("/api/sign-pdf").then((r) => alive && setSigner(r.ok ? "on" : "off")).catch(() => alive && setSigner("off"));
    return () => { alive = false; };
  }, []);
  return (
    <div className="no-print print:hidden border border-black bg-yellow-50 p-2 my-2 flex flex-wrap items-center gap-2 text-[11px] font-bold">
      <span>✍️ SIGNATURE ON DOCUMENT:</span>
      <select value={sc.mode} onChange={(e) => sc.setMode(e.target.value as SignMode)} className="border border-black bg-white px-2 py-1 text-[11px] font-bold cursor-pointer">
        <option value="DIGITAL">DIGITAL SIGN (ER. JAYANT TOMAR)</option>
        <option value="OWN">MY OWN SIGNATURE (UPLOAD)</option>
        <option value="MANUAL">MANUAL SIGN (SIGN BY HAND AFTER PRINT)</option>
        <option value="NONE">NO SIGNATURE (QR ONLY)</option>
      </select>
      {sc.mode === "OWN" && (
        <>
          <label className="bg-blue-600 text-white px-2 py-1 rounded cursor-pointer">
            {sc.img ? "🔄 CHANGE IMAGE" : "📁 UPLOAD SIGNATURE"}
            <input type="file" accept="image/*" className="hidden" onChange={(e) => { sc.upload(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          {sc.img && <button type="button" onClick={() => sc.setImg(null)} className="bg-red-600 text-white px-2 py-1 rounded cursor-pointer">✕ REMOVE</button>}
        </>
      )}
      {(sc.mode === "OWN" || sc.mode === "MANUAL") && (
        <>
          <input value={sc.name} onChange={(e) => sc.setName(e.target.value)} placeholder="SIGNER NAME" className="border border-black bg-white px-2 py-1 text-[11px] w-40" />
          <input value={sc.reg} onChange={(e) => sc.setReg(e.target.value)} placeholder="REG. NO. / DESIGNATION (OPTIONAL)" className="border border-black bg-white px-2 py-1 text-[11px] w-56 max-w-full" />
        </>
      )}
      {signer === "on" && (
        <a href="/api/sign-pdf?format=cer" className="bg-emerald-700 text-white px-2 py-1 rounded no-underline" title="Install once in Adobe Reader: Edit > Preferences > Signatures > Identities & Trusted Certificates > Trusted Certificates > Import. Then every PDF shows 'Signed and all signatures are valid'.">
          🔐 PDF DIGITALLY SIGNED · DOWNLOAD CERTIFICATE (.cer)
        </a>
      )}
      {signer === "off" && <span className="bg-red-600 text-white px-2 py-1 rounded">⚠ PDF digital signature NOT active on this server (PDF_SIGN_KEY_PEM / PDF_SIGN_CERT_PEM missing)</span>}
      <span className="font-normal text-gray-600">QR code (verification) is always printed. Choice is remembered.</span>
    </div>
  );
}
