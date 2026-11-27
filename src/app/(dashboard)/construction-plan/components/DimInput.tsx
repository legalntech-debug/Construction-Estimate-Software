"use client";

import React from "react";

/**
 * v33: smooth dimension input - type karte waqt text jaisa hi rehta hai ("20.", blank, backspace),
 * number sirf valid hone par commit hota hai. Focus par poora select hota hai.
 */
export default function DimInput({ value, onCommit, className, ariaLabel, placeholder }: {
  value: number | undefined;
  onCommit: (v: number) => void;
  className?: string;
  ariaLabel?: string;
  placeholder?: string;
}) {
  const show = (v: number | undefined) => (v && Number(v) !== 0 ? String(Number(v)) : "");
  const [txt, setTxt] = React.useState<string>(show(value));
  const focused = React.useRef(false);
  React.useEffect(() => { if (!focused.current) setTxt(show(value)); }, [value]);
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      value={txt}
      placeholder={placeholder ?? "0"}
      onFocus={(e) => { focused.current = true; e.target.select(); }}
      onBlur={() => { focused.current = false; setTxt(show(value)); }}
      onChange={(e) => {
        const t = e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
        setTxt(t);
        const v = parseFloat(t);
        onCommit(Number.isFinite(v) ? v : 0);
      }}
      className={className}
    />
  );
}
