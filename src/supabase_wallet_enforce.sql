-- =====================================================================================================
-- supabase_wallet_enforce.sql
-- DATABASE-LEVEL protection for the wallet (run ONCE in Supabase -> SQL Editor).
--
-- Why: the website already checks the balance (server route /api/wallet/quote), but a clever user can skip
-- the website and talk to the database directly with his own login token. These triggers make the DATABASE itself
-- refuse that, so there is no bypass:
--
--   1) wallet_recharges : a normal user can only create a request with status PENDING. Only an admin can change
--                         status / amount (= approve). A user can never "add" money by himself.
--   2) wallet_transactions: a normal user can not insert a CREDIT row.
--   3) profiles.wallet_balance: whatever a user writes there is replaced by the real ledger balance.
--   4) estimates / service_records: a new / increased service charge is refused when the real wallet balance
--                         (calculated from the ledger, exactly like lib/walletBalance.ts) is lower than the charge.
--                         Done under a per-user lock, so two parallel requests can not both spend the same money.
--
-- Admin / CEO / premium / advanced accounts, the platform owner, the service-role key and the SQL editor are
-- never blocked (same exemption rules as /api/wallet/quote).
--
-- SAFE ROLLOUT:  (1)-(3) are active immediately.  (4) is controlled by a switch that is ON by default; to turn only (4) off:
--     update public.app_flags set value = false where key = 'wallet_enforce';
-- Before relying on it, compare the SQL balance with the app balance for a few users:
--     select p.id, p.wallet_balance as cached, public.wallet_balance_of(p.id) as ledger from public.profiles p limit 20;
-- Full rollback: see the bottom of this file.
-- =====================================================================================================

-- ---------- helpers -------------------------------------------------------------------------------
create table if not exists public.app_flags (key text primary key, value boolean not null default false);
insert into public.app_flags(key, value) values ('wallet_enforce', true) on conflict (key) do nothing;
alter table public.app_flags enable row level security;  -- no policy: only service role / security definer functions read it

create or replace function public.wallet_enforce_enabled() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce((select value from public.app_flags where key = 'wallet_enforce'), false) $$;

-- safe numeric read from a jsonb row ("fee columns" differ by table; null / text / 0 -> 0)
create or replace function public._wallet_num(j jsonb, k text) returns numeric
language sql immutable as
$$ select case
     when jsonb_typeof(j -> k) = 'number' then (j ->> k)::numeric
     when jsonb_typeof(j -> k) = 'string' and (j ->> k) ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$' then (j ->> k)::numeric
     else 0 end $$;

-- first non-zero value of the given keys (same as the JS  a || b || c || 0)
create or replace function public._wallet_first(j jsonb, keys text[]) returns numeric
language plpgsql immutable as
$$ declare k text; v numeric;
begin
  foreach k in array keys loop
    v := public._wallet_num(j, k);
    if v <> 0 then return v; end if;
  end loop;
  return 0;
end $$;

create or replace function public.wallet_is_admin(p_uid uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id::text = p_uid::text and lower(coalesce(role, '')) in ('admin', 'ceo')) $$;

create or replace function public.wallet_is_exempt(p_uid uuid) returns boolean
language sql stable security definer set search_path = public, auth as
$$ select exists (
     select 1 from public.profiles p
      where p.id::text = p_uid::text
        and (lower(coalesce(p.role, '')) in ('admin', 'ceo')
             or lower(coalesce(p.plan_type, '')) like '%premium%'
             or lower(coalesce(p.plan_type, '')) like '%advanced%'))
   or exists (select 1 from auth.users u where u.id::text = p_uid::text and u.email = 'legalntech@gmail.com') $$;

-- ---------- real wallet balance (port of lib/walletBalance.ts) --------------------------------------
create or replace function public.wallet_balance_of(p_uid uuid) returns numeric
language plpgsql stable security definer set search_path = public as
$$
declare
  v_total numeric := 0;
  v numeric;
