-- =====================================================================================================
-- supabase_auto_refund.sql  —  AUTOMATIC refund of payments that were taken but gave the user nothing.
-- Run AFTER supabase_case_refund.sql (needs its table + helpers). Safe to run again.
--
-- The system refunds ONLY what it can verify itself. The user can not ask for it and can not trigger it for a normal case:
--   DUPLICATE   the same user, same case data (type, customer, address, areas, floors / form), charged twice within 3 minutes
--               (double click / double tap)  -> the LATER charge is refunded, the first one stays = no revenue loss.
--   INCOMPLETE  a paid record that is completely empty (no customer, no address, no area, no floors, no form data)
--               = the user was charged but nothing was generated.
-- Every case that has real content is never touched. Controls:
--   * only own records, only last 48 hours, premium / exempt accounts are skipped (they are not charged from the wallet)
--   * max 3 automatic refunds per user per 24 hours, one refund per case ever (unique index of the refund table)
--   * the refunded case is excluded from revenue / verification / profit (same as an approved case refund) and locked
--   * the credit goes into the wallet ledger as "Case refund" with the reason, visible to the admin in "Case refunds"
-- =====================================================================================================

create or replace function public._case_refund_dupkey(j jsonb) returns text
language sql immutable as
$$ select lower(coalesce(nullif(j ->> 'estimate_type', ''), j ->> 'case_type', '')) || '|' ||
          lower(btrim(coalesce(j ->> 'customer_name', ''))) || '|' ||
          lower(btrim(coalesce(j ->> 'property_address', ''))) || '|' ||
          public._case_refund_num(j, 'total_builtup_area') || '|' || public._case_refund_num(j, 'plot_area') || '|' ||
          md5(coalesce(j ->> 'floor_details', '') || coalesce(j ->> 'form_snapshot', '')) $$;

create or replace function public._case_refund_is_empty(j jsonb) returns boolean
language sql immutable as
$$ select lower(btrim(coalesce(j ->> 'customer_name', ''))) in ('', 'guest', 'n/a')
      and lower(btrim(coalesce(j ->> 'client_name', ''))) in ('', 'n/a')
      and btrim(coalesce(j ->> 'property_address', '')) = ''
      and public._case_refund_num(j, 'total_builtup_area') = 0
      and public._case_refund_num(j, 'total_construction_cost') = 0
      and coalesce(nullif(j ->> 'floor_details', ''), '{}') in ('{}', 'null', '[]', '""')
      and coalesce(nullif(j ->> 'form_snapshot', ''), '{}') in ('{}', 'null', '[]', '""') $$;

-- let the system (and only the system, for exactly this reference) add the wallet credit
do $outer$
begin
  if to_regprocedure('public.trg_wallet_tx_guard()') is not null then
    execute $g$
      create or replace function public.trg_wallet_tx_guard() returns trigger
      language plpgsql security definer set search_path = public as
      $f$
      declare v_ref text := to_jsonb(NEW) ->> 'ref_no';
      begin
        if auth.uid() is null or public.wallet_is_admin(auth.uid()) then return NEW; end if;
        if v_ref like 'CASE-REFUND-%' and current_setting('app.case_refund_credit', true) = v_ref then return NEW; end if;
        if upper(coalesce(to_jsonb(NEW) ->> 'type', '')) <> 'DEBIT' then
          raise exception 'WALLET_CREDIT_LOCKED: only an admin can add wallet credit' using errcode = '42501';
        end if;
        return NEW;
      end $f$ $g$;
  end if;
end $outer$;

create or replace function public.auto_refund_scan() returns jsonb
language plpgsql security definer set search_path = public as
$$
declare
  v_uid    uuid := auth.uid();
  v_out    jsonb := '[]'::jsonb;
  v_cnt    int;
  v_ex     boolean := false;
  r        record;
  l        record;
  v_reason text;
  v_why    text;
  v_credit text;
  v_id     uuid;
  v_prof   jsonb;
  v_dup    boolean;
