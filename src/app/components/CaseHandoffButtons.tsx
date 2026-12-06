'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ESTIMATE_TARGETS, handoffFromEstimate, handoffFromPlan, openEstimateWith, openPlanWith, type EstimateTargetKey,
} from '@/lib/caseHandoff';

/** Plan preview -> "Make Estimate": pick the estimate type, its input page opens with the plan's details filled. */
export function MakeEstimateButton({ planData, compact = false }: { planData: any; compact?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | TouchEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('touchstart', close); };
  }, [open]);

  const go = (k: EstimateTargetKey) => {
    const data = handoffFromPlan(planData);
    if (Object.keys(data.floors).length === 0 && !data.plot_area) {
      if (!window.confirm('No floor sizes were found in this plan. Open the estimate form with only the names and address?')) return;
    }
    setOpen(false);
    router.push(openEstimateWith(k, data));
  };

  return (
    <div ref={boxRef} className="relative inline-block print:hidden no-print">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`${compact ? 'px-2 py-1 text-[10px]' : 'px-4 py-1.5 text-xs'} font-bold rounded text-white bg-teal-600 hover:bg-teal-700 cursor-pointer`}
        aria-haspopup="menu" aria-expanded={open}
      >
        📊 MAKE ESTIMATE ▾
      </button>
      {open && (
        <div role="menu" className="absolute left-0 mt-1 z-50 min-w-[220px] bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden">
          <div className="px-3 py-1.5 text-[10px] font-bold uppercase text-slate-500 bg-slate-50 border-b">Estimate type</div>
          {(Object.keys(ESTIMATE_TARGETS) as EstimateTargetKey[]).map((k) => (
            <button key={k} role="menuitem" type="button" onClick={() => go(k)}
              className="block w-full text-left px-3 py-2.5 text-xs font-bold uppercase text-slate-800 hover:bg-teal-50 border-b last:border-b-0 cursor-pointer">
              {ESTIMATE_TARGETS[k].label}
            </button>
          ))}
          <div className="px-3 py-1.5 text-[10px] text-slate-500 bg-slate-50">Only the rate is left to fill.</div>
        </div>
      )}
    </div>
  );
}

/** Estimate preview -> "Make Plan": the construction-plan input opens with the estimate's details filled. */
export function MakePlanButton({ estimate, className = '' }: { estimate: any; className?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => router.push(openPlanWith(handoffFromEstimate(estimate)))}
      className={className || 'bg-teal-600 text-white px-6 py-3 rounded-lg shadow-md hover:bg-teal-700 transition font-bold uppercase tracking-wide'}
    >
      📐 MAKE CONSTRUCTION PLAN
    </button>
  );
}
