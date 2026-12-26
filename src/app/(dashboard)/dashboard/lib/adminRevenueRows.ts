// Admin revenue for the dashboard graphs = EXACTLY the same numbers as the Admin Dashboard page:
// same sources (estimates + service_records), same rules (refunded / failed rows skipped, team accounts excluded,
// Razorpay payment id => GATEWAY, otherwise WALLET).
import {
  EXCLUDED_ADMIN_USER_ID, buildRevenueTxns, fetchRevenueSources, isInternalUser, isRevenueRow,
  loadFinanceContext, resolveAmount, hasGatewayPayment,
} from '../../admin-dashboard/lib/finance';

export async function loadAdminRevenueRows(supabase: any): Promise<any[]> {
  await loadFinanceContext(supabase);
  const src = await fetchRevenueSources(supabase);
  if (src.estimates.error) throw new Error(src.estimates.error.message);
  if (src.services.error) throw new Error(src.services.error.message);

  const out: any[] = [];
  for (const tx of buildRevenueTxns(src.estimates.data, src.services.data) as any[]) {
    if (!isRevenueRow(tx)) continue;
    if (isInternalUser(tx.user_id, EXCLUDED_ADMIN_USER_ID)) continue;
    const amount = resolveAmount(tx);
    if (!(amount > 0)) continue;
    const channel: 'GATEWAY' | 'WALLET' = hasGatewayPayment(tx) ? 'GATEWAY' : 'WALLET';
    out.push({
      id: tx.id,
      ref_no: tx.ref_no,
      user_id: tx.user_id,
      created_date: tx.created_at,
      case_type: String(tx.case_type || 'OTHER').toUpperCase(),
      state: tx.state || tx.state_name || tx.property_state || 'Unknown',
      client_name: tx.customer_name && tx.customer_name !== 'N/A' ? tx.customer_name : '',
      representative: '',
      status: 'PAID',
      fee_standard: amount,
      user_payment: amount,
      rzp_amount: channel === 'GATEWAY' ? amount : 0,
      wallet_amount: channel === 'WALLET' ? amount : 0,
      _rev: { amount, channel },
    });
  }
  return out;
}
