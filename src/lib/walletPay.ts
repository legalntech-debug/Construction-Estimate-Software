// src/lib/walletPay.ts
// Client helpers for the "Pay from Wallet / Pay Online" flow. The authoritative checks live on the server
// (/api/wallet/quote) and, optionally, in the database (supabase_wallet_enforce.sql).
import { supabase } from "@/lib/supabase";

/**
 * Switch for the online (Razorpay) option. Set NEXT_PUBLIC_ONLINE_PAYMENT_ENABLED=false in .env to hide it
 * (for example while the gateway is not approved / live). Anything else keeps it on.
 */
export const ONLINE_PAYMENT_ENABLED = process.env.NEXT_PUBLIC_ONLINE_PAYMENT_ENABLED !== "false";

export const WALLET_RECHARGE_ROUTE = "/wallet-ledger";

export type WalletQuote = {
  ok: boolean;
  charge: number;
  balance: number;
  shortfall: number;
  exempt: boolean;
  state: string;
  canPayFromWallet: boolean;
  message?: string;
};

const FAILED: WalletQuote = { ok: false, charge: 0, balance: 0, shortfall: 0, exempt: false, state: "", canPayFromWallet: false };

/** Asks the server for the real service charge + the real (ledger) wallet balance. Fails closed. */
export async function fetchWalletQuote(args: {
  pricingItem: string;
  state?: string;
  claimedCharge?: number;
}): Promise<WalletQuote> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) return { ...FAILED, message: "Session expired. Please log in again." };

    const res = await fetch("/api/wallet/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(args),
      cache: "no-store",
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) return { ...FAILED, message: json?.message || "Unable to verify wallet balance. Please try again." };
    return json as WalletQuote;
  } catch (e) {
    console.error("[walletPay] quote failed:", e);
    return { ...FAILED, message: "Unable to verify wallet balance. Please try again." };
  }
}

/** Payment id stored on the record when the wallet (not Razorpay) paid. */
export function newWalletPaymentId(): string {
  const rnd = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `WALLET-${Date.now().toString(36).toUpperCase()}-${rnd}`;
}

export function isWalletPaymentId(id?: string | null): boolean {
  return String(id || "").startsWith("WALLET-");
}

/** Shape the Razorpay `handler` callbacks already expect, so the wallet path can reuse the exact same save code. */
export function walletPaymentResponse(): { razorpay_order_id: string; razorpay_payment_id: string } {
  return { razorpay_order_id: "WALLET", razorpay_payment_id: newWalletPaymentId() };
}
