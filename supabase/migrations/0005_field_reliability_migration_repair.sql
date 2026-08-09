-- Safe additive repair for a partially attempted 0004 migration.
--
-- The original 0004 backfilled every physical_scans row, which correctly trips
-- the completed-session immutability trigger for historical completed sessions.
-- This repair keeps completed and cancelled scan rows untouched.

do $$
begin
  create type public.manifest_override_type as enum ('CONTINUE_WITH_UNRESOLVED', 'NO_PHYSICAL_ROW');
exception
  when duplicate_object then null;
end
$$;

do $$
begin
  create type public.expected_correction_type as enum ('OCR_CORRECTION');
exception
  when duplicate_object then null;
end
$$;

alter table public.physical_scans
  add column if not exists raw_scanner_value text,
  add column if not exists sanitized_scanner_value text;

alter table public.physical_scans
  alter column raw_scanner_value set default '',
  alter column sanitized_scanner_value set default '';

-- Backfill only mutable in-progress rows. Completed historical scan rows may
-- remain null and are read with application-level fallback.
update public.physical_scans ps
set raw_scanner_value = coalesce(ps.raw_scanner_value, ps.tracking_number_raw),
    sanitized_scanner_value = coalesce(ps.sanitized_scanner_value, ps.tracking_number_normalized)
from public.receiving_sessions s
where s.id = ps.session_id
  and s.status not in ('COMPLETED', 'CANCELLED')
  and (ps.raw_scanner_value is null or ps.sanitized_scanner_value is null);

