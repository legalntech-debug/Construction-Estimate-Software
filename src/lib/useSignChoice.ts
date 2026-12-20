"use client";
import { useEffect, useState } from "react";

export type SignMode = "DIGITAL" | "OWN" | "MANUAL" | "NONE";
const MODES: SignMode[] = ["DIGITAL", "OWN", "MANUAL", "NONE"];

/**
 * Signature choice shared by all services (same options as the subdivision plan):
 *  DIGITAL = Er. Jayant Tomar's signature + "digitally verified" box (default; the PDF is also digitally signed)
 *  OWN     = signature image uploaded by the user, with own name / reg. no.
 *  MANUAL  = empty line to sign by hand on the printout
 *  NONE    = no signature, QR only
 * The QR code is ALWAYS printed (verification page), whatever is chosen. The choice is remembered per browser.
 */
export function useSignChoice(storageKey: string) {
  const [mode, setModeState] = useState<SignMode>("DIGITAL");
  const [name, setNameState] = useState("");
  const [reg, setRegState] = useState("");
  const [img, setImgState] = useState<string | null>(null);

  const k = (s: string) => `${storageKey}Sign${s}`;
  useEffect(() => {
    try {
      const m = localStorage.getItem(k("Mode")) as SignMode | null;
      if (m && MODES.includes(m)) setModeState(m);
      setNameState(localStorage.getItem(k("Name")) || "");
      setRegState(localStorage.getItem(k("Reg")) || "");
      setImgState(localStorage.getItem(k("Img")));
    } catch { /* storage unavailable */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const save = (key: string, v: string | null) => {
    try { if (v) localStorage.setItem(k(key), v); else localStorage.removeItem(k(key)); } catch { /* ignore */ }
  };
  const setMode = (m: SignMode) => { setModeState(m); save("Mode", m); };
  const setName = (v: string) => { setNameState(v); save("Name", v); };
  const setReg = (v: string) => { setRegState(v); save("Reg", v); };
  const setImg = (v: string | null) => { setImgState(v); save("Img", v); };

  const upload = (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) { alert("Please choose an image (PNG / JPG) of your signature."); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const im = new Image();
      im.onload = () => {
        const sc = Math.min(1, 500 / im.width);
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(im.width * sc));
        c.height = Math.max(1, Math.round(im.height * sc));
        c.getContext("2d")?.drawImage(im, 0, 0, c.width, c.height);
        setImg(c.toDataURL("image/png"));
        setMode("OWN");
      };
      im.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  return { mode, setMode, name, setName, reg, setReg, img, setImg, upload };
}
export type SignChoice = ReturnType<typeof useSignChoice>;
