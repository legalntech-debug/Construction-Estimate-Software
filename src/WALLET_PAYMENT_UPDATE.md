# Wallet + Online payment update

## Kya badla hai
"Pay to Print / Pay to Unlock / Generate" par click karne ke baad ab ek **Choose payment method** popup khulta hai:

1. **Pay by Wallet** – pehle *current balance* dikhta hai. Balance kam ho to button locked + **Recharge Wallet** button.
   Balance kaafi ho to `Pay ₹X from Wallet` -> payment ho jata hai (Razorpay nahi khulta).
2. **Pay Online** – purana Razorpay gateway. Yahan bhi balance dikhta hai; dono tareeke se amount wallet ledger me debit hota hai,
   isliye jab tak wallet me service ke barabar paise nahi, dono locked rehte hain.

Recharge pehle ki tarah **admin approve** karne par hi wallet me judta hai (ab database bhi yahi force karta hai).

Ye 8 jagah lagaya gaya hai: Estimate, Remaining-Work Estimate, Renovation Estimate, Extension Estimate,
Certificate, Deed Drafting, Construction Plan, Subdivision Plan.
(`document-management` ka Rs 499 unlock alag system hai aur wallet ledger me count nahi hota – usko nahi chheda.)

Premium / Admin / CEO / owner accounts: dono option (Wallet aur Online) bina minimum balance ke chalte hain
(pehle jaisa hi: Razorpay me bhi unpar balance gate nahi tha). Kharcha ledger me debit hota rehta hai.

## Bypass se bachav (3 layer)
1. **Server check** – `app/api/wallet/quote/route.ts`: balance ledger se server par nikalta hai
   (editable `profiles.wallet_balance` se nahi) aur service charge `pricing_config` se server par leta hai. Wallet payment se theek pehle phir se check hota hai.
2. **Payment tabhi mark hota hai jab record save ho** – wallet payment me `WALLET-...` id ke saath record save hota hai;
   save fail hua to na paisa kata, na print unlock.
3. **Database triggers** – `supabase_wallet_enforce.sql` (neeche): website skip karke direct DB call karne par bhi
   fake recharge / fake credit / balance edit / kam-balance se payment block hota hai.

## Karne ke steps
1. Supabase -> SQL Editor me `supabase_wallet_enforce.sql` run karo (ek baar). Pehle staging me try karna behtar hai.
   Check: `select p.id, p.wallet_balance cached, public.wallet_balance_of(p.id) ledger from public.profiles p limit 20;`
   Agar partner-payout wale users ka number app se alag dikhe to batao (us hisse ka formula approx hai).
   Sirf database ka "balance enforce" band karna ho: `update public.app_flags set value=false where key='wallet_enforce';`
2. `.env` me ye daalo:
   - `RAZORPAY_KEY_SECRET=...` (server only)
   - `NEXT_PUBLIC_RAZORPAY_KEY_ID=...`
   - `NEXT_PUBLIC_ONLINE_PAYMENT_ENABLED=false` -> jab gateway band/approval pending ho to "Pay Online" disable ho jata hai (default: on).
3. **Security:** `app/api/analyze/payment/create-order/route.ts` me purani test key/secret hard-coded thi. Ab env pehle use hota hai,
   par test-mode ke liye purani key fallback me rakhi hai taaki abhi kuch na toote. Env set karke Razorpay dashboard me ye secret rotate karo
   aur fallback delete kar do.
4. Gateway live hone par: (recommended) Razorpay payment signature server par verify karna.

## Nayi / badli files
- NEW  `components/PaymentMethodModal.tsx`, `lib/walletPay.ts`, `app/api/wallet/quote/route.ts`, `supabase_wallet_enforce.sql`
- EDIT 8 payment pages/gateways (upar ki list), `app/api/analyze/payment/create-order/route.ts`
