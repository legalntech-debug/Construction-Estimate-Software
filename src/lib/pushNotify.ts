import { supabase } from '@/lib/supabase';

/** Fire-and-forget: pushes a notification to the user's phone/browser. Never throws (approval must not fail because of it). */
export async function notifyUserPush(userId: string | null | undefined, title: string, body: string, url = '/dashboard'): Promise<void> {
  try {
    if (!userId) return;
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) return;
    await fetch('/api/push/notify-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ userId, title, body, url }),
    });
  } catch { /* ignore */ }
}

export const rechargeApprovedText = (amount: number) => ({
  title: '✅ Recharge Approved',
  body: `Your wallet recharge of ₹${Number(amount || 0).toLocaleString('en-IN')} has been approved and added to your wallet.`,
});
