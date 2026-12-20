"use client";
import type { SignChoice } from "@/lib/useSignChoice";

/** Signature part of the bottom block (the QR and the "verified" box are kept by the page; QR is always printed). */
export default function SignBlock({ sc }: { sc: SignChoice }) {
  const { mode, name, reg, img } = sc;
  return (
    <>
      {mode === "DIGITAL" && (
        <div className="flex justify-center items-center mt-3 mb-1">
          <img src="/signature-jayant-tomar.png" alt="Authorised Signatory" className="h-24 w-auto object-contain mix-blend-multiply" />
        </div>
      )}
      {mode === "OWN" && (
        <div className="flex flex-col items-center mt-1 mb-1">
          {img ? <img src={img} alt="Signature" className="h-24 max-w-full w-auto object-contain" />
               : <div className="h-24 w-full border border-dashed border-gray-400 flex items-center justify-center text-[9px] text-gray-400 font-bold">UPLOAD SIGNATURE</div>}
          {name && <p className="text-[10px] font-bold text-slate-700 mt-0.5 text-center break-words">{name.toUpperCase()}</p>}
          {reg && <p className="text-[9px] font-bold text-slate-600 leading-tight text-center break-words">{reg.toUpperCase()}</p>}
        </div>
      )}
      {mode === "MANUAL" && (
        <div className="flex flex-col items-center mt-1 mb-1">
          <div className="h-24 w-full border-b border-black" />
          {name && <p className="text-[10px] font-bold text-slate-700 mt-0.5 text-center break-words">{name.toUpperCase()}</p>}
          {reg && <p className="text-[9px] font-bold text-slate-600 leading-tight text-center break-words">{reg.toUpperCase()}</p>}
        </div>
      )}
      <div className="border-t border-black pt-2 mt-2 text-center">
        <p className="font-bold text-sm">{mode === "NONE" ? "SCAN QR TO VERIFY" : "AUTHORISED SIGNATORY"}</p>
      </div>
    </>
  );
}
