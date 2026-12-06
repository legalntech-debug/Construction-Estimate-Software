# HANDOFF — continue from here in a new chat
Project: Next.js 16 / Supabase / Razorpay construction software (src/). Read AGENTS.md first. No node_modules in sandbox -> nothing was built; only syntax/import checks were run.

## DONE
- Wallet + online "Secure Checkout" (PaymentMethodModal, lib/walletPay.ts, api/wallet/quote, supabase_wallet_enforce.sql).
- Reopen routing per case type (reopen-old-case/page.tsx ESTIMATE_REOPEN_TARGETS).
- Case refund: supabase_case_refund.sql (tested on local Postgres), wallet-ledger/components/CaseRefundModal.tsx + "Case Refund" button, admin-dashboard/components/AdminCaseRefundsWidget.tsx + tab `caseRefunds`, reopen blocked while refund PENDING/APPROVED.
- Console removal in all client code (506 calls), SW script cleaned, next.config.ts (removeConsole, compress), dashboard layout (no key remount, getSession), supabase cookie parser fix, per-service loading.tsx/error.tsx, stray docs moved to docs/construction-plan-notes.

- Reopen keeps MIS fee status (lib/keepFeeStatus.ts used by 4 estimate previews, deed, lib/service-records.ts) and restores remaining-work per-floor items (saved inside floor_details[floor].items) + extension floor modes. Cases saved BEFORE this update have no stored items -> default list.

- v6: ledger time under date; signup refund clause; verification hides refunded refs (rpc refunded_refs); max 2 refund requests/24h; refunded refs + team accounts (admin/CEO/partners/marketing) handled centrally in admin-dashboard/lib/finance.ts (loadFinanceContext); admin dashboard loads in 2 waves; all active partners show share; admin gets case-refund alert/badge on /dashboard. Re-run supabase_case_refund.sql. v7: case_input_snapshots (supabase_case_inputs.sql) keeps remaining-work items per floor + extension modes for reopen.

## TODO (see ARCHITECTURE.md phases 2-4)
1. Untangle cross-service imports (subdivision-plan -> construction-plan; RechargeModal; partner modals).
2. ESLint boundary rules; lazy-load jsPDF / html2canvas.
3. auth-context dedupe; GET retry/timeout for slow internet.
4. Run real build + typecheck; add missing deps to package.json; verify Razorpay signature server-side.
Verification tool: node check_all.js <src> (syntax + import resolution).
- v8: refunded refs hidden from Razorpay tab/chart; Valuation Assessment menu removed (Sidebar, MobileHeader).
- v9: ledger shows case refund details; supabase_auto_refund.sql (auto refund DUPLICATE/INCOMPLETE, called by wallet-ledger on open). Run order: case_refund.sql then auto_refund.sql.
- v10: fixed build error from console removal (roomPlanner.ts console muting removed).
- v11: lib/caseHandoff.ts + app/components/CaseHandoffButtons.tsx (plan preview 'Make Estimate', estimate previews 'Make Construction Plan'); ClientDetailsSection now like New Construction (AUTO fee hidden, client/rep behind eye toggle).
- v12: removed stair debug console block in CadFloorPlansView (type error on Vercel).
