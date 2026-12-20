# v22 update (3 files) — v21 ke upar

Replace:
- construction-plan/engine/roomPlanner.ts
- construction-plan/engine/architecturalPlanningEngine.ts
- construction-plan-preview/page.tsx
Phir `npm run dev` restart.

1. UPPER FLOOR PAR ATTACHED TOILET GAYAB (roomPlanner.ts)
   Karan: FloorManager 23 ft plot par upper floor ke liye 4 master + 4 attached toilet bhar deta hai. 23x30 me sirf 2 bedroom fit hote the,
   to planner "all-or-nothing" me SAARE attached toilet hata deta tha (input dene ke baad bhi toilet nahi aata tha).
   Fix: generateUpperFloorAdaptive me naya STEP 0 - jitne bedroom fit hote hain utne hi rakho (4 -> 2) aur unke attached toilet RAKHO.
   Toilet tabhi hatenge jab bedroom phir bhi layak na bane (purana STEP 1/2 fallback jaisa ka taisa).

2. SECOND FLOOR (23 x 12) POORI KHALI + STAIR / DUCT GAYAB (architecturalPlanningEngine.ts)
   Karan: neeche wali stair ground/first par y = 11.3 .. 17.5 ft par hai, 12 ft ke box ke bahar. Planner ko stair rakhne ki jagah nahi mili
   to floor par na room bana na stair. Technical drawing me stair har floor par continue rehti hai.
   Fix: agar upper floor par stair hi na bane to floor ka frame stair tak badha ke dobara plan banta hai: user ke area me room (+ attached toilet)
   jaise the waise, stair (lobby ke saath) neeche wahi x,y par, wet-stack duct upar tak. Warning me likha aata hai ki frame kitna hua (23 x 18.2).
   Tower/roof bhi isi extended frame par banta hai (tower stair ab gayab nahi hoti). Jin floors par stair pehle se ban rahi thi unka behaviour same.

3. MOBILE PREVIEW ADHA / SCREENSHOT JAISA (construction-plan-preview/page.tsx)
   Karan: mobile par page 90deg rotate karne ke liye wrapper `width:100vh; height:100vw` + translate(-50%,-50%) se bana tha. Mobile browser me vh/vw
   pehle paint par galat hota hai (address bar / in-app browser) aur baad me update nahi hota -> adhi screen par hi page, refresh par theek.
   Fix: wrapper ka size JS se real px me (innerWidth/innerHeight/visualViewport), top-left origin se rotate, resize / orientationchange / pageshow /
   visibilitychange / load par re-measure + mount ke baad 60-2000 ms par kuch baar. Phone already landscape ho to rotate nahi.

Test: engine-level (esbuild + node sweep 8 widths x 4 lengths x 2 second-floor sizes; koi exception nahi). Browser / phone par test nahi kiya.

4. ATTACHED TOILET + DRESSING = bedroom ki poori depth (roomPlanner.ts, fillWetColumn)
   Ground ka attached toilet usi bedroom ke upar ho to upper toilet SAME x,y,size par (plumbing stack ek line me). Toilet ke aage/peeche ki patti
   >= 3.4 ft ho to DRESSING banti hai (bedroom -> dressing -> toilet darwaze). Stack na ho to toilet (max 8 ft) + dressing poora column bharte hain;
   chhoti patti toilet le leta hai. Duct wale plots par purana duct-stack logic ja ka tai.

5. TOP FLOOR KA SIZE USER KA HI (architecturalPlanningEngine.ts)
   Upar koi floor / tower na ho (jaise G+2 ki second floor 23 x 12) to stair is floor par nahi li jati aur floor ka size nahi badhta:
   drawing + table me wahi 23 x 12 (276 sq.ft). Room + attached toilet + dressing us box me; passage sirf tab jab length bache (>= 3.5 ft), warna nahi.
   Agar upar floor ya tower ho to stair continue rehti hai aur frame stair tak badhta hai (purana v22 behaviour).

6. Ye rule har half / partial top floor par (chhoti length ya chhoti width) lagu hai, jab upar koi floor / tower nahi: user ka size, stair nahi,
   passage sirf tab jab wo 2 rooms ko jode aur >= 3.5 ft ho.

7. CHHOTI (MIN SE KAM) DRESSING / SUB-ROOM MERGE (architecturalPlanningEngine.ts, mergeTinyRooms)
   Dressing < 3.4 ft ya < 18 sq.ft (aur dusri sub-room < 2.5 ft / 10 sq.ft) ho to pehle aage wale DUCT me merge (duct <= 4.5 ft tak), nahi to
   attached toilet me (darwaza beech me na aaye to), nahi to hat jati hai aur jagah bedroom me jati hai.

8. INPUT TYPING LAG (input/ConstructionPlanInput.tsx)
   Har keystroke par poora plan (0.5-1.3 s) banta tha. Ab values turant state me, plan engine typing band hone ke 450 ms baad chalta hai.
