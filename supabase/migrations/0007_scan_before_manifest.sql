-- Support scan-before-manifest receiving sessions.
-- Additive after 0001-0006; do not edit or rerun earlier migrations.

do $$
begin
  create type public.manifest_status as enum (
    'NOT_UPLOADED',
    'IN_REVIEW',
    'CONFIRMED',
    'CONFIRMED_WITH_WARNINGS',
    'COMPLETED_WITHOUT_MANIFEST'
  );
exception
  when duplicate_object then null;
end
$$;

alter type public.match_status add value if not exists 'PENDING_MANIFEST';
alter type public.manifest_override_type add value if not exists 'COMPLETE_WITHOUT_MANIFEST';

alter table public.receiving_sessions
  add column if not exists manifest_status public.manifest_status;

update public.receiving_sessions
set manifest_status = case
  when status = 'COMPLETED' and expected_count = 0 then 'COMPLETED_WITHOUT_MANIFEST'::public.manifest_status
  when expected_count > 0 then 'CONFIRMED'::public.manifest_status
  else 'NOT_UPLOADED'::public.manifest_status
end
where manifest_status is null;

alter table public.receiving_sessions
  alter column manifest_status set not null,
  alter column manifest_status set default 'NOT_UPLOADED';

create index if not exists receiving_sessions_user_manifest_status_idx
  on public.receiving_sessions(user_id, manifest_status, created_at desc);

