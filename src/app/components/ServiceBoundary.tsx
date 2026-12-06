'use client';

/** Shared UI for per-service loading / error boundaries. A crash inside one service stays inside that service. */
export function ServiceLoading({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-center min-h-[50vh] w-full" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-3 text-slate-500 text-sm">
        <span className="h-8 w-8 rounded-full border-4 border-slate-200 border-t-slate-600 animate-spin" />
        <span>{label} loading...</span>
      </div>
    </div>
  );
}

export function ServiceError({ label, reset }: { label: string; reset: () => void }) {
  return (
    <div className="flex items-center justify-center min-h-[50vh] w-full p-4">
      <div className="max-w-sm w-full text-center border border-red-200 bg-red-50 rounded-xl p-5 space-y-3">
        <div className="font-bold text-red-700">{label} could not be displayed</div>
        <p className="text-xs text-slate-600">Other services are not affected. Your saved data is safe.</p>
        <button onClick={reset} className="px-4 py-2 rounded bg-slate-800 text-white text-sm font-bold">Try again</button>
      </div>
    </div>
  );
}
