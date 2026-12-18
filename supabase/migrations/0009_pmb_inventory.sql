-- Additive migration: no changes to existing receiving tables or functions.
-- Apply ONLY after restoring/verifying the intended Tracking Scanner project.
begin;
create table public.pmb_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin','operator')),
  active boolean not null default true
);
alter table public.pmb_members enable row level security;
revoke all on public.pmb_members from anon, authenticated;
grant select on public.pmb_members to authenticated;
create policy pmb_member_self on public.pmb_members for select to authenticated
  using (user_id = (select auth.uid()));

create table public.pmb_packages (
  id uuid primary key default gen_random_uuid(),
  tracking_number text not null check (tracking_number <> '' and length(tracking_number) <= 128),
  tracking_key text generated always as (upper(regexp_replace(tracking_number, '[[:space:]]+', '', 'g'))) stored unique,
  name text not null check (btrim(name) <> ''),
  pmb text not null check (btrim(pmb) <> ''),
  package_type text not null check (package_type in ('C','CG','PG','PP','P','CC','S')),
  receipt_date date not null,
  state text not null default 'pending' check (state in ('pending','dispatched','returned')),
  pickup_person text,
  id_number text,
  pickup_datetime timestamptz,
  return_datetime timestamptz,
  legacy_odoo_id bigint unique,
  received_by uuid references auth.users(id) on delete set null,
  receiving_session_id uuid references public.receiving_sessions(id) on delete set null,
  created_at timestamptz not null default now()
);
create index pmb_packages_pending_idx on public.pmb_packages(receipt_date, pmb) where state='pending';
create index pmb_packages_history_idx on public.pmb_packages(state, receipt_date desc);
alter table public.pmb_packages enable row level security;
revoke all on public.pmb_packages from anon, authenticated;
grant select on public.pmb_packages to authenticated;
create policy pmb_read_members on public.pmb_packages for select to authenticated
  using (exists (select 1 from public.pmb_members m where m.user_id=(select auth.uid()) and m.active));

create table public.pmb_package_events (
  id bigint generated always as identity primary key,
  package_id uuid not null references public.pmb_packages(id),
  actor_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type in ('received','dispatched','returned')),
  occurred_at timestamptz not null default now()
);
create index pmb_events_package_idx on public.pmb_package_events(package_id, occurred_at desc);
alter table public.pmb_package_events enable row level security;
revoke all on public.pmb_package_events from anon, authenticated;
grant select on public.pmb_package_events to authenticated;
create policy pmb_events_read_members on public.pmb_package_events for select to authenticated
  using (exists (select 1 from public.pmb_members m where m.user_id=(select auth.uid()) and m.active));