begin
  -- wallet_transactions
  select coalesce(sum(case when upper(coalesce(to_jsonb(t) ->> 'type', '')) = 'DEBIT'
                           then -public._wallet_num(to_jsonb(t), 'amount')
                           else  public._wallet_num(to_jsonb(t), 'amount') end), 0)
    into v from public.wallet_transactions t where t.user_id::text = p_uid::text;
  v_total := v_total + v;

  -- APPROVED recharges (not counted twice when the same money is also a wallet_transactions row)
  select coalesce(sum(public._wallet_num(to_jsonb(r), 'amount')), 0) into v
    from public.wallet_recharges r
   where r.user_id::text = p_uid::text and upper(coalesce(to_jsonb(r) ->> 'status', '')) = 'APPROVED'
     and not exists (select 1 from public.wallet_transactions t
                      where t.user_id::text = p_uid::text
                        and (to_jsonb(t) ->> 'id' = to_jsonb(r) ->> 'id'
                             or (public._wallet_num(to_jsonb(t), 'amount') = public._wallet_num(to_jsonb(r), 'amount')
                                 and to_jsonb(t) ->> 'created_at' = to_jsonb(r) ->> 'created_at')));
  v_total := v_total + v;

  -- estimates (debit)
  select coalesce(sum(public._wallet_first(to_jsonb(e), array['user_payment', 'fee_standard', 'amount', 'total_amount'])), 0)
    into v from public.estimates e
   where e.user_id::text = p_uid::text and public._wallet_first(to_jsonb(e), array['user_payment', 'fee_standard', 'amount', 'total_amount']) > 0;
  v_total := v_total - v;

  -- service_records (debit)
  select coalesce(sum(public._wallet_first(to_jsonb(s), array['gateway_fee', 'user_payment', 'user_service_fee', 'fee_standard', 'amount', 'total_amount'])), 0)
    into v from public.service_records s
   where s.user_id::text = p_uid::text and public._wallet_first(to_jsonb(s), array['gateway_fee', 'user_payment', 'user_service_fee', 'fee_standard', 'amount', 'total_amount']) > 0;
  v_total := v_total - v;

  -- partner payouts (settlements = credit, adjustments = debit/credit); table may not exist -> ignored like the app does
  begin
    select coalesce(sum(case
             when upper(coalesce(to_jsonb(pp) ->> 'type', '')) = 'DEBIT' then -abs(public._wallet_first(to_jsonb(pp), array['amount', 'adjusted_amount']))
             when upper(coalesce(to_jsonb(pp) ->> 'type', '')) = 'CREDIT' then abs(public._wallet_first(to_jsonb(pp), array['amount', 'amount_paid']))
             when public._wallet_num(to_jsonb(pp), 'amount_paid') <> 0 and coalesce(to_jsonb(pp) ->> 'type', '') = '' then abs(public._wallet_first(to_jsonb(pp), array['amount', 'amount_paid']))
             when public._wallet_num(to_jsonb(pp), 'adjusted_amount') <> 0 then abs(public._wallet_first(to_jsonb(pp), array['amount', 'adjusted_amount']))
             else 0 end), 0)
      into v from public.partner_payouts pp where pp.user_id::text = p_uid::text;
    v_total := v_total + v;
  exception when undefined_table or undefined_column then
    null;
  end;

  return round(v_total, 2);
end $$;

-- ---------- (1) wallet_recharges guard ----------------------------------------------------------------
create or replace function public.trg_wallet_recharge_guard() returns trigger
language plpgsql security definer set search_path = public as
$$
begin
  if auth.uid() is null or public.wallet_is_admin(auth.uid()) then return NEW; end if;  -- service role / SQL editor / admin
  if TG_OP = 'INSERT' then
    NEW.status := 'PENDING';                       -- a user can only ASK for a recharge
  else
    if to_jsonb(NEW) is distinct from to_jsonb(OLD) then
      raise exception 'WALLET_RECHARGE_LOCKED: only an admin can change a recharge request' using errcode = '42501';
    end if;
  end if;
  return NEW;
end $$;

drop trigger if exists trg_wallet_recharge_guard on public.wallet_recharges;
create trigger trg_wallet_recharge_guard before insert or update on public.wallet_recharges
  for each row execute function public.trg_wallet_recharge_guard();

-- ---------- (2) wallet_transactions: no self-made credits -----------------------------------------------
create or replace function public.trg_wallet_tx_guard() returns trigger
language plpgsql security definer set search_path = public as
$$
begin
  if auth.uid() is null or public.wallet_is_admin(auth.uid()) then return NEW; end if;
  if upper(coalesce(to_jsonb(NEW) ->> 'type', '')) <> 'DEBIT' then
    raise exception 'WALLET_CREDIT_LOCKED: only an admin can add wallet credit' using errcode = '42501';
  end if;
  return NEW;
