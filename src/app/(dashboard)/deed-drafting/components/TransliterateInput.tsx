'use client';

import React, { useRef, useState, useEffect, useLayoutEffect, useCallback } from "react";
import {
  transliterateSegment,
  splitForConversion,
  isIndianLang,
  ConversionMode,
} from "../utils/transliterate";

interface TransliterateInputProps {
  name: string;
  value: string;
  onChange: (e: React.ChangeEvent<any>) => void;
  outputLanguage: string;
  placeholder?: string;
  className?: string;
  type?: "input" | "textarea";
  rows?: number;
  required?: boolean;
  uppercase?: boolean;
}

// Typing rukne ke itne ms baad current (adhura) word bhi convert hota hai.
// Itna lamba rakha hai ki beech word ke chhote pause me adhura word convert na ho.
const IDLE_CONVERT_MS = 1100;

const isLetterOrApostrophe = (ch: string) => /[A-Za-z'’]/.test(ch);

/**
 * English me type karo -> Hindi / Marathi / Gujarati me aata hai (Google Input Tools jaisa):
 *  - SPACE / comma / . / - / Enter jaise separator dabate hi pichhla poora word convert hota hai
 *  - typing 1 sec rukne par current word bhi convert hota hai
 *  - field se bahar jaane (blur) par bacha hua sab convert hota hai
 * Typing ke dauran cursor wahin rehta hai aur naye type kiye akshar kabhi overwrite nahi hote.
 */
export default function TransliterateInput({
  name,
  value,
  onChange,
  outputLanguage,
  placeholder,
  className = "",
  type = "input",
  rows = 2,
  required = false,
  uppercase = false,
}: TransliterateInputProps) {
  const [localValue, setLocalValue] = useState(value || "");
  const [isConverting, setIsConverting] = useState(false);

  const elRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const valueRef = useRef<string>(value || ""); // screen par jo abhi dikh raha hai (sync)
  const lastCommittedRef = useRef<string>(value || ""); // jo parent ko bheja
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const langRef = useRef(outputLanguage);
  langRef.current = outputLanguage;

  const shouldTransliterate = isIndianLang(outputLanguage);

  // Parent se bahar se value badle (draft reopen / clear form) to sync karo
  useEffect(() => {
    const incoming = value || "";
    if (incoming !== lastCommittedRef.current) {
      lastCommittedRef.current = incoming;
      valueRef.current = incoming;
      setLocalValue(incoming);
    }
  }, [value]);

  // Conversion ke baad cursor ko sahi jagah wapas rakho (React re-render ke turant baad)
  useLayoutEffect(() => {
    const el = elRef.current;
    if (el && pendingCaret.current !== null && document.activeElement === el) {
      try {
        el.setSelectionRange(pendingCaret.current, pendingCaret.current);
      } catch {}
    }
    pendingCaret.current = null;
  }, [localValue]);

  useEffect(() => {
    return () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
    };
  }, []);

  const commit = useCallback(
    (next: string) => {
      valueRef.current = next;
      lastCommittedRef.current = next;
      setLocalValue(next);
      onChange({ target: { name, value: next } } as any);
    },
    [name, onChange]
  );

  const runConversion = useCallback(
    async (mode: ConversionMode) => {
      if (!isIndianLang(langRef.current)) return;
      const el = elRef.current;
      const snapshot = valueRef.current;
      if (!/[A-Za-z]/.test(snapshot)) return;

      const caret = el?.selectionStart ?? snapshot.length;
      const { head } = splitForConversion(snapshot, caret, mode);
      if (!/[A-Za-z]/.test(head)) return;

      setIsConverting(true);
      try {
        const converted = await transliterateSegment(head, langRef.current);
        if (converted === head) return;

        // Network ke dauran user ne aur type kiya ho to uska text safe rakho:
        // sirf `head` ko badlo, baaki (naya type kiya hua) jaisa hai waisa rakho.
        const current = valueRef.current;
        if (!current.startsWith(head)) return; // user ne pichhla text edit kar diya — agla pass sambhal lega

        const next = converted + current.slice(head.length);

        if (el && document.activeElement === el) {
          const live = el.selectionStart ?? current.length;
          pendingCaret.current =
            live >= head.length ? live + (converted.length - head.length) : live;
        }
        commit(next);
      } finally {
        setIsConverting(false);
      }
    },
    [commit]
  );

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const raw = e.target.value;
    valueRef.current = raw;
    lastCommittedRef.current = raw;
    setLocalValue(raw);
    onChange({ target: { name, value: raw } } as any);

    if (idleTimer.current) clearTimeout(idleTimer.current);
    if (!shouldTransliterate || !/[A-Za-z]/.test(raw)) return;

    const native = e.nativeEvent as InputEvent;
    // Hindi IME / Windows Hindi keyboard se type ho raha ho to chhedo mat
    if (native?.isComposing) return;

    const inputType = native?.inputType || "";
    const isDelete = inputType.startsWith("delete");
    const caret = e.target.selectionStart ?? raw.length;
    const justTyped = raw[caret - 1] || "";

    // Separator (space, comma, ., -, /, Enter) abhi type hua => pichhla poora word turant convert
    if (!isDelete && justTyped && !isLetterOrApostrophe(justTyped)) {
      runConversion("completed");
    }

    // Typing ruk jaye to current word bhi convert
    idleTimer.current = setTimeout(() => runConversion("active"), IDLE_CONVERT_MS);
  };

  const handleBlur = () => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    runConversion("all");
  };

  const sharedProps = {
    name,
    value: localValue ?? "",
    onChange: handleChange,
    onBlur: handleBlur,
    placeholder,
    required,
    autoComplete: "off",
    spellCheck: false,
    ref: elRef as any,
    className: `${className} ${uppercase ? "uppercase" : ""} ${isConverting ? "opacity-90" : ""}`,
  };

  return type === "textarea" ? (
    <textarea {...sharedProps} rows={rows} />
  ) : (
    <input type="text" {...sharedProps} />
  );
}
