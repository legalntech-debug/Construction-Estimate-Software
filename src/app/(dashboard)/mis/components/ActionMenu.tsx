'use client';

// src/app/(dashboard)/mis/components/ActionMenu.tsx
import { useEffect, useRef, useState } from 'react';

interface ActionMenuProps {
  rec: any;
  activeMenuId: string | null;
  setActiveMenuId: (id: string | null) => void;
  handleReopen: (record: any) => void;
  handleArchive: (id: string) => void;
  asCell?: boolean;
}

export default function ActionMenu({
  rec,
  activeMenuId,
  setActiveMenuId,
  handleReopen,
  handleArchive,
  asCell = true,
}: ActionMenuProps) {
  // uid (table:id) use hota hai taaki 2 tables ki same id takraye nahi
  const menuKey: string = rec.uid ?? rec.id;
  const isOpen = activeMenuId === menuKey;

  const btnRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number }>({ left: 0 });

  // Table ab apne andar scroll hota hai (overflow), isliye menu `fixed` hai — warna last rows me kat jata tha
  const openMenu = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) {
      const openUp = window.innerHeight - r.bottom < 110;
      setPos(
        openUp
          ? { bottom: window.innerHeight - r.top + 4, left: r.left + r.width / 2 }
          : { top: r.bottom + 4, left: r.left + r.width / 2 }
      );
    }
    setActiveMenuId(menuKey);
  };

  useEffect(() => {
    if (!isOpen) return;
    const close = () => setActiveMenuId(null);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true); // table scroll par bhi band
    document.addEventListener('click', close);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
      document.removeEventListener('click', close);
    };
  }, [isOpen, setActiveMenuId]);

  const menuContent = (
    <div className="relative inline-block text-center">
      <button
        ref={btnRef}
        onClick={(e) => {
          e.stopPropagation();
          if (isOpen) setActiveMenuId(null);
          else openMenu();
        }}
        className="bg-blue-50 text-blue-700 hover:bg-blue-100 px-3 py-1 rounded font-black text-[10px] uppercase transition-all border border-blue-200"
      >
        {isOpen ? "CLOSE" : "ACTION"}
      </button>

      {isOpen && (
        <div
          style={{ position: 'fixed', top: pos.top, bottom: pos.bottom, left: pos.left, transform: 'translateX(-50%)' }}
          className="w-36 bg-white border border-slate-300 shadow-2xl rounded-lg z-[9999] text-[10px] overflow-hidden"
        >
          <button
            onClick={() => {
              setActiveMenuId(null);
              handleReopen(rec);
            }}
            className="w-full text-left p-2.5 hover:bg-slate-100 uppercase text-slate-700 font-bold border-b border-slate-100 flex items-center gap-2"
          >
            REOPEN CASE
          </button>
          <button
            onClick={() => {
              setActiveMenuId(null);
              handleArchive(menuKey);
            }}
            className="w-full text-left p-2.5 hover:bg-red-50 uppercase text-red-600 font-bold flex items-center gap-2"
          >
            DELETE CASE
          </button>
        </div>
      )}
    </div>
  );

  if (!asCell) {
    return menuContent;
  }

  return (
    <td className="px-2 py-1.5 text-center relative overflow-visible">
      {menuContent}
    </td>
  );
}
