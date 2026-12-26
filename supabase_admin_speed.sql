-- Speed-up indexes for the admin dashboard, dashboard and ledger.
-- Safe to run more than once: each index is created only when its table AND columns exist.
-- Run in the Supabase SQL editor.

do $$
declare
  spec text[];
  specs text[][] := array[
    -- table, index name, column list
    array['estimates',          'idx_estimates_created_id',        'created_at desc, id desc'],
    array['estimates',          'idx_estimates_user_created',      'user_id, created_at desc'],
    array['service_records',    'idx_service_records_created_id',  'created_at desc, id desc'],
    array['service_records',    'idx_service_records_user_created','user_id, created_at desc'],
    array['service_records',    'idx_service_records_rzp',         'razorpay_payment_id'],
    array['mis_records',        'idx_mis_records_created_date',    'created_date desc'],
    array['mis_records',        'idx_mis_records_user',            'user_id'],
    array['wallet_transactions','idx_wallet_tx_created_id',        'created_at desc, id desc'],
    array['wallet_transactions','idx_wallet_tx_user_created',      'user_id, created_at desc'],
    array['wallet_recharges',   'idx_wallet_recharges_created_id', 'created_at desc, id desc'],
    array['wallet_recharges',   'idx_wallet_recharges_status',     'status'],
    array['wallet_recharges',   'idx_wallet_recharges_user',       'user_id, created_at desc'],
    array['wallet_refund_requests','idx_wallet_refunds_created_id','created_at desc, id desc'],
    array['audit_logs',         'idx_audit_logs_created',          'created_at desc'],
    array['case_refund_requests','idx_case_refunds_status',        'status']
  ];
  cols text;
  col text;
  ok boolean;
begin
  foreach spec slice 1 in array specs loop
    ok := to_regclass('public.' || spec[1]) is not null;
    if ok then
      -- every column named in the list must exist
      foreach col in array regexp_split_to_array(regexp_replace(spec[3], '\s+(asc|desc)', '', 'gi'), '\s*,\s*') loop
        if not exists (
          select 1 from information_schema.columns
          where table_schema = 'public' and table_name = spec[1] and column_name = trim(col)
        ) then ok := false; end if;
      end loop;
    end if;
    if ok then
      execute format('create index if not exists %I on public.%I (%s)', spec[2], spec[1], spec[3]);
    end if;
  end loop;
end $$;

analyze;
