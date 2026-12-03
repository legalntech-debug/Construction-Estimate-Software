// src/components/PaymentMethodModal.tsx
"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  fetchWalletQuote,
  ONLINE_PAYMENT_ENABLED,
  WALLET_RECHARGE_ROUTE,
  type WalletQuote,
} from "@/lib/walletPay";

/**
 * "Pay to Print" -> choose how to pay:
 *   1. Pay from Wallet  - shows the current balance first; blocked (with a Recharge button) until the balance covers the charge
 *   2. Pay Online       - the existing Razorpay gateway
 *
 * Both methods end up as a debit in the wallet ledger, so BOTH are blocked until the wallet covers the charge.
 * Every number shown here comes from the server (/api/wallet/quote); the wallet payment re-checks the server
 * once more at the moment of confirmation.
 */
type Method = "wallet" | "online" | null;

export interface PaymentMethodModalProps {
  open: boolean;
  onClose: () => void;
  /** e.g. "Estimate", "Construction Plan" - shown in the title and used for the recharge link */
  serviceName: string;
  /** pricing_config case_type, e.g. "estimate", "map", "drafting", "constructionCertificate" */
  pricingItem: string;
  state?: string;
  /** price the page is currently showing; the server price always wins */
  claimedCharge?: number;
  /** Called after the user picked "Pay Online" and the server confirmed the wallet. The page opens Razorpay here. */
  onPayOnline: (charge: number) => void | Promise<void>;
  /** Called after the user confirmed "Pay from Wallet" and the server re-confirmed the balance. Throw to show an error. */
  onPayWallet: (charge: number) => Promise<void>;
  /** Optional: called right before the user is sent to the recharge page (e.g. to keep unsaved page data) */
  onBeforeRecharge?: () => void;
}

