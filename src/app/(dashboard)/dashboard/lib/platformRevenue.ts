// Platform revenue for the ADMIN view: what the company really earned.
//   GATEWAY = paid directly by the user through Razorpay
//   WALLET  = deducted from the user's prepaid wallet when the service was used
// The fee a user charges THEIR own client (fee_standard / user_payment) is NOT platform revenue.
import { EXCLUDED_ADMIN_USER_ID, firstPositive, hasGatewayPayment, isRevenueRow } from '../../admin-dashboard/lib/finance';

export type PlatformRev = { amount: number; channel: 'GATEWAY' | 'WALLET' };

/** Revenue of one estimates / service_records row, or null when it is not revenue (failed, refunded, internal admin use, zero). */
export function platformRevenueOf(kind: 'estimate' | 'service', item: any): PlatformRev | null {
  if (!item || item.user_id === EXCLUDED_ADMIN_USER_ID) return null;
  const probe = { ...item, payment_status: item.payment_status || 'paid' };
  if (!isRevenueRow(probe)) return null;
  const amount = kind === 'service'
    ? firstPositive(item.gateway_fee, item.user_payment, item.user_service_fee, item.fee_standard, item.amount)
    : firstPositive(item.user_payment, item.amount, item.total_amount);
  if (!(amount > 0)) return null;
  return { amount, channel: hasGatewayPayment(item) ? 'GATEWAY' : 'WALLET' };
}

/** Chart rows for the admin: every chart reads user_payment as "revenue", so it is replaced by the platform amount. */
export function toAdminChartRows(rows: any[]): any[] {
  const out: any[] = [];
  for (const r of rows || []) {
    const rev: PlatformRev | null | undefined = r._rev;
    if (!rev) continue;
    out.push({
      ...r,
      user_payment: rev.amount,
      fee_standard: rev.amount,
      rzp_amount: rev.channel === 'GATEWAY' ? rev.amount : 0,
      wallet_amount: rev.channel === 'WALLET' ? rev.amount : 0,
    });
  }
  return out;
}
