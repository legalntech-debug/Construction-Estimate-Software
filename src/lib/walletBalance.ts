/**
 * ONE definition of "wallet balance" — an exact port of the calculation the wallet-ledger page uses
 * (wallet_transactions + APPROVED wallet_recharges + estimates + service_records + partner payouts, all-time).
 *
 * profiles.wallet_balance is only a cached copy of this number. Before, it was changed by several places
 * (recharge approval, payments, the ledger page) and only became right when somebody opened the ledger.
 * syncWalletBalance() recalculates it and saves it, so the dashboard and the ledger always agree.
 */
type Db = { from: (t: string) => any };

type Tx = { id: any; created_at?: any; ref_no: string; type: 'CREDIT' | 'DEBIT'; amount: number };

export async function computeWalletBalance(db: Db, userId: string): Promise<number> {
  const [wt, rc, es, sv, pp] = await Promise.all([
    db.from('wallet_transactions').select('*').eq('user_id', userId),
    db.from('wallet_recharges').select('*').eq('user_id', userId).or('status.eq.APPROVED,status.eq.approved'),
    db.from('estimates').select('*').eq('user_id', userId),
    db.from('service_records').select('*').eq('user_id', userId),
    db.from('partner_payouts').select('*').eq('user_id', userId),
  ]);
  // a failed read would give a WRONG (too small / too big) balance -> never save it
  for (const r of [wt, rc, es, sv]) if (r.error) throw new Error(r.error.message);

  const all: Tx[] = [];

  (wt.data || []).forEach((w: any) =>
    all.push({ id: w.id, created_at: w.created_at, ref_no: w.ref_no || 'TOPUP-REF', type: w.type === 'DEBIT' ? 'DEBIT' : 'CREDIT', amount: Number(w.amount) }));

  (rc.data || []).forEach((r: any) => {
    if ((r.status || '').toUpperCase() !== 'APPROVED') return;
    const exists = all.some((t) => t.id === r.id || (t.amount === Number(r.amount) && t.created_at === r.created_at));
    if (!exists) all.push({ id: r.id, created_at: r.created_at || r.updated_at, ref_no: r.ref_no || 'RECHARGE-' + String(r.id).slice(0, 6), type: 'CREDIT', amount: Number(r.amount) });
  });

  (es.data || []).forEach((e: any) => {
    const fee = Number(e.user_payment || e.fee_standard || e.amount || e.total_amount || 0);
    if (fee <= 0) return;
    all.push({ id: e.ref_no || e.id, created_at: e.created_at, ref_no: e.ref_no || 'ESTIMATE-REF', type: 'DEBIT', amount: fee });
  });

  (sv.data || []).forEach((s: any) => {
    const fee = Number(s.gateway_fee || s.user_payment || s.user_service_fee || s.fee_standard || s.amount || s.total_amount || 0);
    if (fee <= 0) return;
    all.push({ id: s.ref_no || s.id, created_at: s.created_at, ref_no: s.ref_no || 'DEED-REF', type: 'DEBIT', amount: fee });
  });

  // partner payouts: the ledger page ignores them when the table is missing / unreadable
  const payouts: any[] = !pp.error && pp.data ? pp.data : [];
  const settlements = payouts.filter((p) => p.type === 'CREDIT' || (p.amount_paid && !p.type));
  const partnerTx = payouts.filter((p) => p.type === 'DEBIT' || p.adjusted_amount);

  settlements.forEach((ps: any) => {
    const exists = all.some((t) => t.id === ps.id || (ps.utr_no && t.ref_no === ps.utr_no));
    if (!exists) all.push({ id: ps.id, created_at: ps.created_at || ps.date, ref_no: ps.utr_no || ps.ref_no || 'AUTO-RECOVERY', type: 'CREDIT', amount: Math.abs(Number(ps.amount || ps.amount_paid || 0)) });
  });

  partnerTx.forEach((pt: any) => {
    const exists = all.some((t) => t.id === pt.id || (pt.ref_no && t.ref_no === pt.ref_no));
    if (!exists) {
      const raw = (pt.type || pt.transaction_type || '').toUpperCase();
      all.push({ id: pt.id, created_at: pt.created_at || pt.updated_at, ref_no: pt.ref_no || pt.reference_no || 'PL-ADJ-' + (pt.id ? String(pt.id).slice(0, 6) : '00'), type: raw === 'DEBIT' ? 'DEBIT' : 'CREDIT', amount: Math.abs(Number(pt.amount || pt.adjusted_amount || 0)) });
    }
  });

  const total = all.reduce((s, t) => s + (t.type === 'CREDIT' ? t.amount : -t.amount), 0);
  return Math.round(total * 100) / 100;
}

/** Recalculate and save profiles.wallet_balance. Returns the balance, or null if it could not be calculated. */
export async function syncWalletBalance(db: Db, userId: string): Promise<number | null> {
  try {
    const bal = await computeWalletBalance(db, userId);
    const { error } = await db.from('profiles').update({ wallet_balance: bal }).eq('id', userId);
    if (error) throw new Error(error.message);
    return bal;
  } catch (e) {
    console.warn('[wallet] sync failed:', e);
    return null;
  }
}