const inr = (n: number) => `₹${(Math.round(n * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

export default function PaymentMethodModal({
  open,
  onClose,
  serviceName,
  pricingItem,
  state,
  claimedCharge,
  onPayOnline,
  onPayWallet,
  onBeforeRecharge,
}: PaymentMethodModalProps) {
  const router = useRouter();
  const [method, setMethod] = useState<Method>(null);
  const [quote, setQuote] = useState<WalletQuote | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const busyRef = useRef(false); // hard lock against double clicks

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const q = await fetchWalletQuote({ pricingItem, state, claimedCharge });
    setQuote(q);
    if (!q.ok) setError(q.message || "Unable to verify wallet balance. Please try again.");
    setLoading(false);
    return q;
  }, [pricingItem, state, claimedCharge]);

  useEffect(() => {
    if (!open) return;
    setMethod(null);
    setQuote(null);
    setBusy(false);
    busyRef.current = false;
    load();
  }, [open, load]);

  if (!open) return null;

  const charge = quote?.charge ?? 0;
  const balance = quote?.balance ?? 0;
  const exempt = !!quote?.ok && !!quote.exempt;            // premium / admin / owner accounts: pay on account, no minimum balance
  const enough = !!quote?.ok && (balance >= charge || exempt);
  const shortfall = quote?.ok && !exempt ? Math.max(0, charge - balance) : 0;
  const onlineAllowed = ONLINE_PAYMENT_ENABLED && enough;

  const goRecharge = () => {
    onBeforeRecharge?.();
    onClose();
    router.push(`${WALLET_RECHARGE_ROUTE}?recharge=1&from=${encodeURIComponent(serviceName)}`);
  };

  const confirmWallet = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      // Fresh server check at the moment of payment (balance may have changed in another tab / device)
      const fresh = await load();
      if (!fresh.ok) return;
      if (fresh.balance < fresh.charge && !fresh.exempt) {
        setError("Your wallet balance is not enough for this service. Please recharge first.");
        return;
      }
      await onPayWallet(fresh.charge);
      onClose();
    } catch (e: any) {
      setError(e?.message || "Wallet payment failed. Nothing was charged. Please try again.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const continueOnline = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const fresh = await load();
      if (!fresh.ok) return;
      if (fresh.balance < fresh.charge && !fresh.exempt) {
        setError("Your wallet balance is not enough for this service. Please recharge first.");
        return;
      }
      await onPayOnline(fresh.charge); // opens the gateway; the page keeps its own state until the payment ends
      onClose();
    } catch (e: any) {
      setError(e?.message || "Could not start the online payment. Please try again.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const renderSummary = () => (
    <div className="space-y-2 rounded-lg border border-blue-100 bg-blue-50 p-3 text-sm">
      <div className="flex justify-between">
        <span className="text-gray-600">🎯 Service charge</span>
        <span className="font-semibold text-gray-800">{inr(charge)}</span>
      </div>
      <div className="flex justify-between border-t border-blue-200 pt-2">
        <span className="text-gray-600">💼 Current wallet balance</span>
        <span className={`font-semibold ${balance >= charge ? "text-emerald-700" : exempt ? "text-slate-700" : "text-red-600"}`}>{inr(balance)}</span>
      </div>
      {enough ? (
        <div className="flex justify-between border-t border-blue-200 pt-2">
          <span className="text-gray-600">Balance after payment</span>
          <span className="font-semibold text-gray-800">{inr(balance - charge)}</span>
        </div>
      ) : (
        <div className="flex justify-between border-t border-blue-200 pt-2">
          <span className="font-semibold text-gray-700">⚠️ Shortfall</span>
          <span className="font-bold text-red-600">{inr(shortfall)}</span>
        </div>
      )}
    </div>
  );

  const renderRecharge = () => (
    <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
      Your wallet balance is lower than the service charge, so this payment is locked. Recharge at least{" "}
      <span className="font-bold">{inr(Math.max(100, Math.ceil(shortfall)))}</span> (the amount is added after admin approval).
      Your work is saved - come back to this page after the recharge is approved.
      <button
        type="button"
        onClick={goRecharge}
        className="mt-2 w-full cursor-pointer rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700"
      >
        Recharge Wallet →
      </button>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[100000] flex items-center justify-center bg-black/60 p-4 print:hidden">
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Secure Checkout</h2>
            <p className="text-xs text-slate-500">{serviceName}{quote?.ok ? ` • ${inr(charge)}` : ""} • Select a payment method</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="cursor-pointer rounded-full px-2 text-xl leading-none text-slate-400 hover:text-slate-700 disabled:opacity-40"
          >
            ×
          </button>
        </div>

        {loading && !quote && <div className="py-8 text-center text-sm text-slate-500">Checking your wallet balance…</div>}

        {quote && !quote.ok && (
          <div className="space-y-3">
            <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">⚠️ {error || quote.message}</div>
            <button type="button" onClick={load} className="w-full cursor-pointer rounded-lg border border-slate-300 py-2.5 font-semibold text-slate-700 hover:bg-slate-50">
              Try again
            </button>
          </div>
        )}

        {quote?.ok && (
          <>
            {/* Always show the balance before any payment */}
            {renderSummary()}

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => { setMethod("wallet"); setError(""); }}
                className={`cursor-pointer rounded-xl border-2 p-3 text-left transition ${method === "wallet" ? "border-emerald-500 bg-emerald-50" : "border-slate-200 hover:border-emerald-300"}`}
              >
                <div className="text-xl">👛</div>
                <div className="mt-1 text-sm font-bold text-slate-900">Wallet</div>
                <div className="text-[11px] text-slate-500">Pay from your wallet balance</div>
              </button>
              <button
                type="button"
                disabled={!ONLINE_PAYMENT_ENABLED}
                onClick={() => { setMethod("online"); setError(""); }}
                className={`rounded-xl border-2 p-3 text-left transition ${
                  !ONLINE_PAYMENT_ENABLED
                    ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60"
                    : method === "online"
                    ? "cursor-pointer border-blue-500 bg-blue-50"
                    : "cursor-pointer border-slate-200 hover:border-blue-300"
                }`}
              >
                <div className="text-xl">💳</div>
                <div className="mt-1 text-sm font-bold text-slate-900">Online Payment</div>
                <div className="text-[11px] text-slate-500">{ONLINE_PAYMENT_ENABLED ? "UPI · Card · Netbanking" : "Currently unavailable"}</div>
              </button>
            </div>

            {method === "wallet" && (
              <div className="mt-3">
                {enough ? (
                  <button
                    type="button"
                    onClick={confirmWallet}
                    disabled={busy}
                    className="w-full cursor-pointer rounded-lg bg-emerald-600 py-3 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-gray-400"
                  >
                    {busy ? "PROCESSING…" : `Pay ${inr(charge)} from Wallet`}
                  </button>
                ) : (
                  <>
                    <button type="button" disabled className="w-full cursor-not-allowed rounded-lg bg-gray-300 py-3 text-sm font-bold text-gray-500">
                      Wallet payment locked (insufficient balance)
                    </button>
                    {renderRecharge()}
                  </>
                )}
              </div>
            )}

            {method === "online" && ONLINE_PAYMENT_ENABLED && (
              <div className="mt-3">
                {onlineAllowed ? (
                  <>
                    <p className="mb-2 text-[11px] leading-relaxed text-slate-500">
                      The secure payment window opens next. The amount is recorded in your wallet ledger once the payment succeeds.
                    </p>
                    <button
                      type="button"
                      onClick={continueOnline}
                      disabled={busy}
                      className="w-full cursor-pointer rounded-lg bg-blue-600 py-3 text-sm font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-400"
                    >
                      {busy ? "PLEASE WAIT…" : `Continue to pay ${inr(charge)} online`}
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" disabled className="w-full cursor-not-allowed rounded-lg bg-gray-300 py-3 text-sm font-bold text-gray-500">
                      Online payment locked (recharge needed)
                    </button>
                    {renderRecharge()}
                  </>
                )}
              </div>
            )}

            {error && <div className="mt-3 rounded-lg border border-red-300 bg-red-50 p-2.5 text-xs font-semibold text-red-800">⚠️ {error}</div>}
          </>
        )}
      </div>
    </div>
  );
}
