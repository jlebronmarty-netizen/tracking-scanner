-- Persist manifest OCR verification metadata separately from matching canonicalization.
-- Additive after 0001-0007; do not edit or rerun earlier migrations.

do $$
begin
  create type public.manifest_verification_status as enum (
    'VERIFIED',
    'REVIEW_REQUIRED',
    'MANUALLY_CONFIRMED',
    'RECOVERED'
  );
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  create type public.manifest_verification_confidence as enum (
    'HIGH',
    'MEDIUM',
    'REVIEW_REQUIRED'
  );
exception
  when duplicate_object then null;
end
$$;

alter table public.expected_tracking_numbers
  add column if not exists verification_status public.manifest_verification_status,
  add column if not exists verification_confidence public.manifest_verification_confidence,
  add column if not exists verification_method text,
  add column if not exists verification_reason text,
  add column if not exists ocr_observations jsonb not null default '[]'::jsonb,
  add column if not exists source_page_name text,
  add column if not exists source_row_number integer,
  add column if not exists manually_confirmed_at timestamptz,
  add column if not exists manually_confirmed_by uuid references auth.users(id) on delete set null;

update public.expected_tracking_numbers
set verification_status = coalesce(verification_status, 'VERIFIED'),
    verification_confidence = coalesce(verification_confidence, 'MEDIUM'),
    verification_method = coalesce(verification_method, extraction_method),
    verification_reason = coalesce(verification_reason, 'legacy manifest row before OCR verification metadata')
where verification_status is null;

create index if not exists expected_tracking_numbers_verification_idx
  on public.expected_tracking_numbers(session_id, verification_status, source_row_number);

grant usage on type public.manifest_verification_status to authenticated;
grant usage on type public.manifest_verification_confidence to authenticated;

grant update (
  verification_status,
  verification_confidence,
  verification_method,
  verification_reason,
  ocr_observations,
  source_page_name,
  source_row_number,
  manually_confirmed_at,
  manually_confirmed_by
) on table public.expected_tracking_numbers to authenticated;

create or replace function public.confirm_ocr_correction_and_process_scan(
  target_session_id uuid,
  expected_tracking_id_value uuid,
  scan_id_value uuid,
  raw_value text,
  normalized_value text,
  method public.scan_method,
  barcode text default null
)
returns public.physical_scans language plpgsql security definer set search_path = public as $$
declare
  expected_row public.expected_tracking_numbers%rowtype;
  scan_row public.physical_scans%rowtype;
begin
  perform public.assert_session_owner(target_session_id);

  if exists (
    select 1 from public.receiving_sessions
    where id = target_session_id and status in ('COMPLETED', 'CANCELLED')
  ) then
    raise exception 'Completed or cancelled sessions are read-only';
  end if;

  select * into expected_row
  from public.expected_tracking_numbers
  where id = expected_tracking_id_value
    and session_id = target_session_id
    and review_status = 'CONFIRMED'
  for update;

  if expected_row.id is null then
    raise exception 'Expected tracking row not found or not confirmed';
  end if;

  select * into scan_row
  from public.physical_scans
  where id = scan_id_value
    and session_id = target_session_id
  for update;

  if scan_row.id is null then
    raise exception 'Physical scan not found';
  end if;

  insert into public.expected_tracking_corrections (
    session_id,
    expected_tracking_id,
    corrected_from_raw,
    corrected_from_normalized,
    corrected_to_raw,
    corrected_to_normalized,
    physical_scan_id,
    operator_id
  )
  values (
    target_session_id,
    expected_row.id,
    expected_row.tracking_number_raw,
    expected_row.tracking_number_normalized,
    raw_value,
    coalesce(normalized_value, ''),
    scan_row.id,
    auth.uid()
  );

  update public.expected_tracking_numbers
  set tracking_number_raw = raw_value,
      tracking_number_normalized = coalesce(normalized_value, ''),
      carrier = coalesce(carrier, 'USPS'),
      verification_status = 'MANUALLY_CONFIRMED',
      verification_confidence = 'HIGH',
      verification_method = 'OCR_CORRECTION',
      verification_reason = 'operator confirmed OCR correction from physical scan',
      manually_confirmed_at = now(),
      manually_confirmed_by = auth.uid()
  where id = expected_row.id;

  update public.physical_scans
  set tracking_number_raw = raw_value,
      tracking_number_normalized = coalesce(normalized_value, ''),
      raw_scanner_value = raw_value,
      sanitized_scanner_value = coalesce(normalized_value, ''),
      scan_method = method,
      barcode_format = barcode
  where id = scan_row.id
  returning * into scan_row;

  perform public.reconcile_session_after_manifest(target_session_id);

  select * into scan_row
  from public.physical_scans
  where id = scan_id_value;

  return scan_row;
end;
$$;

revoke execute on function public.confirm_ocr_correction_and_process_scan(uuid, uuid, uuid, text, text, public.scan_method, text) from public, anon;
grant execute on function public.confirm_ocr_correction_and_process_scan(uuid, uuid, uuid, text, text, public.scan_method, text) to authenticated;
