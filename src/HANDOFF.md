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

## v13 – Free deed/khasra scanner
- `lib/docScan/translit.ts` (offline Devanagari→English), `lib/docScan/extract.ts` (doc type, buyer/donee/releasee/khatedar, plot, colony, survey, village, tehsil, district, area→SQ.FT, formatAddress, reconcileDigits), `components/DocumentScanner.tsx` (browser OCR hin+eng, review popup, fills only after CONFIRM).
- Wired into: estimate, remaining-work-estimate, renovation-estimate, extension-estimate, construction-plan (ClientDetailsSection), deed-drafting (DeedFormLayout; Hindi/Marathi output gets Devanagari text).
- Address format: PLOT NO. x, COLONY ON LAND SURVEY NO. y, VILL. a, TEHSIL b & DISTT. c (empty parts dropped).
- Known: Hindi OCR drops leading "1" -> fixed by extra English pass (reconcileDigits). Not run inside real Next build here.
- v14: scanner tuned on a real MP e-registry sale deed ("नाम क्रेता- ..." label style; address limited to the property paragraph, not stamp/party pages; "1"-dropping OCR repaired via aligned English pass; area cross-checked with 30'x40' size; Otsu binarisation + retry with soft image). Tehsil/village may still need manual edit when OCR is poor.
- v15: added Nitesh Verma deed format (dashed 'द्वितीय पक्ष/क्रेतापक्ष' heading, पिता, sq.ft preferred over hectare)
- v16: scanner now reads ALL parties and labels each BUYER/SELLER/ROLE UNCLEAR (label, dashed heading, definition, 'के पक्ष में' sentence, order guess); popup ticks only buyers.
- v17: Mohit Naydu deed: 'केयर ऑफ' relation, numbered dashed headings, HOUSE NO. (मकान क्रमांक E-22), boundary-line plots ignored, label-style buyer needs 'नाम' prefix, 'ग्राम/क्षेत्र', stricter digit repair.
- v18: scanner output now follows PROMPT.docx format (MR./MRS./MS. NAME, S/O|D/O|W/O father; address "PLOT NO. x COLONY, SURVEY NO. x, VILL. , PH NO. , TEHSIL , DISTT. , STATE MP"; "PLOT PART OF LAND/SURVEY NO." for undivided; "Total Area: N sq. ft. (Converted from ...)"; 4 boundaries -> Deed Drafting fields). Address style 2 (old "ON LAND SURVEY NO.") selectable in popup.
- v18: OPTIONAL AI reading: `app/api/scan-document/route.ts` (Gemini, needs env GEMINI_API_KEY, optional GEMINI_MODEL). Without key the free offline reader is used automatically. Page images (not PDFs) are posted; login token required.

## v19 — Document scanner accuracy (MP IGR 19-page deed)
- DocumentScanner: MAX_PAGES 12 (lazy page render), MAX_AI_PAGES 8, stricter `isComplete` (needs boundaries for drafting).
- extract.ts: survey search after a real "property description" heading ignores earlier matches; GAT/खसरा pattern ranked before generic "भूमि क्रमांक"; colony skips "नगर पालिका"; `fixDistrict` snaps OCR-garbled district (मोपाल→BHOPAL); trailing "दिशा/FEAR" junk removed from boundaries.
- Regression: 4 real deeds + synthetic set unchanged. Not built with real `next build` here — verify on localhost/Vercel.