begin
  if v_uid is null then raise exception 'NOT_LOGGED_IN' using errcode = '28000'; end if;
  perform pg_advisory_xact_lock(hashtext('auto_refund:' || v_uid::text));

  if to_regprocedure('public.wallet_is_exempt(uuid)') is not null then
    execute 'select public.wallet_is_exempt($1)' into v_ex using v_uid;
    if coalesce(v_ex, false) then return v_out; end if;
  end if;

  select count(*) into v_cnt from public.case_refund_requests
   where user_id = v_uid and auto_reason is not null and created_at > now() - interval '24 hours';
  if v_cnt >= 3 then return v_out; end if;

  select to_jsonb(p) into v_prof from public.profiles p where p.id::text = v_uid::text;

  for r in
    select * from (
      select 'estimates'::text as src, e.ref_no as ref, to_jsonb(e) as j, (to_jsonb(e) ->> 'created_at')::timestamptz as ts
        from public.estimates e where e.user_id::text = v_uid::text
      union all
      select 'service_records', s.ref_no, to_jsonb(s), (to_jsonb(s) ->> 'created_at')::timestamptz
        from public.service_records s where s.user_id::text = v_uid::text
    ) x
    where x.ts > now() - interval '48 hours' and x.ref is not null
    order by x.ts
  loop
    exit when v_cnt >= 3;
    continue when exists (select 1 from public.case_refund_requests q where lower(q.ref_no) = lower(r.ref));

    select * into l from public._case_refund_load(r.src, r.ref, v_uid);
    continue when l.amount is null or l.amount <= 0;

    v_reason := null;

    -- 1) nothing was generated at all
    if public._case_refund_is_empty(r.j) then
      v_reason := 'INCOMPLETE';
      v_why := 'Charged but the service has no data / output (empty record).';
    else
      -- 2) the same case charged twice within 3 minutes: refund only the LATER one
      if r.src = 'estimates' then
        select exists (
          select 1 from public.estimates e2
           where e2.user_id::text = v_uid::text and lower(e2.ref_no) <> lower(r.ref)
             and (to_jsonb(e2) ->> 'created_at')::timestamptz < r.ts
             and r.ts - (to_jsonb(e2) ->> 'created_at')::timestamptz <= interval '3 minutes'
             and public._case_refund_fee(to_jsonb(e2), array['user_payment', 'fee_standard', 'amount', 'total_amount']) > 0
             and public._case_refund_dupkey(to_jsonb(e2)) = public._case_refund_dupkey(r.j)
        ) into v_dup;
      else
        select exists (
          select 1 from public.service_records s2
           where s2.user_id::text = v_uid::text and lower(s2.ref_no) <> lower(r.ref)
             and (to_jsonb(s2) ->> 'created_at')::timestamptz < r.ts
             and r.ts - (to_jsonb(s2) ->> 'created_at')::timestamptz <= interval '3 minutes'
             and public._case_refund_fee(to_jsonb(s2), array['gateway_fee', 'user_payment', 'user_service_fee', 'fee_standard', 'amount', 'total_amount']) > 0
             and public._case_refund_dupkey(to_jsonb(s2)) = public._case_refund_dupkey(r.j)
        ) into v_dup;
      end if;
      if v_dup then
        v_reason := 'DUPLICATE';
        v_why := 'Same case was charged twice within 3 minutes (double click). The first charge is kept, this one is refunded.';
      end if;
    end if;

    continue when v_reason is null;

    v_credit := 'CASE-REFUND-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    perform set_config('app.case_refund_credit', v_credit, true);   -- transaction-local, exactly this reference

    insert into public.case_refund_requests
      (user_id, ref_no, source_table, case_type, customer_name, amount, case_created_at, reason, case_snapshot,
       status, admin_remark, processed_at, credit_ref_no, auto_reason, user_name, user_code, user_mobile)
    values
      (v_uid, r.ref, r.src, nullif(l.case_type, ''), nullif(l.customer_name, ''), l.amount, l.created_at,
       'AUTO ' || v_reason || ': ' || v_why, l.snapshot,
       'APPROVED', 'Verified and refunded automatically by the system (' || v_reason || ')', now(), v_credit, v_reason,
       coalesce(v_prof ->> 'full_name', v_prof ->> 'name'), v_prof ->> 'user_code',
       coalesce(v_prof ->> 'mobile', v_prof ->> 'mobile_number', v_prof ->> 'phone'))
    returning id into v_id;

    insert into public.wallet_transactions (user_id, ref_no, type, amount, description, created_at)
    values (v_uid, v_credit, 'CREDIT', l.amount,
            'Case refund (auto, ' || lower(v_reason) || ') - Ref ' || r.ref, now());

    update public.profiles set wallet_balance = coalesce(wallet_balance, 0) + l.amount where id::text = v_uid::text;

    v_cnt := v_cnt + 1;
    v_out := v_out || jsonb_build_array(jsonb_build_object('ref_no', r.ref, 'amount', l.amount, 'reason', v_reason, 'note', v_why));
  end loop;

  return v_out;
end $$;

revoke all on function public.auto_refund_scan() from public, anon;
grant execute on function public.auto_refund_scan() to authenticated;
notify pgrst, 'reload schema';