end $$;

drop trigger if exists trg_wallet_tx_guard on public.wallet_transactions;
create trigger trg_wallet_tx_guard before insert on public.wallet_transactions
  for each row execute function public.trg_wallet_tx_guard();

-- ---------- (3) profiles.wallet_balance can not be edited by hand --------------------------------------
create or replace function public.trg_wallet_profile_balance() returns trigger
language plpgsql security definer set search_path = public as
$$
begin
  if auth.uid() is null then return NEW; end if;
  if NEW.wallet_balance is distinct from OLD.wallet_balance then
    NEW.wallet_balance := public.wallet_balance_of(NEW.id::text::uuid);   -- the app's own "sync" still works, a typed-in number never sticks
  end if;
  return NEW;
end $$;

drop trigger if exists trg_wallet_profile_balance on public.profiles;
create trigger trg_wallet_profile_balance before update on public.profiles
  for each row execute function public.trg_wallet_profile_balance();

-- ---------- (4) a service charge needs real wallet balance -------------------------------------------------
create or replace function public.trg_wallet_enforce_charge() returns trigger
language plpgsql security definer set search_path = public as
$$
declare
  v_uid   uuid := auth.uid();
  v_owner uuid;
  j_new   jsonb := to_jsonb(NEW);
  j_old   jsonb := case when TG_OP = 'UPDATE' then to_jsonb(OLD) else '{}'::jsonb end;
  v_keys  text[];
  v_delta numeric;
  v_bal   numeric;
begin
  if v_uid is null then return NEW; end if;                      -- service role / SQL editor / cron
  if not public.wallet_enforce_enabled() then return NEW; end if;
  if public.wallet_is_exempt(v_uid) then return NEW; end if;     -- admin / CEO / premium / owner acting

  v_owner := nullif(j_new ->> 'user_id', '')::uuid;
  if v_owner is null then v_owner := v_uid; end if;
  if v_owner <> v_uid and public.wallet_is_exempt(v_owner) then return NEW; end if;

  if TG_TABLE_NAME = 'estimates' then
    v_keys := array['user_payment', 'fee_standard', 'amount', 'total_amount'];
  else
    v_keys := array['gateway_fee', 'user_payment', 'user_service_fee', 'fee_standard', 'amount', 'total_amount'];
  end if;

  v_delta := greatest(public._wallet_first(j_new, v_keys), 0) - greatest(public._wallet_first(j_old, v_keys), 0);
  if v_delta <= 0 then return NEW; end if;                       -- no new charge (edit / reprint)

  perform pg_advisory_xact_lock(hashtext('wallet:' || v_owner::text));   -- two parallel requests can not spend the same money
  v_bal := public.wallet_balance_of(v_owner);                    -- an UPDATE's old fee is already inside this number
  if v_bal - v_delta < 0 then
    raise exception 'INSUFFICIENT_WALLET_BALANCE: balance %, new charge %', v_bal, v_delta using errcode = 'P0001';
  end if;
  return NEW;
end $$;

drop trigger if exists trg_wallet_enforce_charge on public.estimates;
create trigger trg_wallet_enforce_charge before insert or update on public.estimates
  for each row execute function public.trg_wallet_enforce_charge();

drop trigger if exists trg_wallet_enforce_charge on public.service_records;
create trigger trg_wallet_enforce_charge before insert or update on public.service_records
  for each row execute function public.trg_wallet_enforce_charge();

-- ---------- these helpers are for the triggers only: nobody can call them over the API (no balance peeking) -----
revoke all on function public.wallet_balance_of(uuid)   from public, anon, authenticated;
revoke all on function public.wallet_is_admin(uuid)     from public, anon, authenticated;
revoke all on function public.wallet_is_exempt(uuid)    from public, anon, authenticated;
revoke all on function public.wallet_enforce_enabled()  from public, anon, authenticated;

notify pgrst, 'reload schema';

-- =====================================================================================================
-- ROLLBACK (removes everything above):
--   drop trigger if exists trg_wallet_recharge_guard  on public.wallet_recharges;
--   drop trigger if exists trg_wallet_tx_guard        on public.wallet_transactions;
--   drop trigger if exists trg_wallet_profile_balance on public.profiles;
--   drop trigger if exists trg_wallet_enforce_charge  on public.estimates;
--   drop trigger if exists trg_wallet_enforce_charge  on public.service_records;
-- =====================================================================================================
