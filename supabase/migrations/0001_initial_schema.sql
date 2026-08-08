create extension if not exists pgcrypto;

create type receiving_session_status as enum ('DRAFT', 'READY', 'SCANNING', 'COMPLETED', 'CANCELLED');
create type source_type as enum ('PHOTO', 'IMAGE', 'PDF', 'TEXT_PASTE', 'MANUAL');
create type review_status as enum ('PENDING', 'CONFIRMED', 'DELETED');
create type scan_method as enum ('CAMERA', 'BLUETOOTH_SCANNER', 'MANUAL');
create type match_status as enum ('MATCHED', 'UNEXPECTED', 'DUPLICATE', 'INVALID');

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create sequence receiving_session_number_seq;

create table receiving_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_number text not null unique default ('RCV-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('receiving_session_number_seq')::text, 6, '0')),
  status receiving_session_status not null default 'DRAFT',
  source_type source_type not null default 'MANUAL',
  original_filename text,
  expected_count integer not null default 0,
  matched_count integer not null default 0,
  missing_count integer not null default 0,
  unexpected_count integer not null default 0,
  duplicate_count integer not null default 0,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table expected_tracking_numbers (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references receiving_sessions(id) on delete cascade,
  tracking_number_raw text not null,
  tracking_number_normalized text not null,
  carrier text,
  extraction_method text not null,
  extraction_confidence numeric,
  review_status review_status not null default 'PENDING',
  sequence_number integer,
  created_at timestamptz not null default now(),
  constraint expected_tracking_not_empty check (length(tracking_number_normalized) > 0)
);

create unique index expected_tracking_unique_confirmed
  on expected_tracking_numbers(session_id, tracking_number_normalized)
  where review_status <> 'DELETED';

create index expected_tracking_session_idx on expected_tracking_numbers(session_id);
create index expected_tracking_normalized_idx on expected_tracking_numbers(tracking_number_normalized);

create table physical_scans (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references receiving_sessions(id) on delete cascade,
  tracking_number_raw text not null,
  tracking_number_normalized text not null,
  scan_method scan_method not null,
  barcode_format text,
  match_status match_status not null,
  expected_tracking_id uuid references expected_tracking_numbers(id),
  scanned_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index physical_scans_session_idx on physical_scans(session_id, scanned_at desc);
create index physical_scans_normalized_idx on physical_scans(tracking_number_normalized);
create index physical_scans_expected_idx on physical_scans(expected_tracking_id);

create or replace function touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_touch_updated_at before update on profiles
  for each row execute function touch_updated_at();

create trigger receiving_sessions_touch_updated_at before update on receiving_sessions
  for each row execute function touch_updated_at();

create or replace function create_profile_for_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger auth_user_create_profile after insert on auth.users
  for each row execute function create_profile_for_new_user();

create or replace function assert_session_owner(target_session_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from receiving_sessions
    where id = target_session_id and user_id = auth.uid()
  ) then
    raise exception 'Session not found or not permitted';
  end if;
end;
$$;

create or replace function refresh_session_counts(target_session_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  expected_total integer;
  matched_total integer;
  missing_total integer;
  unexpected_total integer;
  duplicate_total integer;
begin
  select count(*) into expected_total
  from expected_tracking_numbers
  where session_id = target_session_id and review_status = 'CONFIRMED';

  select count(distinct expected_tracking_id) into matched_total
  from physical_scans
  where session_id = target_session_id and match_status = 'MATCHED';

  missing_total := greatest(expected_total - matched_total, 0);

  select count(distinct tracking_number_normalized) into unexpected_total
  from physical_scans
  where session_id = target_session_id and match_status = 'UNEXPECTED';

  select count(*) into duplicate_total
  from physical_scans
  where session_id = target_session_id and match_status = 'DUPLICATE';

  update receiving_sessions
  set expected_count = expected_total,
      matched_count = matched_total,
      missing_count = missing_total,
      unexpected_count = unexpected_total,
      duplicate_count = duplicate_total
  where id = target_session_id;
end;
$$;

create or replace function process_physical_scan(
  target_session_id uuid,
  raw_value text,
  normalized_value text,
  method scan_method,
  barcode text default null
)
returns physical_scans language plpgsql security definer set search_path = public as $$
declare
  expected_row expected_tracking_numbers%rowtype;
  previous_match_count integer;
  inserted_scan physical_scans%rowtype;
  resolved_status match_status;
begin
  perform assert_session_owner(target_session_id);

  if exists (
    select 1 from receiving_sessions
    where id = target_session_id and status in ('COMPLETED', 'CANCELLED')
  ) then
    raise exception 'Completed or cancelled sessions are read-only';
  end if;

  if normalized_value is null or length(trim(normalized_value)) < 4 then
    resolved_status := 'INVALID';
  else
    select * into expected_row
    from expected_tracking_numbers
    where session_id = target_session_id
      and tracking_number_normalized = normalized_value
      and review_status = 'CONFIRMED'
    limit 1;

    if expected_row.id is null then
      resolved_status := 'UNEXPECTED';
    else
      select count(*) into previous_match_count
      from physical_scans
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

  insert into physical_scans (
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

  update receiving_sessions
  set status = case when status = 'READY' then 'SCANNING' else status end
  where id = target_session_id and status <> 'COMPLETED';

  perform refresh_session_counts(target_session_id);
  return inserted_scan;
end;
$$;

create or replace function prevent_completed_session_detail_changes()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  target_session_id uuid;
begin
  target_session_id := coalesce(new.session_id, old.session_id);
  if exists (
    select 1 from receiving_sessions
    where id = target_session_id and status = 'COMPLETED'
  ) then
    raise exception 'Completed sessions are read-only';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger expected_prevent_completed_changes
  before insert or update or delete on expected_tracking_numbers
  for each row execute function prevent_completed_session_detail_changes();

create trigger scans_prevent_completed_changes
  before insert or update or delete on physical_scans
  for each row execute function prevent_completed_session_detail_changes();

create or replace function search_tracking_occurrences(normalized_query text)
returns table (
  session_id uuid,
  session_number text,
  session_status receiving_session_status,
  expected boolean,
  physically_scanned boolean,
  match_status match_status,
  scanned_at timestamptz
) language sql security definer set search_path = public as $$
  with owned_sessions as (
    select * from receiving_sessions where user_id = auth.uid()
  ),
  expected_hits as (
    select
      s.id as session_id,
      s.session_number,
      s.status as session_status,
      true as expected,
      exists (
        select 1 from physical_scans ps
        where ps.session_id = s.id and ps.tracking_number_normalized = normalized_query
      ) as physically_scanned,
      (
        select ps.match_status from physical_scans ps
        where ps.session_id = s.id and ps.tracking_number_normalized = normalized_query
        order by ps.scanned_at desc limit 1
      ) as match_status,
      (
        select ps.scanned_at from physical_scans ps
        where ps.session_id = s.id and ps.tracking_number_normalized = normalized_query
        order by ps.scanned_at desc limit 1
      ) as scanned_at
    from owned_sessions s
    join expected_tracking_numbers et on et.session_id = s.id
    where et.tracking_number_normalized = normalized_query and et.review_status <> 'DELETED'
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
    join physical_scans ps on ps.session_id = s.id
    where ps.tracking_number_normalized = normalized_query
      and not exists (
        select 1 from expected_tracking_numbers et
        where et.session_id = s.id
          and et.tracking_number_normalized = normalized_query
          and et.review_status <> 'DELETED'
      )
  )
  select * from expected_hits
  union all
  select * from scan_only_hits
  order by scanned_at desc nulls last, session_number desc;
$$;

create or replace function complete_receiving_session(target_session_id uuid)
returns receiving_sessions language plpgsql security definer set search_path = public as $$
declare
  completed receiving_sessions%rowtype;
begin
  perform assert_session_owner(target_session_id);
  perform refresh_session_counts(target_session_id);

  update receiving_sessions
  set status = 'COMPLETED',
      completed_at = coalesce(completed_at, now())
  where id = target_session_id
    and status <> 'CANCELLED'
  returning * into completed;

  return completed;
end;
$$;

alter table profiles enable row level security;
alter table receiving_sessions enable row level security;
alter table expected_tracking_numbers enable row level security;
alter table physical_scans enable row level security;

create policy profiles_select_self on profiles for select using (id = auth.uid());
create policy profiles_insert_self on profiles for insert with check (id = auth.uid());
create policy profiles_update_self on profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy sessions_owner_all on receiving_sessions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy expected_owner_all on expected_tracking_numbers
  for all using (
    exists (select 1 from receiving_sessions s where s.id = session_id and s.user_id = auth.uid())
  )
  with check (
    exists (select 1 from receiving_sessions s where s.id = session_id and s.user_id = auth.uid())
  );

create policy scans_owner_all on physical_scans
  for all using (
    exists (select 1 from receiving_sessions s where s.id = session_id and s.user_id = auth.uid())
  )
  with check (
    exists (select 1 from receiving_sessions s where s.id = session_id and s.user_id = auth.uid())
  );
