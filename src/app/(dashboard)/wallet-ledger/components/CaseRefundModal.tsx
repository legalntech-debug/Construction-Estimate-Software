'use client';

import { useCallback, useEffect, useState } from 'react';
import { X, RotateCcw, Clock, CheckCircle2, XCircle, Loader2 } from 'lucide-react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  supabaseClient: any;
  onSuccess?: () => void;
}

interface Refundable {
  ref_no: string;
  source: 'estimates' | 'service_records';
  case_type?: string;
  customer_name?: string;
  amount: number;
  created_at: string;
  expires_at: string;
  request_status?: string | null;
}

interface MyRequest {
  id: string;
  ref_no: string;
  amount: number;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  admin_remark?: string | null;
  created_at: string;
  processed_at?: string | null;
}

const cleanError = (e: any): string => {
  const m = String(e?.message || 'Something went wrong');
  const i = m.indexOf(':');
  return /^[A-Z_]{4,}$/.test(m.slice(0, i)) ? m.slice(i + 1).trim() : m;
};

const hoursLeft = (iso: string) => {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return 'expired';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `${h}h ${m}m left`;
};

export default function CaseRefundModal({ isOpen, onClose, supabaseClient, onSuccess }: Props) {
  const [cases, setCases] = useState<Refundable[]>([]);
  const [requests, setRequests] = useState<MyRequest[]>([]);
  const [selected, setSelected] = useState<Refundable | null>(null);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [c, r] = await Promise.all([
        supabaseClient.rpc('list_refundable_cases'),
        supabaseClient.from('case_refund_requests')
          .select('id, ref_no, amount, reason, status, admin_remark, created_at, processed_at')
          .order('created_at', { ascending: false }).limit(30),
      ]);
      if (c.error) throw c.error;
      setCases(((c.data as Refundable[]) || []).filter(x => !x.request_status));
      setRequests((r.data as MyRequest[]) || []);
    } catch (e: any) {
      setError(cleanError(e));
    } finally {
      setLoading(false);
    }
  }, [supabaseClient]);

  useEffect(() => {
    if (isOpen) {
      setSelected(null); setReason(''); setDone('');
      load();
    }
  }, [isOpen, load]);

  if (!isOpen) return null;

  const submit = async () => {
    if (!selected || saving) return;
    if (reason.trim().length < 10) { setError('Please write the reason (at least 10 characters).'); return; }
    setSaving(true); setError('');
    try {
      const { error: err } = await supabaseClient.rpc('request_case_refund', {
        p_source: selected.source, p_ref_no: selected.ref_no, p_reason: reason.trim(),
      });
      if (err) throw err;
      setDone(`Refund request for ${selected.ref_no} sent to admin.`);
      setSelected(null); setReason('');
      await load();
      onSuccess?.();
    } catch (e: any) {
      setError(cleanError(e));
    } finally {
      setSaving(false);
    }
  };

  const badge = (s: string) =>
    s === 'APPROVED' ? <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded text-[11px] font-bold"><CheckCircle2 size={12} />Approved</span>
    : s === 'REJECTED' ? <span className="inline-flex items-center gap-1 text-red-700 bg-red-50 px-2 py-0.5 rounded text-[11px] font-bold"><XCircle size={12} />Rejected</span>
    : <span className="inline-flex items-center gap-1 text-amber-700 bg-amber-50 px-2 py-0.5 rounded text-[11px] font-bold"><Clock size={12} />Pending</span>;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-3">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-4 py-3 border-b sticky top-0 bg-white">
          <h3 className="font-bold text-slate-800 flex items-center gap-2"><RotateCcw size={18} /> Case Refund</h3>
          <button onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>

        <div className="p-4 space-y-4 text-sm">
          <p className="text-slate-600 text-xs">
            Wrong payment or your entered data is not showing? Select the case (created in the last 12 hours) and tell us the reason.
            After the admin approves, the amount is added to your wallet. Maximum 2 requests in 24 hours.
          </p>

          {error && <div className="bg-red-50 text-red-700 border border-red-200 rounded p-2 text-xs">{error}</div>}
          {done && <div className="bg-emerald-50 text-emerald-700 border border-emerald-200 rounded p-2 text-xs">{done}</div>}
          {loading && <div className="flex items-center gap-2 text-slate-500 text-xs"><Loader2 size={14} className="animate-spin" /> Loading...</div>}

          {!loading && (
            <div>
              <div className="font-semibold text-slate-700 mb-1">Cases eligible for refund</div>
              {cases.length === 0 ? (
                <div className="text-xs text-slate-500 border rounded p-3">No paid case created in the last 12 hours.</div>
              ) : (
                <div className="space-y-2">
                  {cases.map(c => (
                    <button key={c.ref_no} type="button" onClick={() => { setSelected(c); setError(''); setDone(''); }}
                      className={`w-full text-left border rounded p-2 ${selected?.ref_no === c.ref_no ? 'border-emerald-600 bg-emerald-50' : 'hover:bg-slate-50'}`}>
                      <div className="flex justify-between gap-2">
                        <span className="font-bold text-xs">{c.ref_no}</span>
                        <span className="font-bold text-xs">₹{Number(c.amount).toFixed(2)}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 flex justify-between gap-2">
                        <span>{c.case_type || 'Case'}{c.customer_name ? ` • ${c.customer_name}` : ''}</span>
                        <span>{hoursLeft(c.expires_at)}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {selected && (
            <div className="space-y-2">
              <div className="text-xs font-semibold">Refund for {selected.ref_no} — ₹{Number(selected.amount).toFixed(2)}</div>
              <textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={1000} rows={4}
                placeholder="Why do you need a refund? (min 10 characters)"
                className="w-full border rounded p-2 text-sm" />
              <button onClick={submit} disabled={saving}
                className="w-full bg-emerald-600 text-white rounded py-2 font-bold disabled:opacity-60">
                {saving ? 'Sending...' : 'Send refund request'}
              </button>
              <p className="text-[11px] text-slate-500">Once requested, this case is locked and cannot be edited or reopened. One request per case; a rejection is final.</p>
            </div>
          )}

          {requests.length > 0 && (
            <div>
              <div className="font-semibold text-slate-700 mb-1">My refund requests</div>
              <div className="space-y-2">
                {requests.map(r => (
                  <div key={r.id} className="border rounded p-2 text-xs">
                    <div className="flex justify-between items-center gap-2">
                      <span className="font-bold">{r.ref_no} • ₹{Number(r.amount).toFixed(2)}</span>{badge(r.status)}
                    </div>
                    <div className="text-slate-500 mt-1">{r.reason}</div>
                    {r.admin_remark && <div className="mt-1 text-slate-700"><b>Admin:</b> {r.admin_remark}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
