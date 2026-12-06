'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

type Row = {
  id: string; user_id: string; ref_no: string; case_type?: string; customer_name?: string; amount: number;
  case_created_at: string; reason: string; status: 'PENDING' | 'APPROVED' | 'REJECTED';
  admin_remark?: string | null; processed_at?: string | null; created_at: string;
  user_name?: string; user_code?: string; user_mobile?: string; case_snapshot?: Record<string, any> | null;
};

const clean = (e: any) => {
  const m = String(e?.message || 'Failed');
  const i = m.indexOf(':');
  return /^[A-Z_]{4,}$/.test(m.slice(0, i)) ? m.slice(i + 1).trim() : m;
};
const dt = (s?: string | null) => (s ? new Date(s).toLocaleString('en-IN') : '-');

export default function AdminCaseRefundsWidget({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [filter, setFilter] = useState<'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL'>('PENDING');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<Row | null>(null);
  const [remark, setRemark] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.from('case_refund_requests').select('*').order('created_at', { ascending: false }).limit(300);
    if (error) setErr(clean(error)); else { setRows((data as Row[]) || []); setErr(''); }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const act = async (action: 'APPROVE' | 'REJECT') => {
    if (!open || busy) return;
    if (action === 'REJECT' && remark.trim().length < 5) { setErr('Remark is required to reject (min 5 characters).'); return; }
    if (action === 'APPROVE' && !window.confirm(`Credit ₹${Number(open.amount).toFixed(2)} to ${open.user_name || 'user'}'s wallet?`)) return;
    setBusy(open.id); setErr('');
    const { error } = await supabase.rpc('process_case_refund', { p_id: open.id, p_action: action, p_remark: remark.trim() });
    setBusy(null);
    if (error) { setErr(clean(error)); await load(); return; }
    setOpen(null); setRemark('');
    await load();
    onChanged?.();
  };

  const shown = rows.filter(r => filter === 'ALL' || r.status === filter);
  const pill = (s: string) =>
    s === 'APPROVED' ? 'bg-emerald-100 text-emerald-700' : s === 'REJECTED' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        {(['PENDING', 'APPROVED', 'REJECTED', 'ALL'] as const).map(f => (
          <button key={f} onClick={() => setFilter(f)}
            className={`px-3 py-1 rounded text-xs font-bold border ${filter === f ? 'bg-slate-800 text-white' : 'bg-white'}`}>
            {f}{f === 'PENDING' ? ` (${rows.filter(r => r.status === 'PENDING').length})` : ''}
          </button>
        ))}
        <button onClick={() => void load()} className="px-3 py-1 rounded text-xs border ml-auto">Refresh</button>
      </div>
      {err && !open && <div className="bg-red-50 text-red-700 border border-red-200 rounded p-2 text-xs">{err}</div>}
      {loading ? <div className="text-sm text-slate-500">Loading...</div> : shown.length === 0 ? (
        <div className="text-sm text-slate-500 border rounded p-4">No requests.</div>
      ) : (
        <div className="overflow-x-auto border rounded">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-left">
              <tr><th className="p-2">Requested</th><th className="p-2">User</th><th className="p-2">Case</th><th className="p-2 text-right">Amount</th><th className="p-2">Status</th><th className="p-2" /></tr>
            </thead>
            <tbody>
              {shown.map(r => (
                <tr key={r.id} className="border-t">
                  <td className="p-2 whitespace-nowrap">{dt(r.created_at)}</td>
                  <td className="p-2">{r.user_name || '-'}<div className="text-slate-500">{r.user_code} {r.user_mobile}</div></td>
                  <td className="p-2">{r.ref_no}<div className="text-slate-500">{r.case_type} {r.customer_name}</div></td>
                  <td className="p-2 text-right font-bold">₹{Number(r.amount).toFixed(2)}</td>
                  <td className="p-2"><span className={`px-2 py-0.5 rounded font-bold ${pill(r.status)}`}>{r.status}</span></td>
                  <td className="p-2"><button className="underline font-bold" onClick={() => { setOpen(r); setRemark(r.admin_remark || ''); setErr(''); }}>{r.status === 'PENDING' ? 'Review' : 'View'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-3">
          <div className="bg-white rounded-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-4 space-y-3 text-sm">
            <div className="flex justify-between items-center">
              <h3 className="font-bold">Case refund — {open.ref_no}</h3>
              <button onClick={() => setOpen(null)} aria-label="Close">✕</button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div><b>User:</b> {open.user_name} ({open.user_code})</div>
              <div><b>Mobile:</b> {open.user_mobile || '-'}</div>
              <div><b>Case type:</b> {open.case_type || '-'}</div>
              <div><b>Customer:</b> {open.customer_name || '-'}</div>
              <div><b>Case created:</b> {dt(open.case_created_at)}</div>
              <div><b>Requested:</b> {dt(open.created_at)}</div>
              <div className="col-span-2"><b>Refund amount:</b> ₹{Number(open.amount).toFixed(2)}</div>
            </div>
            <div className="border rounded p-2 bg-slate-50 text-xs"><b>User reason:</b><div className="mt-1 whitespace-pre-wrap">{open.reason}</div></div>
            {open.case_snapshot && (
              <details className="text-xs"><summary className="cursor-pointer font-bold">Case details (saved copy)</summary>
                <pre className="bg-slate-50 border rounded p-2 mt-1 overflow-x-auto">{JSON.stringify(open.case_snapshot, null, 2)}</pre>
              </details>
            )}
            {open.status !== 'PENDING' ? (
              <div className="text-xs border rounded p-2"><b>{open.status}</b> on {dt(open.processed_at)}<div>{open.admin_remark}</div></div>
            ) : (
              <>
                <textarea value={remark} onChange={e => setRemark(e.target.value)} rows={3} maxLength={1000}
                  placeholder="Remark (required for reject, shown to the user)" className="w-full border rounded p-2" />
                {err && <div className="bg-red-50 text-red-700 border border-red-200 rounded p-2 text-xs">{err}</div>}
                <div className="flex gap-2">
                  <button disabled={!!busy} onClick={() => act('APPROVE')} className="flex-1 bg-emerald-600 text-white rounded py-2 font-bold disabled:opacity-60">Approve &amp; credit wallet</button>
                  <button disabled={!!busy} onClick={() => act('REJECT')} className="flex-1 bg-red-600 text-white rounded py-2 font-bold disabled:opacity-60">Reject</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