create table if not exists public.manifest_import_overrides (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.receiving_sessions(id) on delete cascade,
  override_type public.manifest_override_type not null,
  page_name text not null,
  row_number integer,
  prior_ocr_state text not null,
  note text,
  operator_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.expected_tracking_corrections (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.receiving_sessions(id) on delete cascade,
  expected_tracking_id uuid not null references public.expected_tracking_numbers(id) on delete cascade,
  correction_type public.expected_correction_type not null default 'OCR_CORRECTION',
  corrected_from_raw text not null,
  corrected_from_normalized text not null,
  corrected_to_raw text not null,
  corrected_to_normalized text not null,
  physical_scan_id uuid references public.physical_scans(id) on delete set null,
  operator_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists manifest_import_overrides_session_idx
  on public.manifest_import_overrides(session_id, created_at desc);
create index if not exists expected_tracking_corrections_session_idx
  on public.expected_tracking_corrections(session_id, created_at desc);
create index if not exists expected_tracking_corrections_expected_tracking_idx
  on public.expected_tracking_corrections(expected_tracking_id);
create index if not exists expected_tracking_corrections_physical_scan_idx
  on public.expected_tracking_corrections(physical_scan_id);

alter table public.manifest_import_overrides enable row level security;
alter table public.expected_tracking_corrections enable row level security;

drop policy if exists manifest_overrides_owner_select on public.manifest_import_overrides;
create policy manifest_overrides_owner_select on public.manifest_import_overrides
  for select using (
    exists (select 1 from public.receiving_sessions s where s.id = session_id and s.user_id = auth.uid())
  );

drop policy if exists corrections_owner_select on public.expected_tracking_corrections;
create policy corrections_owner_select on public.expected_tracking_corrections
  for select using (
    exists (select 1 from public.receiving_sessions s where s.id = session_id and s.user_id = auth.uid())
  );

create or replace function public.record_manifest_override(
  target_session_id uuid,
  override_type_value public.manifest_override_type,
  page_name_value text,
  row_number_value integer,
  prior_ocr_state_value text,
  note_value text default null
)
returns public.manifest_import_overrides language plpgsql security definer set search_path = public as $$
declare
  inserted_override public.manifest_import_overrides%rowtype;
begin
  perform public.assert_session_owner(target_session_id);

  if exists (
    select 1 from public.receiving_sessions
    where id = target_session_id and status in ('COMPLETED', 'CANCELLED')
  ) then
    raise exception 'Completed or cancelled sessions are read-only';
  end if;

  insert into public.manifest_import_overrides (
    session_id,
    override_type,
    page_name,
    row_number,
    prior_ocr_state,
    note,
    operator_id
  )
  values (
    target_session_id,
    override_type_value,
    page_name_value,
    row_number_value,
    prior_ocr_state_value,
    note_value,
    auth.uid()
  )
  returning * into inserted_override;

  return inserted_override;
end;
$$;

create or replace function public.process_physical_scan(
  target_session_id uuid,
  raw_value text,
  normalized_value text,
  method public.scan_method,
  barcode text default null
)
returns public.physical_scans language plpgsql security definer set search_path = public as $$
declare
  expected_row public.expected_tracking_numbers%rowtype;
  previous_match_count integer;
  inserted_scan public.physical_scans%rowtype;
  resolved_status public.match_status;
begin
  perform public.assert_session_owner(target_session_id);

  if exists (
    select 1 from public.receiving_sessions
    where id = target_session_id and status in ('COMPLETED', 'CANCELLED')
  ) then
    raise exception 'Completed or cancelled sessions are read-only';
  end if;

  if normalized_value is null or length(trim(normalized_value)) < 4 then
    resolved_status := 'INVALID';
  else
    select * into expected_row
    from public.expected_tracking_numbers
    where session_id = target_session_id
      and review_status = 'CONFIRMED'
      and public.usps_tracking_equivalent(tracking_number_normalized, normalized_value)
    order by case when tracking_number_normalized = normalized_value then 0 else 1 end, sequence_number nulls last, created_at
    limit 1;

    if expected_row.id is null then
      resolved_status := 'UNEXPECTED';
    else
      select count(*) into previous_match_count
      from public.physical_scans
      where session_id = target_session_id
        and expected_tracking_id = expected_row.id
        and match_status = 'MATCHED';

      if previous_match_count > 0 then
        resolved_status := 'DUPLICATE';
      else
        resolved_status := 'MATCHED';
      end if;
    end if;
  end if;

  insert into public.physical_scans (
    session_id,
    tracking_number_raw,
    tracking_number_normalized,
    raw_scanner_value,
    sanitized_scanner_value,
    scan_method,
    barcode_format,
    match_status,
    expected_tracking_id
  )
  values (
    target_session_id,
    raw_value,
    coalesce(normalized_value, ''),
    raw_value,
    coalesce(normalized_value, ''),
    method,
    barcode,
    resolved_status,
    case when expected_row.id is null then null else expected_row.id end
  )
  returning * into inserted_scan;

  update public.receiving_sessions
  set status = case when status = 'READY' then 'SCANNING' else status end
  where id = target_session_id and status <> 'COMPLETED';

  perform public.refresh_session_counts(target_session_id);
  return inserted_scan;
end;
$$;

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
  previous_match_count integer;
  resolved_status public.match_status;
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
      carrier = coalesce(carrier, 'USPS')
  where id = expected_row.id;

  select count(*) into previous_match_count
  from public.physical_scans
  where session_id = target_session_id
    and expected_tracking_id = expected_row.id
    and match_status = 'MATCHED'
    and id <> scan_row.id;

  resolved_status := case when previous_match_count > 0 then 'DUPLICATE' else 'MATCHED' end;

  update public.physical_scans
  set tracking_number_raw = raw_value,
      tracking_number_normalized = coalesce(normalized_value, ''),
      raw_scanner_value = raw_value,
      sanitized_scanner_value = coalesce(normalized_value, ''),
      scan_method = method,
      barcode_format = barcode,
      match_status = resolved_status,
      expected_tracking_id = expected_row.id
  where id = scan_row.id
  returning * into scan_row;

  perform public.refresh_session_counts(target_session_id);
  return scan_row;
end;
$$;

grant usage on schema public to authenticated;
grant usage on type public.manifest_override_type to authenticated;
grant usage on type public.expected_correction_type to authenticated;

revoke all on table public.manifest_import_overrides from anon, public;
revoke all on table public.expected_tracking_corrections from anon, public;
grant select on table public.manifest_import_overrides to authenticated;
grant select on table public.expected_tracking_corrections to authenticated;

revoke execute on function public.record_manifest_override(uuid, public.manifest_override_type, text, integer, text, text) from public, anon;
revoke execute on function public.process_physical_scan(uuid, text, text, public.scan_method, text) from public, anon;
revoke execute on function public.confirm_ocr_correction_and_process_scan(uuid, uuid, uuid, text, text, public.scan_method, text) from public, anon;
grant execute on function public.record_manifest_override(uuid, public.manifest_override_type, text, integer, text, text) to authenticated;
grant execute on function public.process_physical_scan(uuid, text, text, public.scan_method, text) to authenticated;
grant execute on function public.confirm_ocr_correction_and_process_scan(uuid, uuid, uuid, text, text, public.scan_method, text) to authenticated;
