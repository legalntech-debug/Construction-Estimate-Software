-- =====================================================================================================
-- supabase_case_refund.sql  —  "CASE REFUND": a wrongly charged case is refunded into the user's WALLET
-- Run ONCE in Supabase -> SQL Editor (safe to run again).
--
-- (The older "wallet_refund_requests" table = withdrawing unused balance to a bank account. It is NOT touched.)
--
-- Flow
--   user (wallet ledger -> "Case Refund")  ->  request_case_refund()      status PENDING
--   admin (admin dashboard -> "Case refunds") ->  process_case_refund()    APPROVED (+ wallet credit) / REJECTED (+ remark)
--
-- Loop-hole protection (all enforced IN THE DATABASE, the website only shows it):
--   * request only within 12 hours of the case being created (server clock)
--   * only the owner of the case; the refund amount is calculated from the ledger debit of that case, never typed by the user
--   * ONE request per case, ever (unique index) -> no second / repeated refund, a rejection is final
--   * max 2 requests per user in any 24 hours (rejected ones count too)
--   * approve / reject only by an admin, only while PENDING, row-locked -> double click / two admins can not pay twice
--   * the wallet credit and the status change happen in ONE transaction (all or nothing)
--   * while a request is PENDING or APPROVED the case is LOCKED: a normal user can not edit / re-save / reopen-and-save it
--   * users can read their own requests but can not insert / update / delete anything directly
-- =====================================================================================================

create table if not exists public.case_refund_requests (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null,
  ref_no           text not null,
  source_table     text not null check (source_table in ('estimates', 'service_records')),
  case_type        text,
  customer_name    text,
  amount           numeric(12,2) not null check (amount > 0),
  case_created_at  timestamptz not null,
  reason           text not null check (char_length(btrim(reason)) between 10 and 1000),
  case_snapshot    jsonb,
  status           text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  admin_id         uuid,
  admin_remark     text,
  processed_at     timestamptz,
  credit_ref_no    text,
  user_name        text,
  user_code        text,
  user_mobile      text,
  created_at       timestamptz not null default now()
);

alter table public.case_refund_requests add column if not exists auto_reason text;   -- set only for system-verified automatic refunds

-- ONE request per case, ever
create unique index if not exists case_refund_requests_ref_uidx on public.case_refund_requests (lower(ref_no));
create index if not exists case_refund_requests_user_idx   on public.case_refund_requests (user_id, created_at desc);
create index if not exists case_refund_requests_status_idx on public.case_refund_requests (status, created_at desc);

-- ---------- helpers (private) ---------------------------------------------------------------------------
create or replace function public._case_refund_num(j jsonb, k text) returns numeric
language sql immutable as
$$ select case
     when jsonb_typeof(j -> k) = 'number' then (j ->> k)::numeric
     when jsonb_typeof(j -> k) = 'string' and (j ->> k) ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$' then (j ->> k)::numeric
     else 0 end $$;

-- first non-zero of the given keys (same rule as the wallet ledger:  a || b || c || 0)
create or replace function public._case_refund_fee(j jsonb, keys text[]) returns numeric
language plpgsql immutable as
$$ declare k text; v numeric;
begin
  foreach k in array keys loop
    v := public._case_refund_num(j, k);
    if v <> 0 then return v; end if;
  end loop;
  return 0;
end $$;

create or replace function public._case_refund_is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles p where p.id::text = auth.uid()::text and lower(coalesce(p.role, '')) = 'admin') $$;

-- amount (= what the wallet ledger debited for this case), first creation time and a small snapshot
create or replace function public._case_refund_load(p_source text, p_ref text, p_uid uuid)
returns table (amount numeric, created_at timestamptz, case_type text, customer_name text, snapshot jsonb)
language plpgsql stable security definer set search_path = public as
$$
declare
  v_rows jsonb;
