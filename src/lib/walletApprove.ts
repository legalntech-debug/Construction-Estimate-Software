import { supabase } from '@/lib/supabase';
import { syncWalletBalance } from '@/lib/walletBalance';
import { notifyUserPush, rechargeApprovedText } from '@/lib/pushNotify';

/**
 * ONE place that approves a wallet recharge (dashboard list AND wallet-ledger modal use it).
 *
 * Why: the old code did  update status -> read balance -> write balance + amount  with no check
 * that the request was still PENDING. Two clicks / two admins / two devices = the amount was added twice
 * to profiles.wallet_balance (the ledger page recalculates the balance from the recharge rows and saves it back, which "healed" it).
 *
 * 1) Preferred: SQL function approve_wallet_recharge (supabase_wallet_approve_fix.sql) — everything runs
 *    in ONE database transaction and only the first caller wins.
 * 2) Fallback (SQL not installed yet): claim the row with  UPDATE ... WHERE status='PENDING'  (only one caller
 *    gets it) and change the balance with a compare-and-swap, so a double credit is still not possible.
 */
export type ApproveResult =
  | { ok: true; balance: number; warning?: string }
  | { ok: false; reason: 'already_processed' | 'error'; message?: string };

const inflight = new Set<string>(); // blocks double-click inside this browser tab

export async function approveRecharge(
  req: { id: string; user_id: string; amount: number; utr_no?: string | null; user_name?: string | null },
  opts: { utrNo?: string; customerName?: string; caseType?: string; paymentMode?: string } = {}
): Promise<ApproveResult> {
  const key = String(req.id);
  if (inflight.has(key)) return { ok: false, reason: 'already_processed', message: 'Request is already being processed' };
  inflight.add(key);
  try {
    // ---------- 1) atomic SQL function ----------
    const rpc = await supabase.rpc('approve_wallet_recharge_once', {
      p_id: String(req.id),
      p_utr: opts.utrNo || null,
    });
    if (!rpc.error) {
      const d: any = rpc.data || {};
      if (d.ok) {
        // make profiles.wallet_balance equal to the ledger number right now (no need to open the ledger page)
        const synced = await syncWalletBalance(supabase, req.user_id);
        { const t = rechargeApprovedText(req.amount); void notifyUserPush(req.user_id, t.title, t.body, '/wallet-ledger'); } // phone notification to the user
        return { ok: true, balance: synced ?? Number(d.balance) };
      }
      return { ok: false, reason: d.reason === 'already_processed' ? 'already_processed' : 'error', message: d.reason };
    }
    
    // NO client-side fallback: the double-credit bug came from exactly that read-modify-write. Stop instead.
    const missing = rpc.error.code === 'PGRST202' || rpc.error.code === '42883' || /could not find the function/i.test(rpc.error.message || '');
    return {
      ok: false,
      reason: 'error',
      message: missing
        ? 'Server function approve_wallet_recharge_once not found / not visible yet (run the SQL + notify pgrst, \'reload schema\'). Nothing was credited.'
        : `${rpc.error.message}${rpc.error.code ? ' (code ' + rpc.error.code + ')' : ''}. Nothing was credited.`,
    };
  } catch (e: any) {
    return { ok: false, reason: 'error', message: e?.message || String(e) };
  } finally {
    inflight.delete(key);
  }
}
