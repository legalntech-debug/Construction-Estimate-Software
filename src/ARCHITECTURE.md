# Architecture & duration-wise plan

## Rules (service isolation)
1. Every service (estimate, renovation, extension, remaining-work, route-map, certificate, construction-plan, subdivision-plan, deed-drafting) owns its folder: pages, preview, components, helpers. A service must NOT import from another service's folder.
2. Shared code lives only in `lib/` (pure helpers: wallet, supabase, pricing) and `app/components/` (shell UI, ServiceBoundary).
3. Each service folder has its own `loading.tsx` and `error.tsx` -> a crash stays inside that service; sidebar and other services keep working.
4. Money rules are enforced in the DATABASE (supabase_wallet_enforce.sql, supabase_case_refund.sql). The UI only displays.
5. No `console.*` in client code (build also strips it via `compiler.removeConsole`, keeping `console.error` in API routes only).

## Known cross-service imports still to untangle (Phase 2)
- subdivision-plan imports files from construction-plan -> vendor into `subdivision-plan/local/`.
- RechargeModal (dashboard/components) used by wallet-ledger -> move to `app/components/wallet/`.
- partner modals shared between admin pages -> `app/components/partner/`.

## Phases
| Phase | Duration | Work |
|---|---|---|
| 1 (done) | week 1 | wallet + online checkout, DB enforcement, reopen routing, case refund, console removal, per-service loading/error, faster dashboard shell, cookie parser fix |
| 2 | week 2 | untangle cross-service imports (above), ESLint no-restricted-imports boundaries, lazy-load jsPDF/html2canvas (verify-estimate, payments, planPdf) |
| 3 | week 3 | auth-context de-duplication (ignore TOKEN_REFRESHED), retry/timeout wrapper for GET requests on weak internet, input debounce on big forms |
| 4 | week 4 | real `npm run build` + typecheck (turn off ignoreBuildErrors), Lighthouse on mobile 3G profile, server-side Razorpay signature verification |
