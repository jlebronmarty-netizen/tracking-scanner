-- Add USPS routing-prefix equivalence for authoritative scan matching and search.
-- Raw and normalized values remain unchanged; equivalence is computed at match time.

create or replace function public.usps_tracking_base(normalized_value text)
returns text language sql immutable set search_path = public as $$
  select case
    when normalized_value ~ '^420[0-9]{5}[0-9]{20,26}$'
      then substring(normalized_value from 9)
    when normalized_value ~ '^[0-9]{20,26}$'
      then normalized_value
    else null
  end;
$$;

create or replace function public.usps_tracking_equivalent(left_value text, right_value text)
returns boolean language sql immutable set search_path = public as $$
  select
    coalesce(left_value, '') = coalesce(right_value, '')
    or (
      public.usps_tracking_base(left_value) is not null
      and public.usps_tracking_base(right_value) is not null
      and public.usps_tracking_base(left_value) = public.usps_tracking_base(right_value)
      and (
        coalesce(left_value, '') ~ '^420[0-9]{5}[0-9]{20,26}$'
        or coalesce(right_value, '') ~ '^420[0-9]{5}[0-9]{20,26}$'
        or coalesce(left_value, '') = coalesce(right_value, '')
      )
    );
$$;

create or replace function public.refresh_session_counts(target_session_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  expected_total integer;
  matched_total integer;
  missing_total integer;
  unexpected_total integer;
  duplicate_total integer;
begin
  perform public.assert_session_owner(target_session_id);

  select count(*) into expected_total
  from public.expected_tracking_numbers
  where session_id = target_session_id and review_status = 'CONFIRMED';

  select count(distinct expected_tracking_id) into matched_total
  from public.physical_scans
  where session_id = target_session_id and match_status = 'MATCHED';

  missing_total := greatest(expected_total - matched_total, 0);

  select count(distinct coalesce(public.usps_tracking_base(tracking_number_normalized), tracking_number_normalized)) into unexpected_total
  from public.physical_scans
  where session_id = target_session_id and match_status = 'UNEXPECTED';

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
    scan_method,
    barcode_format,
    match_status,
    expected_tracking_id
  )
  values (
    target_session_id,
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

revoke execute on function public.usps_tracking_base(text) from public, anon;
revoke execute on function public.usps_tracking_equivalent(text, text) from public, anon;
grant execute on function public.usps_tracking_base(text) to authenticated;
grant execute on function public.usps_tracking_equivalent(text, text) to authenticated;
grant execute on function public.refresh_session_counts(uuid) to authenticated;
grant execute on function public.process_physical_scan(uuid, text, text, public.scan_method, text) to authenticated;
grant execute on function public.search_tracking_occurrences(text) to authenticated;
