// src/app/api/wallet/quote/route.ts
//
// SERVER-SIDE wallet check. The browser can never be trusted with "my balance is enough":
//   * the balance is recalculated here from the real ledger rows (same formula as the wallet-ledger page),
//     NOT read from the editable profiles.wallet_balance cache
//   * the service charge is read here from pricing_config (the client's number is only a hint)
//   * the user is identified from the Supabase access token, never from the request body
//
// POST { pricingItem: string, state?: string, claimedCharge?: number }
// -> { ok, charge, balance, shortfall, exempt, state, canPayFromWallet }
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { computeWalletBalance } from "@/lib/walletBalance";
import { getItemRate } from "@/lib/pricing";

export const dynamic = "force-dynamic";

const OWNER_EMAIL = "legalntech@gmail.com";

function fail(status: number, message: string) {
  return NextResponse.json({ ok: false, message }, { status });
}

async function resolveCharge(db: any, item: string, state: string, category: string): Promise<number> {
  const stateUpper = state.toUpperCase().trim();
  const catUpper = category.toUpperCase().trim();
  try {
    const { data } = await db.from("pricing_config").select("*").eq("case_type", item).eq("active", true);
    const rows: any[] = data || [];
    const pick =
      (catUpper && rows.find((r) => String(r.state_name || "").toUpperCase() === stateUpper && String(r.user_category || "").toUpperCase() === catUpper)) ||
      rows.find((r) => String(r.state_name || "").toUpperCase() === stateUpper && !r.user_category) ||
      rows.find((r) => String(r.state_name || "").toUpperCase() === "DEFAULT") ||
      null;
    const price = Number(pick?.price) || 0;
    if (price > 0) return price;
  } catch (e) {
    console.error("[wallet/quote] pricing read failed:", e);
  }
  return getItemRate(stateUpper, item); // same fallback the pages use
}

export async function POST(req: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return fail(500, "Server is not configured.");

  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return fail(401, "Please log in again.");

  let body: any = {};
  try { body = await req.json(); } catch { /* empty body */ }
  const pricingItem = String(body?.pricingItem || "").trim();
  if (!pricingItem) return fail(400, "pricingItem is required.");

  // Everything below runs AS THE USER (row level security still applies)
  const db: any = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const { data: auth, error: authErr } = await db.auth.getUser(token);
    const user = auth?.user;
    if (authErr || !user) return fail(401, "Session expired. Please log in again.");

    const { data: profile, error: pErr } = await db
      .from("profiles")
      .select("role, plan_type, state, user_type")
      .eq("id", user.id)
      .maybeSingle();
    if (pErr || !profile) return fail(500, "Unable to read your profile.");

    const role = String(profile.role || "").toLowerCase();
    const plan = String(profile.plan_type || "").toLowerCase();
    const exempt =
      role === "admin" || role === "ceo" || plan.includes("premium") || plan.includes("advanced") || user.email === OWNER_EMAIL;

    const state = String(profile.state || body?.state || "MADHYA PRADESH").toUpperCase().trim();
    const category = String(profile.user_type || "INDIVIDUAL USER");
    const charge = await resolveCharge(db, pricingItem, state, category);
    if (!charge || charge <= 0) return fail(500, "Service charge is not configured.");

    const balance = await computeWalletBalance(db, user.id); // throws on a failed read -> fail closed
    const shortfall = Math.max(0, Math.round((charge - balance) * 100) / 100);

    return NextResponse.json({
      ok: true,
      charge,
      balance,
      shortfall,
      exempt,
      state,
      canPayFromWallet: exempt || balance >= charge,
    });
  } catch (e: any) {
    console.error("[wallet/quote] failed:", e);
    return fail(500, "Unable to verify wallet balance. Please try again.");
  }
}
