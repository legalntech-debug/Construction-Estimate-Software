"use client";
// Step "PHOTOS": up to two site photos (printed beside the satellite view) and the optional khasra / cadastral image
// (printed on the location plan). The pictures are kept for this browser tab only (sessionStorage) because of their
// size; the final view reads them from there.
import { useEffect, useState } from "react";
import { INSET_STORAGE_KEY, MAX_PHOTOS, PHOTOS_STORAGE_KEY, SATELLITE_PICTURE_STORAGE_KEY } from "../../route-map-preview/engine/constants";
import { compressImageFile } from "../../route-map-preview/engine/helpers";

const btn = "border border-black px-3 py-2 min-h-[40px] font-bold uppercase text-xs sm:text-sm bg-white hover:bg-gray-100 cursor-pointer";

const store = (key: string, value: string | null) => {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // Storage quota exceeded: the picture still works until the page is closed
  }
};

interface PhotoUploaderProps {
  // Called with the khasra image whenever it changes (the editor shows it on the location plan, like the sheet does)
  onInsetChange?: (image: string | null) => void;
  // Called with the picture that the user supplies for the satellite view
  onSatelliteChange?: (image: string | null) => void;
}

export default function PhotoUploader({ onInsetChange, onSatelliteChange }: PhotoUploaderProps) {
  const [photos, setPhotos] = useState<string[]>([]);
  const [satellite, setSatellite] = useState<string | null>(null);
  const [inset, setInset] = useState<string | null>(null);

  useEffect(() => {
    try {
      const savedPhotos = sessionStorage.getItem(PHOTOS_STORAGE_KEY);
      if (savedPhotos) setPhotos(JSON.parse(savedPhotos));
      const savedInset = sessionStorage.getItem(INSET_STORAGE_KEY);
      setInset(savedInset);
      onInsetChange?.(savedInset);
      const savedSatellite = sessionStorage.getItem(SATELLITE_PICTURE_STORAGE_KEY);
      setSatellite(savedSatellite);
      onSatelliteChange?.(savedSatellite);
    } catch {}
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const addPhoto = async (file?: File) => {
    if (!file || photos.length >= MAX_PHOTOS) return;
    try {
      const next = [...photos, await compressImageFile(file, 1000)];
      setPhotos(next);
      store(PHOTOS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      alert("Could not read the selected photo. Please try another file.");
    }
  };

  const removePhoto = (index: number) => {
    const next = photos.filter((_, i) => i !== index);
    setPhotos(next);
    store(PHOTOS_STORAGE_KEY, next.length ? JSON.stringify(next) : null);
  };

  const setKhasra = async (file?: File) => {
    if (!file) return;
    try {
      const url = await compressImageFile(file);
      setInset(url);
      store(INSET_STORAGE_KEY, url);
      onInsetChange?.(url);
    } catch {
      alert("Could not read the selected image. Please try another file.");
    }
  };

  // Ctrl+V pastes a screenshot from the clipboard as the satellite picture (Win+Shift+S, select the map, Ctrl+V)
  const pasteScreenshot = async () => {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) {
          const blob = await item.getType(type);
          await setSatellitePicture(new File([blob], "screenshot.png", { type }));
          return;
        }
      }
      alert("There is no picture in the clipboard. Take a screenshot first (Win+Shift+S).");
    } catch {
      alert("The browser did not allow reading the clipboard. Press Ctrl+V on this page instead.");
    }
  };
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("input, textarea")) return;
      const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith("image/"));
      if (file) {
        e.preventDefault();
        setSatellitePicture(file);
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  });

  const setSatellitePicture = async (file?: File) => {
    if (!file) return;
    try {
      const url = await compressImageFile(file, 1800);
      setSatellite(url);
      store(SATELLITE_PICTURE_STORAGE_KEY, url);
      onSatelliteChange?.(url);
    } catch {
      alert("Could not read the selected picture. Please try another file.");
    }
  };

  return (
    <section className="mt-4 border border-black overflow-hidden normal-case">
      <div className="bg-[#1e293b] text-white py-2.5 px-2 font-bold uppercase tracking-wider text-center text-sm sm:text-lg">
        PHOTOS (OPTIONAL)
      </div>
      <div className="p-3 space-y-3">
        <div className="space-y-2">
          <div className="font-bold uppercase text-xs sm:text-sm">SITE PHOTOS (PRINTED BESIDE THE SATELLITE VIEW, UP TO {MAX_PHOTOS})</div>
          <div className="flex flex-wrap items-center gap-3">
            {photos.map((src, i) => (
              <div key={i} className="relative border border-black">
                <img src={src} alt={`Site photo ${i + 1}`} className="h-24 w-auto block" />
                <button onClick={() => removePhoto(i)} className="absolute top-0 right-0 bg-white border border-black px-2 font-bold" title="Remove photo">✕</button>
              </div>
            ))}
            {photos.length < MAX_PHOTOS && (
              <label className={btn}>
                📷 ADD PHOTO ({photos.length}/{MAX_PHOTOS})
                <input type="file" accept="image/*" className="hidden" onChange={(e) => { addPhoto(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
            )}
          </div>
        </div>

        <div className="space-y-2 border-t border-black pt-3">
          <div className="font-bold uppercase text-xs sm:text-sm">SATELLITE PICTURE (REPLACES THE AUTOMATIC SATELLITE VIEW)</div>
          <div className="text-[11px] sm:text-xs text-gray-600">For the newest picture: open Google Maps in satellite view (🌍 button in the satellite step), take a screenshot of the map only (Win+Shift+S) and paste it here with Ctrl+V.</div>
          <div className="flex flex-wrap items-center gap-3">
            {satellite && (
              <div className="relative border border-black">
                <img src={satellite} alt="Satellite picture" className="h-24 w-auto block" />
                <button onClick={() => { setSatellite(null); store(SATELLITE_PICTURE_STORAGE_KEY, null); onSatelliteChange?.(null); }} className="absolute top-0 right-0 bg-white border border-black px-2 font-bold" title="Remove picture">✕</button>
              </div>
            )}
            <label className={btn}>
              🛰 {satellite ? "REPLACE PICTURE" : "ADD SATELLITE PICTURE"}
              <input type="file" accept="image/*" className="hidden" onChange={(e) => { setSatellitePicture(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            <button onClick={pasteScreenshot} className={btn}>📋 PASTE SCREENSHOT (CTRL+V)</button>
          </div>
        </div>

        <div className="space-y-2 border-t border-black pt-3">
          <div className="font-bold uppercase text-xs sm:text-sm">KHASRA / CADASTRAL MAP IMAGE (PRINTED ON THE LOCATION PLAN)</div>
          <div className="flex flex-wrap items-center gap-3">
            {inset && (
              <div className="relative border border-black">
                <img src={inset} alt="Khasra map" className="h-24 w-auto block" />
                <button onClick={() => { setInset(null); store(INSET_STORAGE_KEY, null); onInsetChange?.(null); }} className="absolute top-0 right-0 bg-white border border-black px-2 font-bold" title="Remove image">✕</button>
              </div>
            )}
            <label className={btn}>
              📎 {inset ? "REPLACE IMAGE" : "ADD IMAGE"}
              <input type="file" accept="image/*" className="hidden" onChange={(e) => { setKhasra(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
          </div>
        </div>
      </div>
    </section>
  );
}
