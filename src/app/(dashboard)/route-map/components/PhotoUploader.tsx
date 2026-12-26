"use client";
// Step "PHOTOS": up to two site photos (printed beside the satellite view) and the optional khasra / cadastral image
// (printed on the location plan). The pictures are kept for this browser tab only (sessionStorage) because of their
// size; the final view reads them from there.
import { useEffect, useState } from "react";
import { INSET_STORAGE_KEY, MAX_PHOTOS, PHOTOS_STORAGE_KEY } from "../../route-map-preview/engine/constants";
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
}

export default function PhotoUploader({ onInsetChange }: PhotoUploaderProps) {
  const [photos, setPhotos] = useState<string[]>([]);
  const [inset, setInset] = useState<string | null>(null);

  useEffect(() => {
    try {
      const savedPhotos = sessionStorage.getItem(PHOTOS_STORAGE_KEY);
      if (savedPhotos) setPhotos(JSON.parse(savedPhotos));
      const savedInset = sessionStorage.getItem(INSET_STORAGE_KEY);
      setInset(savedInset);
      onInsetChange?.(savedInset);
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
