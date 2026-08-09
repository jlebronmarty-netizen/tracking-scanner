-- Add explicit test/production session management and controlled deletion.
-- This is additive after the already-applied 0005 field reliability repair.

do $$
begin
  create type public.receiving_session_mode as enum ('TEST', 'PRODUCTION');
exception
  when duplicate_object then null;
end
$$;

alter table public.receiving_sessions
  add column if not exists session_mode public.receiving_session_mode;

-- Current pre-go-live sessions are known trial data. Mark only the session row;
-- do not mutate expected_tracking_numbers or physical_scans.
update public.receiving_sessions
set session_mode = 'TEST'
where session_mode is null;

alter table public.receiving_sessions
  alter column session_mode set not null,
  alter column session_mode set default 'PRODUCTION';

create index if not exists receiving_sessions_user_mode_idx
  on public.receiving_sessions(user_id, session_mode, created_at desc);

create or replace function public.prevent_completed_session_detail_changes()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  target_session_id uuid;
  delete_session_id text;
  delete_owned_test_sessions text;
begin
  target_session_id := coalesce(new.session_id, old.session_id);
  delete_session_id := current_setting('app.deleting_receiving_session_id', true);
  delete_owned_test_sessions := current_setting('app.deleting_owned_test_sessions', true);

  if tg_op = 'DELETE' and delete_session_id = target_session_id::text then
    return old;
  end if;

  if tg_op = 'DELETE'
    and delete_owned_test_sessions = 'on'
    and exists (
      select 1 from public.receiving_sessions s
      where s.id = target_session_id
        and s.user_id = auth.uid()
        and s.session_mode = 'TEST'
    )
  then
    return old;
  end if;

  if exists (
    select 1 from public.receiving_sessions
    where id = target_session_id and status = 'COMPLETED'
  ) then
    raise exception 'Completed sessions are read-only';
  end if;

  return coalesce(new, old);
end;
$$;

create or replace function public.delete_receiving_session(
  target_session_id uuid,
  confirmation_text text
)
returns public.receiving_sessions language plpgsql security definer set search_path = public as $$
declare
  target_session public.receiving_sessions%rowtype;
begin
  select * into target_session
  from public.receiving_sessions
  where id = target_session_id
    and user_id = auth.uid();

  if target_session.id is null then
    raise exception 'Receiving session not found';
  end if;

  if target_session.session_mode = 'PRODUCTION' and confirmation_text <> ('DELETE ' || target_session.session_number) then
    raise exception 'Production receiving deletion requires DELETE followed by the session number';
  end if;

  if target_session.session_mode = 'TEST' and confirmation_text <> 'DELETE' then
    raise exception 'Test receiving deletion requires DELETE confirmation';
  end if;

  perform set_config('app.deleting_receiving_session_id', target_session_id::text, true);

  delete from public.expected_tracking_corrections
  where session_id = target_session_id;

  delete from public.manifest_import_overrides
  where session_id = target_session_id;

  delete from public.physical_scans
  where session_id = target_session_id;

  delete from public.expected_tracking_numbers
  where session_id = target_session_id;

  delete from public.receiving_sessions
  where id = target_session_id
    and user_id = auth.uid();

  return target_session;
end;
$$;

create or replace function public.delete_all_test_receiving_sessions(
  confirmation_text text
)
returns integer language plpgsql security definer set search_path = public as $$
declare
  deleted_count integer;
begin
  if confirmation_text <> 'DELETE TEST' then
    raise exception 'Deleting all test receivings requires DELETE TEST confirmation';
  end if;

  perform set_config('app.deleting_owned_test_sessions', 'on', true);

  delete from public.expected_tracking_corrections
  where session_id in (
    select id from public.receiving_sessions
    where user_id = auth.uid()
      and session_mode = 'TEST'
  );

  delete from public.manifest_import_overrides
  where session_id in (
    select id from public.receiving_sessions
    where user_id = auth.uid()
      and session_mode = 'TEST'
  );

  delete from public.physical_scans
  where session_id in (
    select id from public.receiving_sessions
    where user_id = auth.uid()
      and session_mode = 'TEST'
  );

  delete from public.expected_tracking_numbers
  where session_id in (
    select id from public.receiving_sessions
    where user_id = auth.uid()
      and session_mode = 'TEST'
  );

  delete from public.receiving_sessions
  where user_id = auth.uid()
    and session_mode = 'TEST';

  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

grant usage on schema public to authenticated;
grant usage on type public.receiving_session_mode to authenticated;

revoke execute on function public.delete_receiving_session(uuid, text) from public, anon;
revoke execute on function public.delete_all_test_receiving_sessions(text) from public, anon;
grant execute on function public.delete_receiving_session(uuid, text) to authenticated;
grant execute on function public.delete_all_test_receiving_sessions(text) to authenticated;