-- No direct browser writes to inventory or members. RPCs check active membership.
create function public.pmb_import_packages(input_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare item jsonb; result jsonb := '[]'; pk uuid; dt date; reason text;
  tr text; customer text; box text; kind text; dt_text text; source_id uuid;
begin
  if not exists(select 1 from public.pmb_members where user_id=auth.uid() and active) then
    raise exception 'Inventory access not assigned' using errcode='42501';
  end if;
  if input_rows is null or jsonb_typeof(input_rows) <> 'array' or jsonb_array_length(input_rows)>1000 then
    raise exception 'Import must contain at most 1000 rows';
  end if;
  for item in select value from jsonb_array_elements(input_rows) loop
    tr:=btrim(coalesce(item->>'tracking_number','')); customer:=btrim(coalesce(item->>'name',''));
    box:=btrim(coalesce(item->>'pmb','')); kind:=upper(btrim(coalesce(item->>'package_type','')));
    dt_text:=btrim(coalesce(item->>'receipt_date','')); reason:=null; pk:=null; source_id:=null;
    if tr='' or regexp_replace(tr,'[[:space:]]+','','g')='' then reason:='Tracking number is required';
    elsif length(tr)>128 then reason:='Tracking number too long';
    elsif customer='' then reason:='Customer name is required';
    elsif box='' then reason:='PMB is required';
    elsif kind not in ('C','CG','PG','PP','P','CC','S') then reason:='Invalid package type';
    elsif dt_text !~ '^\d{4}-\d{2}-\d{2}$' then reason:='Receipt date must use YYYY-MM-DD';
    else
      begin dt:=dt_text::date;
      exception when invalid_datetime_format or datetime_field_overflow then reason:='Invalid receipt date'; end;
    end if;
    if reason is null and btrim(coalesce(item->>'receiving_session_id',''))<>'' then
      begin source_id:=(item->>'receiving_session_id')::uuid;
      exception when invalid_text_representation then reason:='Invalid receiving session ID'; end;
      if reason is null and not exists (
        select 1 from public.receiving_sessions s join public.physical_scans ps on ps.session_id=s.id
        where s.id=source_id and s.user_id=auth.uid() and s.session_mode='PRODUCTION'
          and s.status='COMPLETED' and s.manifest_status in ('CONFIRMED','CONFIRMED_WITH_WARNINGS')
          and ps.match_status='MATCHED' and ps.expected_tracking_id is not null
          and ps.tracking_number_normalized=upper(regexp_replace(tr,'[[:space:]]+','','g'))
      ) then reason:='Tracking not verified in your completed production receiving'; end if;
    end if;
    if reason is not null then
      result:=result || jsonb_build_array(item || jsonb_build_object('status','invalid','reason',reason)); continue;
    end if;
    insert into public.pmb_packages(tracking_number,name,pmb,package_type,receipt_date,received_by,receiving_session_id)
      values(tr,customer,box,kind,dt,auth.uid(),source_id) on conflict(tracking_key) do nothing returning id into pk;
    if pk is null then
      result:=result || jsonb_build_array(item || jsonb_build_object('status','duplicate','reason','Tracking number already exists'));
    else
      insert into public.pmb_package_events(package_id,actor_id,event_type) values(pk,auth.uid(),'received');
      result:=result || jsonb_build_array(item || jsonb_build_object('status','imported','reason',''));
    end if;
  end loop;
  return result;
end $$;

create function public.pmb_complete_dispatch(package_ids uuid[], recipient text, recipient_id text, allow_mixed_pmb boolean, disposition text default 'dispatched')
returns integer language plpgsql security definer set search_path = '' as $$
declare total integer; pending_total integer; pmb_total integer;
begin
  if not exists(select 1 from public.pmb_members where user_id=auth.uid() and active) then
    raise exception 'Inventory access not assigned' using errcode='42501';
  end if;
  total:=coalesce(cardinality(package_ids),0);
  if total<1 or total>500 or (select count(distinct x) from unnest(package_ids) x)<>total then raise exception 'Invalid package selection'; end if;
  if disposition not in ('dispatched','returned') or disposition is null then raise exception 'Invalid disposition'; end if;
  if disposition='dispatched' and (btrim(coalesce(recipient,''))='' or btrim(coalesce(recipient_id,''))='') then raise exception 'Pickup person and ID required'; end if;
  -- Lock in consistent order; reject rather than silently skip a stale package.
  perform id from public.pmb_packages where id=any(package_ids) order by id for update;
  select count(*),count(distinct pmb) into pending_total,pmb_total from public.pmb_packages where id=any(package_ids) and state='pending';
  if pending_total<>total then raise exception 'At least one package is no longer pending. Refresh and rescan.'; end if;
  if pmb_total>1 and allow_mixed_pmb is distinct from true then raise exception 'Mixed PMB confirmation required'; end if;
  update public.pmb_packages set state=disposition,
    pickup_person=case when disposition='dispatched' then btrim(recipient) else null end,
    id_number=case when disposition='dispatched' then btrim(recipient_id) else null end,
    pickup_datetime=case when disposition='dispatched' then now() else null end,
    return_datetime=case when disposition='returned' then now() else null end
    where id=any(package_ids);
  insert into public.pmb_package_events(package_id,actor_id,event_type)
    select x,auth.uid(),disposition from unnest(package_ids) x;
  return total;
end $$;

create function public.pmb_metrics()
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'pending',count(*) filter(where state='pending'),
    'overdue',count(*) filter(where state='pending' and receipt_date < (now() at time zone 'America/Puerto_Rico')::date-15),
    'certified',count(*) filter(where state='pending' and package_type='CC' and receipt_date <= (now() at time zone 'America/Puerto_Rico')::date-15),
    'received',count(*) filter(where receipt_date=(now() at time zone 'America/Puerto_Rico')::date),
    'dispatched',count(*) filter(where state='dispatched' and (pickup_datetime at time zone 'America/Puerto_Rico')::date=(now() at time zone 'America/Puerto_Rico')::date))
  from public.pmb_packages
$$;
revoke all on function public.pmb_import_packages(jsonb) from public,anon,authenticated;
revoke all on function public.pmb_complete_dispatch(uuid[],text,text,boolean,text) from public,anon,authenticated;
revoke all on function public.pmb_metrics() from public,anon,authenticated;
grant execute on function public.pmb_import_packages(jsonb),public.pmb_complete_dispatch(uuid[],text,text,boolean,text),public.pmb_metrics() to authenticated;
commit;
