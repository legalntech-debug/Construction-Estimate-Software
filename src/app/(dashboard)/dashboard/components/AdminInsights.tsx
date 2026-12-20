'use client';

import { useMemo, useState } from 'react';
import { X, TrendingUp, TrendingDown, AlertTriangle, Users, Layers, Clock3 } from 'lucide-react';

const PAID = ['RECEIVED', 'PAID', 'COMPLETED'];
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const short = (n: number) =>
  n >= 10000000 ? `₹${(n / 10000000).toFixed(2)}Cr` : n >= 100000 ? `₹${(n / 100000).toFixed(2)}L` : n >= 1000 ? `₹${(n / 1000).toFixed(1)}K` : `₹${Math.round(n)}`;
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Admin-only analysis panel shown on the main dashboard (works on the rows the dashboard already loaded - no extra queries). */
export default function AdminInsights({ rows, isAdmin = false, onClose }: { rows: any[]; isAdmin?: boolean; onClose?: () => void }) {
  const open = true;

  const m = useMemo(() => {
    const now = new Date();
    const today = dayKey(now);
    const thisMonth = `${now.getFullYear()}-${now.getMonth()}`;
    const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonth = `${lm.getFullYear()}-${lm.getMonth()}`;

    let recToday = 0, recMonth = 0, recLast = 0, casesToday = 0, casesMonth = 0, casesLast = 0;
    let total = 0, received = 0, pending = 0, waived = 0, viaRzp = 0, viaWallet = 0, cntRzp = 0, cntWallet = 0;
    const aging = { a: 0, b: 0, c: 0, ac: 0, bc: 0, cc: 0 };
    const byDay: Record<string, number> = {};
    const byClient: Record<string, { v: number; n: number }> = {};
    const byRep: Record<string, { v: number; n: number }> = {};
    const byType: Record<string, { v: number; n: number }> = {};
    const users = new Set<string>();

    for (const r of rows) {
      const fee = Number(r.fee_standard || 0);
      const st = String(r.status || 'PENDING').toUpperCase();
      const d = new Date(r.created_date || r.created_at);
      const valid = !isNaN(d.getTime());
      const isPaid = PAID.includes(st);
      // Admin = platform revenue (what users paid us: Razorpay + wallet). User = income received from own clients.
      const amt = isAdmin ? Number(r.user_payment || 0) : (isPaid ? fee : 0);
      if (isAdmin && amt > 0) { if (r.razorpay_payment_id || r.payment_id) { viaRzp += amt; cntRzp++; } else { viaWallet += amt; cntWallet++; } }
      total += fee;
      if (isPaid) received += fee; else if (st === 'WAIVED') waived += fee; else pending += fee;
      if (r.user_id) users.add(String(r.user_id));

      const client = String(r.client_name || 'N/A').toUpperCase();
      const rep = String(r.representative || 'N/A').toUpperCase();
      const type = String(r.case_type || 'NEW CONSTRUCTION').toUpperCase();
      (byClient[client] ||= { v: 0, n: 0 }).v += fee; byClient[client].n++;
      (byRep[rep] ||= { v: 0, n: 0 }).v += fee; byRep[rep].n++;
      (byType[type] ||= { v: 0, n: 0 }).v += fee; byType[type].n++;

      if (!valid) continue;
      const k = dayKey(d);
      byDay[k] = (byDay[k] || 0) + 1;
      const mk = `${d.getFullYear()}-${d.getMonth()}`;
      if (k === today) { casesToday++; recToday += amt; }
      if (mk === thisMonth) { casesMonth++; recMonth += amt; }
      if (mk === lastMonth) { casesLast++; recLast += amt; }
      if (!isPaid && st !== 'WAIVED' && fee > 0) {
        const age = (now.getTime() - d.getTime()) / 86400000;
        if (age <= 7) { aging.a += fee; aging.ac++; } else if (age <= 30) { aging.b += fee; aging.bc++; } else { aging.c += fee; aging.cc++; }
      }
    }

    const days: { k: string; n: number }[] = [];
    for (let i = 29; i >= 0; i--) { const d = new Date(now); d.setDate(d.getDate() - i); days.push({ k: dayKey(d), n: byDay[dayKey(d)] || 0 }); }
    const top = (o: Record<string, { v: number; n: number }>) =>
      Object.entries(o).filter(([k]) => k !== 'N/A').sort((a, b) => b[1].v - a[1].v || b[1].n - a[1].n).slice(0, 5);

    return {
      recToday, recMonth, recLast, casesToday, casesMonth, casesLast, total, received, pending, waived, aging, days,
      collection: total - waived > 0 ? (received / (total - waived)) * 100 : 0,
      momChange: recLast > 0 ? ((recMonth - recLast) / recLast) * 100 : null as number | null,
      clients: top(byClient), reps: top(byRep), types: Object.entries(byType).sort((a, b) => b[1].n - a[1].n).slice(0, 6),
      users: users.size, viaRzp, viaWallet, cntRzp, cntWallet,
    };
  }, [rows, isAdmin]);

  const maxDay = Math.max(1, ...m.days.map((d) => d.n));
  const agingMax = Math.max(1, m.aging.a, m.aging.b, m.aging.c);
  const typeMax = Math.max(1, ...m.types.map((t) => t[1].n));
  const up = (m.momChange ?? 0) >= 0;

  const Tile = ({ label, value, sub, tone }: { label: string; value: string; sub?: React.ReactNode; tone: string }) => (
    <div className={`rounded-xl p-3 border ${tone}`}>
      <p className="text-[9px] font-black uppercase tracking-widest opacity-70">{label}</p>
      <p className="text-lg sm:text-xl font-black leading-tight mt-0.5">{value}</p>
      {sub && <p className="text-[10px] font-semibold opacity-80 mt-0.5">{sub}</p>}
    </div>
  );

  const List = ({ title, icon, data }: { title: string; icon: React.ReactNode; data: [string, { v: number; n: number }][] }) => (
    <div className="bg-white border border-slate-200 rounded-xl p-3">
      <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">{icon}{title}</p>
      {data.length === 0 ? <p className="text-[11px] text-slate-400">No data</p> : (
        <ol className="space-y-1.5">
          {data.map(([name, x], i) => (
            <li key={name} className="flex items-center gap-2 text-[11px]">
              <span className="w-4 h-4 rounded bg-slate-900 text-white text-[9px] font-black flex items-center justify-center shrink-0">{i + 1}</span>
              <span className="font-bold text-slate-700 truncate flex-1" title={name}>{name}</span>
              <span className="text-slate-400 shrink-0">{x.n}</span>
              <span className="font-black text-slate-900 w-16 text-right shrink-0">{short(x.v)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );

  return (
    <div className="shrink-0 rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50 to-white shadow-sm overflow-hidden">
      <div className="w-full flex items-center justify-between px-4 py-2.5 bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-900 text-white">
        <span className="text-[11px] sm:text-xs font-black uppercase tracking-widest">📊 {isAdmin ? 'Admin Insights · Platform revenue (Razorpay + Wallet) & all users' : 'My Insights · My cases & income from clients'}</span>
        {onClose && <button onClick={onClose} title="Hide insights" className="p-1 rounded hover:bg-white/10 cursor-pointer"><X className="w-4 h-4" /></button>}
      </div>

      {open && (
        <div className="p-3 space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-2">
            <Tile label={isAdmin ? 'Revenue today' : 'Income today'} value={inr(m.recToday)} sub={`${m.casesToday} cases today`} tone="bg-emerald-50 border-emerald-200 text-emerald-900" />
            <Tile label={isAdmin ? 'Revenue this month' : 'Income this month'} value={inr(m.recMonth)} tone="bg-blue-50 border-blue-200 text-blue-900"
              sub={m.momChange === null ? `${m.casesMonth} cases` : (
                <span className={`inline-flex items-center gap-0.5 ${up ? 'text-emerald-700' : 'text-red-600'}`}>
                  {up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}{Math.abs(m.momChange).toFixed(1)}% vs last month
                </span>
              )} />
            <Tile label="Last month" value={inr(m.recLast)} sub={`${m.casesLast} cases`} tone="bg-slate-50 border-slate-200 text-slate-800" />
            {isAdmin ? (
              <>
                <Tile label="Via Razorpay" value={inr(m.viaRzp)} sub={`${m.cntRzp} payments · all time`} tone="bg-indigo-50 border-indigo-200 text-indigo-900" />
                <Tile label="Via Wallet" value={inr(m.viaWallet)} sub={`${m.cntWallet} payments · all time`} tone="bg-rose-50 border-rose-200 text-rose-900" />
                <Tile label="Active users" value={String(m.users || '—')} sub={`${rows.length} total cases`} tone="bg-amber-50 border-amber-200 text-amber-900" />
              </>
            ) : (
              <>
                <Tile label="Collection rate" value={`${m.collection.toFixed(1)}%`} sub={`${inr(m.received)} of ${inr(m.total - m.waived)}`} tone="bg-indigo-50 border-indigo-200 text-indigo-900" />
                <Tile label="To receive from clients" value={inr(m.pending)} sub="Pending client fee" tone="bg-rose-50 border-rose-200 text-rose-900" />
                <Tile label="My total cases" value={String(rows.length)} sub={`${inr(m.total)} business value`} tone="bg-amber-50 border-amber-200 text-amber-900" />
              </>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3 lg:col-span-2">
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">Cases per day · last 30 days</p>
              <div className="flex items-end gap-[3px] h-20">
                {m.days.map((d) => (
                  <div key={d.k} className="flex-1 bg-blue-500/80 hover:bg-blue-700 rounded-t transition-colors" style={{ height: `${Math.max(d.n ? 8 : 2, (d.n / maxDay) * 100)}%`, opacity: d.n ? 1 : 0.25 }} title={`${d.k}: ${d.n} cases`} />
                ))}
              </div>
              <div className="flex justify-between text-[9px] text-slate-400 mt-1 font-semibold"><span>{m.days[0].k.slice(5)}</span><span>peak {maxDay}/day</span><span>today</span></div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2"><Clock3 className="w-3 h-3" />Client dues ageing</p>
              {([['0–7 days', m.aging.a, m.aging.ac, 'bg-emerald-500'], ['8–30 days', m.aging.b, m.aging.bc, 'bg-amber-500'], ['30+ days', m.aging.c, m.aging.cc, 'bg-red-500']] as [string, number, number, string][]).map(([l, v, c, col]) => (
                <div key={l} className="mb-2">
                  <div className="flex justify-between text-[10px] font-bold text-slate-600"><span>{l} <span className="text-slate-400">({c})</span></span><span>{inr(v)}</span></div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden"><div className={`${col} h-full rounded-full`} style={{ width: `${(v / agingMax) * 100}%` }} /></div>
                </div>
              ))}
              {m.aging.cc > 0 && <p className="flex items-center gap-1 text-[10px] font-bold text-red-600 mt-1"><AlertTriangle className="w-3 h-3" />{m.aging.cc} cases pending for over 30 days</p>}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <List title="Top clients (by value)" icon={<Users className="w-3 h-3" />} data={m.clients} />
            <List title="Top representatives" icon={<Users className="w-3 h-3" />} data={m.reps} />
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2"><Layers className="w-3 h-3" />Service mix (cases)</p>
              <div className="space-y-1.5">
                {m.types.map(([name, x]) => (
                  <div key={name}>
                    <div className="flex justify-between text-[10px] font-bold text-slate-600"><span className="truncate pr-2">{name}</span><span>{x.n}</span></div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden"><div className="bg-indigo-500 h-full rounded-full" style={{ width: `${(x.n / typeMax) * 100}%` }} /></div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <p className="text-[9px] text-slate-400 font-semibold text-right">{isAdmin ? 'Revenue = amount users paid the platform (Razorpay + wallet). ' : 'Income = client fee of cases marked received. '}Based on {rows.length} cases on this dashboard.{isAdmin ? ' Full FY / state / product analysis: Revenue Analytics tab.' : ''}</p>
        </div>
      )}
    </div>
  );
}