create or replace function public.refresh_session_counts(target_session_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  expected_total integer;
  matched_total integer;
  missing_total integer;
  unexpected_total integer;
  duplicate_total integer;
  manifest_state public.manifest_status;
begin
  perform public.assert_session_owner(target_session_id);

  select manifest_status into manifest_state
  from public.receiving_sessions
  where id = target_session_id;

  select count(*) into expected_total
  from public.expected_tracking_numbers
  where session_id = target_session_id and review_status = 'CONFIRMED';

  if manifest_state in ('CONFIRMED', 'CONFIRMED_WITH_WARNINGS') then
    select count(distinct expected_tracking_id) into matched_total
    from public.physical_scans
    where session_id = target_session_id and match_status = 'MATCHED';

    missing_total := greatest(expected_total - matched_total, 0);

    select count(distinct coalesce(public.usps_tracking_base(tracking_number_normalized), tracking_number_normalized)) into unexpected_total
    from public.physical_scans
    where session_id = target_session_id and match_status = 'UNEXPECTED';
  else
    select count(distinct coalesce(public.usps_tracking_base(tracking_number_normalized), tracking_number_normalized)) into matched_total
    from public.physical_scans
    where session_id = target_session_id and match_status not in ('DUPLICATE', 'INVALID');

    missing_total := 0;
    unexpected_total := 0;
  end if;

  select count(*) into duplicate_total
  from public.physical_scans
  where session_id = target_session_id and match_status = 'DUPLICATE';

  update public.receiving_sessions
  set expected_count = expected_total,
      matched_count = matched_total,
      missing_count = missing_total,
      unexpected_count = unexpected_total,
      duplicate_count = duplicate_total
  where id = target_session_id;
end;
$$;

create or replace function public.reconcile_session_after_manifest(target_session_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  scan_row public.physical_scans%rowtype;
  expected_row public.expected_tracking_numbers%rowtype;
  seen_values text[] := array[]::text[];
  scan_key text;
  is_duplicate boolean;
  resolved_status public.match_status;
begin
  perform public.assert_session_owner(target_session_id);

  if exists (
    select 1 from public.receiving_sessions
    where id = target_session_id and status in ('COMPLETED', 'CANCELLED')
  ) then
    raise exception 'Completed or cancelled sessions are read-only';
  end if;

  if not exists (
    select 1 from public.receiving_sessions
    where id = target_session_id
      and manifest_status in ('CONFIRMED', 'CONFIRMED_WITH_WARNINGS')
  ) then
    raise exception 'Manifest is not confirmed';
  end if;

  for scan_row in
    select * from public.physical_scans
    where session_id = target_session_id
    order by scanned_at, id
  loop
    if scan_row.match_status = 'INVALID' then
      continue;
    end if;

    scan_key := coalesce(public.usps_tracking_base(scan_row.tracking_number_normalized), scan_row.tracking_number_normalized);
    is_duplicate := scan_key = any(seen_values);

    select * into expected_row
    from public.expected_tracking_numbers
    where session_id = target_session_id
      and review_status = 'CONFIRMED'
      and public.usps_tracking_equivalent(tracking_number_normalized, scan_row.tracking_number_normalized)
    order by case when tracking_number_normalized = scan_row.tracking_number_normalized then 0 else 1 end, sequence_number nulls last, created_at
    limit 1;

    if is_duplicate then
      resolved_status := 'DUPLICATE';
    elsif expected_row.id is null then
      resolved_status := 'UNEXPECTED';
    else
      resolved_status := 'MATCHED';
    end if;

    update public.physical_scans
    set match_status = resolved_status,
        expected_tracking_id = case when expected_row.id is null then null else expected_row.id end
    where id = scan_row.id;

    if not is_duplicate then
      seen_values := array_append(seen_values, scan_key);
    end if;
  end loop;

  perform public.refresh_session_counts(target_session_id);
end;
$$;

create or replace function public.confirm_manifest_for_session(target_session_id uuid)
returns public.receiving_sessions language plpgsql security definer set search_path = public as $$
declare
  confirmed public.receiving_sessions%rowtype;
  expected_total integer;
begin
  perform public.assert_session_owner(target_session_id);

  if exists (
    select 1 from public.receiving_sessions
    where id = target_session_id and status in ('COMPLETED', 'CANCELLED')
  ) then
    raise exception 'Completed or cancelled sessions are read-only';
  end if;

  update public.expected_tracking_numbers
  set review_status = 'CONFIRMED'
  where session_id = target_session_id
    and review_status <> 'DELETED';

  select count(*) into expected_total
  from public.expected_tracking_numbers
  where session_id = target_session_id
    and review_status = 'CONFIRMED';

  if expected_total = 0 then
    raise exception 'Add at least one expected tracking number before confirming the manifest';
  end if;

  update public.receiving_sessions
  set status = case when status = 'DRAFT' then 'READY' else status end,
      manifest_status = 'CONFIRMED'
  where id = target_session_id
  returning * into confirmed;

  perform public.reconcile_session_after_manifest(target_session_id);

  select * into confirmed
  from public.receiving_sessions
  where id = target_session_id;

  return confirmed;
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
  session_row public.receiving_sessions%rowtype;
  expected_row public.expected_tracking_numbers%rowtype;
  previous_match_count integer;
  previous_physical_count integer;
  inserted_scan public.physical_scans%rowtype;
  resolved_status public.match_status;
begin
  perform public.assert_session_owner(target_session_id);

  select * into session_row
  from public.receiving_sessions
  where id = target_session_id;

  if session_row.status in ('COMPLETED', 'CANCELLED') then
    raise exception 'Completed or cancelled sessions are read-only';
  end if;

  if normalized_value is null or length(trim(normalized_value)) < 4 then
    resolved_status := 'INVALID';
  elsif session_row.manifest_status not in ('CONFIRMED', 'CONFIRMED_WITH_WARNINGS') then
    select count(*) into previous_physical_count
    from public.physical_scans
    where session_id = target_session_id
      and match_status <> 'INVALID'
      and public.usps_tracking_equivalent(tracking_number_normalized, normalized_value);

    resolved_status := case when previous_physical_count > 0 then 'DUPLICATE' else 'PENDING_MANIFEST' end;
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
  set status = case when status in ('DRAFT', 'READY') then 'SCANNING' else status end
  where id = target_session_id;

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

create or replace function public.complete_receiving_without_manifest(
  target_session_id uuid,
  confirmation_text text
)
returns public.receiving_sessions language plpgsql security definer set search_path = public as $$
declare
  completed public.receiving_sessions%rowtype;
begin
  perform public.assert_session_owner(target_session_id);

  if confirmation_text <> 'COMPLETE WITHOUT MANIFEST' then
    raise exception 'Completing without manifest requires explicit confirmation';
  end if;

  if exists (
    select 1 from public.receiving_sessions
    where id = target_session_id and status in ('COMPLETED', 'CANCELLED')
  ) then
    raise exception 'Completed or cancelled sessions are read-only';
  end if;

  if exists (
    select 1 from public.receiving_sessions
    where id = target_session_id
      and manifest_status in ('CONFIRMED', 'CONFIRMED_WITH_WARNINGS')
  ) then
    raise exception 'Manifest is already confirmed';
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
    'COMPLETE_WITHOUT_MANIFEST',
    'receiving session',
    null,
    'Manifest not uploaded',
    'Operator completed receiving without a manifest.',
    auth.uid()
  );

  update public.receiving_sessions
  set status = 'COMPLETED',
      manifest_status = 'COMPLETED_WITHOUT_MANIFEST',
      completed_at = now()
  where id = target_session_id
    and status <> 'CANCELLED'
  returning * into completed;

  perform public.refresh_session_counts(target_session_id);
  return completed;
end;
$$;

create or replace function public.complete_receiving_session(target_session_id uuid)
returns public.receiving_sessions language plpgsql security definer set search_path = public as $$
declare
  completed public.receiving_sessions%rowtype;
begin
  perform public.assert_session_owner(target_session_id);
  perform public.refresh_session_counts(target_session_id);

  if not exists (
    select 1 from public.receiving_sessions
    where id = target_session_id
      and manifest_status in ('CONFIRMED', 'CONFIRMED_WITH_WARNINGS')
  ) then
    raise exception 'Manifest must be confirmed before normal completion';
  end if;

  update public.receiving_sessions
  set status = 'COMPLETED',
      completed_at = now()
  where id = target_session_id
    and status <> 'CANCELLED'
  returning * into completed;

  return completed;
end;
$$;

create or replace function public.search_tracking_occurrences(normalized_query text)
returns table (
  session_id uuid,
  session_number text,
  session_status public.receiving_session_status,
  expected boolean,
  physically_scanned boolean,
  match_status public.match_status,
  scanned_at timestamptz
) language sql security definer set search_path = public as $$
  with owned_sessions as (
    select * from public.receiving_sessions where user_id = auth.uid()
  ),
  expected_hits as (
    select
      s.id as session_id,
      s.session_number,
      s.status as session_status,
      true as expected,
      exists (
        select 1 from public.physical_scans ps
        where ps.session_id = s.id and public.usps_tracking_equivalent(ps.tracking_number_normalized, normalized_query)
      ) as physically_scanned,
      (
        select ps.match_status from public.physical_scans ps
        where ps.session_id = s.id and public.usps_tracking_equivalent(ps.tracking_number_normalized, normalized_query)
        order by ps.scanned_at desc limit 1
      ) as match_status,
      (
        select ps.scanned_at from public.physical_scans ps
        where ps.session_id = s.id and public.usps_tracking_equivalent(ps.tracking_number_normalized, normalized_query)
        order by ps.scanned_at desc limit 1
      ) as scanned_at
    from owned_sessions s
    join public.expected_tracking_numbers et on et.session_id = s.id
    where public.usps_tracking_equivalent(et.tracking_number_normalized, normalized_query)
      and et.review_status <> 'DELETED'
  ),
  scan_only_hits as (
    select
      s.id as session_id,
      s.session_number,
      s.status as session_status,
      false as expected,
      true as physically_scanned,
      ps.match_status,
      ps.scanned_at
    from owned_sessions s
    join public.physical_scans ps on ps.session_id = s.id
    where public.usps_tracking_equivalent(ps.tracking_number_normalized, normalized_query)
      and not exists (
        select 1 from public.expected_tracking_numbers et
        where et.session_id = s.id
          and public.usps_tracking_equivalent(et.tracking_number_normalized, normalized_query)
          and et.review_status <> 'DELETED'
      )
  )
  select * from expected_hits
  union all
  select * from scan_only_hits
  order by scanned_at desc nulls last, session_number desc;
$$;

grant usage on type public.manifest_status to authenticated;
grant usage on type public.match_status to authenticated;
grant update (manifest_status) on table public.receiving_sessions to authenticated;

revoke execute on function public.reconcile_session_after_manifest(uuid) from public, anon;
revoke execute on function public.confirm_manifest_for_session(uuid) from public, anon;
revoke execute on function public.complete_receiving_without_manifest(uuid, text) from public, anon;
revoke execute on function public.complete_receiving_session(uuid) from public, anon;
revoke execute on function public.process_physical_scan(uuid, text, text, public.scan_method, text) from public, anon;
revoke execute on function public.confirm_ocr_correction_and_process_scan(uuid, uuid, uuid, text, text, public.scan_method, text) from public, anon;
revoke execute on function public.search_tracking_occurrences(text) from public, anon;

grant execute on function public.reconcile_session_after_manifest(uuid) to authenticated;
grant execute on function public.confirm_manifest_for_session(uuid) to authenticated;
grant execute on function public.complete_receiving_without_manifest(uuid, text) to authenticated;
grant execute on function public.complete_receiving_session(uuid) to authenticated;
grant execute on function public.process_physical_scan(uuid, text, text, public.scan_method, text) to authenticated;
grant execute on function public.confirm_ocr_correction_and_process_scan(uuid, uuid, uuid, text, text, public.scan_method, text) to authenticated;
grant execute on function public.search_tracking_occurrences(text) to authenticated;