## v20 — scanner: 4 new deed formats (Dayaram ATS, Alkapuri Ratlam house deed, Paras City e-sale deed 10p/17p)
- Buyer: garbled relation word (OCR "पत्नि"→"ofa") → Mrs.=W/O, Mr.=S/O; "पति" = W/O; second title cuts the name; "जी" dropped; English e-registration certificate spellings (Name / Father-Husband's Name) override transliteration when consonant skeleton matches.
- Address: Devanagari letter numbers (बी/73→B-73, ई-14→E-14), "भवन/मकान क्रमांक", "आवासीय … क्रमांक N" when the word भूखण्ड/प्लाट is garbled, colony words (वाटिका, पुरम, वैली…) + "Phase-I", PH No. "प.ह.नं.", city property "शहर रतलाम" → village+district RATLAM, 1↔4/7 digit confusion in survey numbers, "I//" → "1/".
- Area: plot sq.ft/sq.m beats parent-land hectare ("रकबा 0.1354 हेक्टेयर"); "20 X 30 = 600" matched against the sq.m figure.
- Boundaries: em-dash / ";" separators, "उत्त्तर", label groups spanning page breaks, trailing "है"/OCR junk trimmed.
- Known OCR-limited: Dayaram survey (262 vs 162/2/1/4), e-sale deed south boundary on a stamped page, "69" vs "169".

## v21 — scanner speed (hard 5-second reading budget)
- PDF text layer first (pdf.js getTextContent, only if it holds real deed words): digital PDFs are read instantly, no OCR.
- OCR: 2–3 parallel reader workers (1–2 on phones), created when the user taps the button (while choosing the file) and kept for later scans; start-up/download time is not counted.
- Page images 3000px → 2000px; Hindi and English passes run together per page; only one "soft re-read", and only in the first half of the budget.
- Budget TIME_BUDGET_MS = 5000 (DocumentScanner.tsx): when it runs out the popup opens with whatever was found plus a "please fill the rest by hand" note. Stops early as soon as buyer/address/area/boundaries are complete.
- Also: duplicate keys removed from translit WORDS (TS1117), `pick()` typing in formatAddressLocal.
- Not measured in a real browser here — check timing on localhost/Vercel; change TIME_BUDGET_MS / OCR_SIDE if needed.

## v22 — two-buyer deed (Pawar), part-plots, speed
- Several buyers ("क्रेता पक्ष 1/2", headings whose dashes OCR dropped): all buyers listed, customer name joins them with " & ".
- "भूखंड 34 का पश्चिम भाग" → PLOT NO. 34 (WEST PART); area "1500 में से 750 Sq.Ft. (अर्थात 69.68 वर्गमीटर)" → 750 (figure that matches the sq.m beside it).
- Boundaries: "(चौड़ाई 15 फीट)" → (15 FT WIDE), "का पूर्वी भाग" → (EAST PART), "बैकलाईन" → BACK LINE, "है" dropped. Browser print headers (about:blank, date/time) ignored. "शिवाश्री" no longer read as title "श्री". Name dictionary extended (PAWAR, MEENAKSHI, MANISH, BHAVSAR …).

## v23 — part plots / address wording
- "WEST PART OF PLOT NO. 34, SARV SAMPANN NAGAR, VILL. …, TEHSIL INDORE & DISTT. INDORE" (both address styles); redundant COLONY after NAGAR dropped; prompt style now separates plot and colony with a comma.
- Area: "1500 … में से 750 Sq. Ft." always gives 750 even if the sq.m figure is misread. Tehsil junk (≤3 letters) → city district name.

## v24 — scanner learns from corrections (consent based)
- Run `supabase_scan_learning.sql` ONCE in Supabase → SQL Editor (table scan_feedback, RLS, get_scan_learning(), scan_is_admin()).
- Popup has a consent tick "Help the scanner learn" (default OFF, remembered). On CONFIRM with the tick: field values the scanner proposed vs the values used are saved (no document / image / raw text / Aadhaar / PAN).
- Spelling fixes (word → word, same first letter, ≤1–2 letters different) seen ≥2 times are applied to every later scan (names, colony, village, tehsil, district, boundaries) — `lib/docScan/learning.ts`.
- Admin page `/admin/scan-accuracy` (sidebar "Scan Accuracy", admin only): per-field accuracy, repeated fixes, latest corrections, CSV download (use the CSV as the regression set when improving the parser).
- Without the SQL the scanner works exactly as before (learning calls fail silently).

## v25 — Khasra (प्ररूप एक) table
- KHASRA docs: customer = भूमिस्वामी cell ("अरूणा पत्नी अनिल …" → MRS. ARUNA, W/O ANIL); survey no. from the row after the unique id ("76/2 (S)" → 76/2); village / tehsil / district from the header line "ग्राम: … तहसील: … जिला: …"; state from "मध्यप्रदेश"; area = hectare converted to sq.ft.
- Father/husband name is cut at the first digit/junk token, so a table OCR that scatters "कुमार शाह" gives only the first word — AI (Gemini) mode reads such tables better.

## v26 — helpline number
- Every 7987561396 / 79875-61396 / +91 79875 61396 / 917987561396 replaced by 8249169703 / 82491-69703 / +91 82491 69703 / 918249169703 (previews, login/signup, support modal, WhatsApp links, recharge modal, partner/admin approval).

## v27 — verification portal: fast list + view-only document window
- List query now reads only light columns, newest 50 first ("Load more" adds 50), runs all requests in parallel (list, refunded refs, 7 head-only counts), one search on first load (was two), stale answers ignored, case-type filter applied in the database.
- Heavy snapshot JSON is read only for the ONE record whose button is pressed.
- Green button is now "VIEW": opens a window with the verification report drawn as page pictures (no PDF file, no text layer) + "VIEW ONLY" watermark; no download, print is blanked, right-click / Ctrl+S/P/C blocked. `buildPDF()` still builds the report in memory; nothing is saved to disk from the public page.
- Optional: run `supabase_verify_speed.sql` once (indexes).
- Limit: a screenshot can never be prevented in any browser.

## v28
- Exact generated PDFs saved to Storage bucket issued-pdfs (lib/issuedPdf.ts, hooked in estimate/remaining/renovation/certificate/construction-plan/subdivision previews); verify portal VIEW shows that exact PDF view-only, falls back to simplified report for older records. Run supabase_issued_pdfs.sql.

## v29
- Digital PDF signature (lib/signClient.ts -> /api/sign-pdf, paid check now estimates/service_records/mis_records) on estimate, remaining, renovation, certificate, construction plan PDFs.
- Signature choice (DIGITAL/OWN/MANUAL/NONE, QR always) via lib/useSignChoice + components/SignChoiceBar/SignBlock in estimate, remaining, renovation, extension, construction plan.
- Not done: extension + route-map still use browser print (cannot be digitally signed); certificate has no choice bar.

## v30
- SignChoiceBar shows whether server digital signing is ON (GET /api/sign-pdf) + .cer download; signPdfIfPossible logs why a PDF was not signed (console).

## v31
- Dashboard: corporate KPI cards + gradient header/table; admin-only AdminInsights panel (components/AdminInsights.tsx, uses already loaded rows). Reopen Old Case: double-click row / double-tap card reopens.

## v32
- Insights panel now hidden by default, toggled by Insights / My Insights button (all users; user sees only own rows, admin all). Admin = platform revenue (user_payment, split Razorpay vs wallet by payment id); user = income from own clients (fee_standard of received cases).
