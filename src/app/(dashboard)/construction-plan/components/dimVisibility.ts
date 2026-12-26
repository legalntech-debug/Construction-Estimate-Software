import { useSyncExternalStore } from "react";

/** v8: dimensions (plan / elevation / section ki dimension lines + room sizes) show / hide. localStorage me yaad rehta hai. */
const KEY = "cp_show_dimensions";
const listeners = new Set<() => void>();
let current = true;
try { if (typeof window !== "undefined" && window.localStorage.getItem(KEY) === "0") current = false; } catch { /* storage blocked */ }

export const getDimsVisible = (): boolean => current;
export const setDimsVisible = (v: boolean) => {
  current = v;
  try { window.localStorage.setItem(KEY, v ? "1" : "0"); } catch { /* ignore */ }
  listeners.forEach((l) => l());
};
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) { current = e.newValue !== "0"; cb(); } };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => { listeners.delete(cb); if (typeof window !== "undefined") window.removeEventListener("storage", onStorage); };
};
export function useDimsVisible(): boolean {
  return useSyncExternalStore(subscribe, getDimsVisible, () => true);
}
