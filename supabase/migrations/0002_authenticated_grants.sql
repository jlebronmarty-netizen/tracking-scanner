-- Additive repair for Supabase projects where automatic public grants/exposure
-- were disabled. RLS remains enabled and continues to enforce row ownership.

grant usage on schema public to authenticated;

grant usage on type public.receiving_session_status to authenticated;
grant usage on type public.source_type to authenticated;
grant usage on type public.review_status to authenticated;
grant usage on type public.scan_method to authenticated;
grant usage on type public.match_status to authenticated;

grant usage on sequence public.receiving_session_number_seq to authenticated;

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

  select count(distinct tracking_number_normalized) into unexpected_total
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

revoke all on table public.profiles from anon, public;
revoke all on table public.receiving_sessions from anon, public;
revoke all on table public.expected_tracking_numbers from anon, public;
revoke all on table public.physical_scans from anon, public;

grant select, insert on table public.profiles to authenticated;
grant update (display_name) on table public.profiles to authenticated;

grant select, insert on table public.receiving_sessions to authenticated;
grant update (status, source_type, original_filename) on table public.receiving_sessions to authenticated;

grant select, insert, delete on table public.expected_tracking_numbers to authenticated;
grant update (
  tracking_number_raw,
  tracking_number_normalized,
  carrier,
  extraction_method,
  extraction_confidence,
  review_status,
  sequence_number
) on table public.expected_tracking_numbers to authenticated;

grant select on table public.physical_scans to authenticated;

revoke execute on function public.assert_session_owner(uuid) from public, anon;
revoke execute on function public.refresh_session_counts(uuid) from public, anon;
revoke execute on function public.process_physical_scan(uuid, text, text, public.scan_method, text) from public, anon;
revoke execute on function public.complete_receiving_session(uuid) from public, anon;
revoke execute on function public.search_tracking_occurrences(text) from public, anon;
revoke execute on function public.touch_updated_at() from public, anon;
revoke execute on function public.create_profile_for_new_user() from public, anon;
revoke execute on function public.prevent_completed_session_detail_changes() from public, anon;

grant execute on function public.refresh_session_counts(uuid) to authenticated;
grant execute on function public.process_physical_scan(uuid, text, text, public.scan_method, text) to authenticated;
grant execute on function public.complete_receiving_session(uuid) to authenticated;
grant execute on function public.search_tracking_occurrences(text) to authenticated;