begin
  if p_source = 'estimates' then
    select coalesce(jsonb_agg(to_jsonb(e) order by (to_jsonb(e) ->> 'created_at')), '[]'::jsonb) into v_rows
      from public.estimates e
     where lower(e.ref_no) = lower(p_ref) and e.user_id::text = p_uid::text
       and public._case_refund_fee(to_jsonb(e), array['user_payment', 'fee_standard', 'amount', 'total_amount']) > 0;
  elsif p_source = 'service_records' then
    select coalesce(jsonb_agg(to_jsonb(s) order by (to_jsonb(s) ->> 'created_at')), '[]'::jsonb) into v_rows
      from public.service_records s
     where lower(s.ref_no) = lower(p_ref) and s.user_id::text = p_uid::text
       and public._case_refund_fee(to_jsonb(s), array['gateway_fee', 'user_payment', 'user_service_fee', 'fee_standard', 'amount', 'total_amount']) > 0;
  else
    return;
  end if;

  if jsonb_array_length(v_rows) = 0 then return; end if;

  return query
  select
    (select sum(public._case_refund_fee(r, case when p_source = 'estimates'
            then array['user_payment', 'fee_standard', 'amount', 'total_amount']
            else array['gateway_fee', 'user_payment', 'user_service_fee', 'fee_standard', 'amount', 'total_amount'] end))
       from jsonb_array_elements(v_rows) r)::numeric,
    (select min((r ->> 'created_at')::timestamptz) from jsonb_array_elements(v_rows) r),
    coalesce(v_rows -> 0 ->> 'estimate_type', v_rows -> 0 ->> 'case_type', ''),
    coalesce(v_rows -> 0 ->> 'customer_name', ''),
    jsonb_strip_nulls(jsonb_build_object(
      'ref_no',              v_rows -> 0 ->> 'ref_no',
      'customer_name',       v_rows -> 0 ->> 'customer_name',
      'client_name',         v_rows -> 0 ->> 'client_name',
      'representative',      v_rows -> 0 ->> 'representative',
      'property_address',    v_rows -> 0 ->> 'property_address',
      'plot_area',           v_rows -> 0 ->> 'plot_area',
      'total_builtup_area',  v_rows -> 0 ->> 'total_builtup_area',
      'payment_status',      v_rows -> 0 ->> 'payment_status',
      'razorpay_payment_id', v_rows -> 0 ->> 'razorpay_payment_id',
      'razorpay_order_id',   v_rows -> 0 ->> 'razorpay_order_id',
      'rows_found',          jsonb_array_length(v_rows),
      'created_at',          v_rows -> 0 ->> 'created_at'));
end $$;

-- ---------- 1) which of MY cases can still be refunded (last 12 hours) -------------------------------------
create or replace function public.list_refundable_cases() returns jsonb
language plpgsql stable security definer set search_path = public as
$$
declare
  v_uid uuid := auth.uid();
  v_out jsonb := '[]'::jsonb;
  r record;
  l record;
begin
  if v_uid is null then raise exception 'NOT_LOGGED_IN' using errcode = '28000'; end if;

  for r in
    select 'estimates'::text as src, e.ref_no as ref, (to_jsonb(e) ->> 'created_at')::timestamptz as ts
      from public.estimates e
     where e.user_id::text = v_uid::text and (to_jsonb(e) ->> 'created_at')::timestamptz > now() - interval '12 hours'
    union
    select 'service_records', s.ref_no, (to_jsonb(s) ->> 'created_at')::timestamptz
      from public.service_records s
     where s.user_id::text = v_uid::text and (to_jsonb(s) ->> 'created_at')::timestamptz > now() - interval '12 hours'
  loop
    continue when r.ref is null;
    select * into l from public._case_refund_load(r.src, r.ref, v_uid);
    continue when l.amount is null or l.amount <= 0;
    continue when v_out @> jsonb_build_array(jsonb_build_object('ref_no', r.ref));
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'ref_no', r.ref, 'source', r.src, 'case_type', l.case_type, 'customer_name', l.customer_name,
      'amount', l.amount, 'created_at', l.created_at, 'expires_at', l.created_at + interval '12 hours',
      'request_status', (select q.status from public.case_refund_requests q where lower(q.ref_no) = lower(r.ref) limit 1)));
  end loop;

  return v_out;
end $$;

