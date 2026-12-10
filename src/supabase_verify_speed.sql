-- supabase_verify_speed.sql — makes the public verification portal list fast. Run ONCE in Supabase -> SQL Editor (safe to run again).
create index if not exists estimates_created_at_idx        on public.estimates       (created_at desc);
create index if not exists estimates_ref_no_idx            on public.estimates       (ref_no);
create index if not exists service_records_created_at_idx  on public.service_records (created_at desc);
create index if not exists service_records_ref_no_idx      on public.service_records (ref_no);
create index if not exists service_records_case_type_idx   on public.service_records (case_type, created_at desc);
analyze public.estimates;
analyze public.service_records;