-- ---------- 2) user asks for a refund -------------------------------------------------------------------
create or replace function public.request_case_refund(p_source text, p_ref_no text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare
  v_uid    uuid := auth.uid();
  v_ref    text := btrim(coalesce(p_ref_no, ''));
  v_reason text := btrim(coalesce(p_reason, ''));
  l        record;
  v_prof   jsonb;
  v_id     uuid;
begin
  if v_uid is null then raise exception 'NOT_LOGGED_IN' using errcode = '28000'; end if;
  if v_ref = '' then raise exception 'REF_REQUIRED: select the case'; end if;
  if char_length(v_reason) < 10 then raise exception 'REASON_TOO_SHORT: please explain the problem (at least 10 characters)'; end if;
  if char_length(v_reason) > 1000 then raise exception 'REASON_TOO_LONG: maximum 1000 characters'; end if;
  if p_source not in ('estimates', 'service_records') then raise exception 'INVALID_SOURCE'; end if;

  perform pg_advisory_xact_lock(hashtext('case_refund:' || lower(v_ref)));

  if exists (select 1 from public.case_refund_requests where lower(ref_no) = lower(v_ref)) then
    raise exception 'REFUND_ALREADY_REQUESTED: a refund request already exists for this case';
  end if;

  -- max 2 requests per user in any 24 hours (rejected ones count too) -> no mis-use
  if (select count(*) from public.case_refund_requests where user_id = v_uid and auto_reason is null and created_at > now() - interval '24 hours') >= 2 then
    raise exception 'DAILY_LIMIT: maximum 2 refund requests are allowed in 24 hours';
  end if;

  select * into l from public._case_refund_load(p_source, v_ref, v_uid);   -- only the OWNER's own record is ever found
  if l.amount is null or l.amount <= 0 then
    raise exception 'CASE_NOT_FOUND: no paid case with this reference was found on your account';
  end if;
  if now() - l.created_at > interval '12 hours' then
    raise exception 'REFUND_WINDOW_EXPIRED: refund can be requested only within 12 hours of creating the case';
  end if;

  select to_jsonb(p) into v_prof from public.profiles p where p.id::text = v_uid::text;

  insert into public.case_refund_requests
    (user_id, ref_no, source_table, case_type, customer_name, amount, case_created_at, reason, case_snapshot,
     user_name, user_code, user_mobile)
  values
    (v_uid, v_ref, p_source, nullif(l.case_type, ''), nullif(l.customer_name, ''), l.amount, l.created_at, v_reason, l.snapshot,
     coalesce(v_prof ->> 'full_name', v_prof ->> 'name'),
     v_prof ->> 'user_code',
     coalesce(v_prof ->> 'mobile', v_prof ->> 'mobile_number', v_prof ->> 'phone'))
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'amount', l.amount, 'status', 'PENDING');
exception when unique_violation then
  raise exception 'REFUND_ALREADY_REQUESTED: a refund request already exists for this case';
end $$;

-- ---------- 3) admin approves / rejects ---------------------------------------------------------------------
create or replace function public.process_case_refund(p_id uuid, p_action text, p_remark text) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare
  v_admin  uuid := auth.uid();
  v_action text := upper(btrim(coalesce(p_action, '')));
  v_remark text := btrim(coalesce(p_remark, ''));
  q        public.case_refund_requests%rowtype;
  l        record;
  v_amount numeric;
  v_credit text;
begin
  if v_admin is null or not public._case_refund_is_admin() then
    raise exception 'ADMIN_ONLY' using errcode = '42501';
  end if;
  if v_action not in ('APPROVE', 'REJECT') then raise exception 'INVALID_ACTION'; end if;
  if v_action = 'REJECT' and char_length(v_remark) < 5 then
    raise exception 'REMARK_REQUIRED: write the reason for rejection (at least 5 characters)';
  end if;
  if char_length(v_remark) > 1000 then raise exception 'REMARK_TOO_LONG'; end if;

  select * into q from public.case_refund_requests where id = p_id for update;      -- row lock: nobody else can process it now
  if not found then raise exception 'REQUEST_NOT_FOUND'; end if;
  if q.status <> 'PENDING' then raise exception 'ALREADY_PROCESSED: this request is already %', q.status; end if;
  if q.user_id::text = v_admin::text then raise exception 'SELF_APPROVAL_BLOCKED: an admin can not process his own refund request'; end if;

  if v_action = 'REJECT' then
    update public.case_refund_requests
       set status = 'REJECTED', admin_id = v_admin, admin_remark = v_remark, processed_at = now()
     where id = q.id;
    return jsonb_build_object('id', q.id, 'status', 'REJECTED');
  end if;

  -- APPROVE: re-read what this case really cost; never credit more than that (nor more than requested)
  select * into l from public._case_refund_load(q.source_table, q.ref_no, q.user_id);
  if l.amount is null or l.amount <= 0 then
    raise exception 'CASE_NOT_FOUND: the paid record of this case no longer exists - reject the request instead';
  end if;
  v_amount := least(q.amount, l.amount);

  v_credit := 'CASE-REFUND-' || upper(substr(q.id::text, 1, 8));
  if exists (select 1 from public.wallet_transactions w where w.ref_no = v_credit) then
    raise exception 'ALREADY_CREDITED: wallet credit for this request already exists';
  end if;

  insert into public.wallet_transactions (user_id, ref_no, type, amount, description, created_at)
  values (q.user_id, v_credit, 'CREDIT', v_amount,
          'Case refund approved - Ref ' || q.ref_no || case when v_remark <> '' then ' (' || v_remark || ')' else '' end,
          now());

  -- cached balance (the app recalculates the exact figure from the ledger on the next sync)
  update public.profiles set wallet_balance = coalesce(wallet_balance, 0) + v_amount where id::text = q.user_id::text;

  update public.case_refund_requests
     set status = 'APPROVED', admin_id = v_admin, admin_remark = nullif(v_remark, ''), processed_at = now(),
         amount = v_amount, credit_ref_no = v_credit
   where id = q.id;

  return jsonb_build_object('id', q.id, 'status', 'APPROVED', 'amount', v_amount, 'credit_ref_no', v_credit);
end $$;

-- ---------- 4) a case with a PENDING / APPROVED refund is locked for normal users -------------------------
create or replace function public.trg_case_refund_lock() returns trigger
language plpgsql security definer set search_path = public as
$$
declare v_ref text := to_jsonb(OLD) ->> 'ref_no';
begin
  if auth.uid() is null or public._case_refund_is_admin() then
    return case when TG_OP = 'DELETE' then OLD else NEW end;
  end if;
  if v_ref is not null and exists (
       select 1 from public.case_refund_requests q
        where lower(q.ref_no) = lower(v_ref) and q.status in ('PENDING', 'APPROVED')) then
    raise exception 'CASE_REFUND_LOCKED: this case has a refund request, it can not be changed' using errcode = '42501';
  end if;
  return case when TG_OP = 'DELETE' then OLD else NEW end;
end $$;

drop trigger if exists trg_case_refund_lock on public.estimates;
create trigger trg_case_refund_lock before update or delete on public.estimates
  for each row execute function public.trg_case_refund_lock();
drop trigger if exists trg_case_refund_lock on public.service_records;
create trigger trg_case_refund_lock before update or delete on public.service_records
  for each row execute function public.trg_case_refund_lock();
do $$ begin
  if to_regclass('public.mis_records') is not null then
    execute 'drop trigger if exists trg_case_refund_lock on public.mis_records';
    execute 'create trigger trg_case_refund_lock before update or delete on public.mis_records
             for each row execute function public.trg_case_refund_lock()';
  end if;
end $$;

-- ---------- public verification page: refunded cases must not be shown there ------------------------------
create or replace function public.refunded_refs() returns text[]
language sql stable security definer set search_path = public as
$$ select coalesce(array_agg(lower(ref_no)), '{}') from public.case_refund_requests where status = 'APPROVED' $$;
revoke all on function public.refunded_refs() from public;
grant execute on function public.refunded_refs() to anon, authenticated;

-- ---------- access: read-only for users, everything else only through the functions above -------------------
alter table public.case_refund_requests enable row level security;
drop policy if exists case_refund_select_own on public.case_refund_requests;
create policy case_refund_select_own on public.case_refund_requests
  for select to authenticated using (user_id = auth.uid() or public._case_refund_is_admin());

revoke all on public.case_refund_requests from anon, authenticated;
grant select on public.case_refund_requests to authenticated;

revoke all on function public.list_refundable_cases()                    from public, anon;
revoke all on function public.request_case_refund(text, text, text)      from public, anon;
revoke all on function public.process_case_refund(uuid, text, text)      from public, anon;
revoke all on function public._case_refund_load(text, text, uuid)        from public, anon, authenticated;
revoke all on function public._case_refund_is_admin()                    from public, anon;
grant execute on function public.list_refundable_cases()                 to authenticated;
grant execute on function public.request_case_refund(text, text, text)   to authenticated;
grant execute on function public.process_case_refund(uuid, text, text)   to authenticated;
grant execute on function public._case_refund_is_admin()                 to authenticated;

notify pgrst, 'reload schema';

-- ROLLBACK:
--   drop trigger if exists trg_case_refund_lock on public.estimates;
--   drop trigger if exists trg_case_refund_lock on public.service_records;
--   drop trigger if exists trg_case_refund_lock on public.mis_records;
--   (table public.case_refund_requests keeps the history; drop it only if you really want to delete it)
