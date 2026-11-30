-- Road reports: what drivers report from the navigation screen (police, mobile cameras,
-- accidents, hazards, stopped vehicles, closures, new fixed speed cameras), Waze style.
-- Read by the `road_alerts` tool (packages/tools) and shown as alerts ahead on the route.
--
--   road_reports       one row per thing on the road: kind, where, which way traffic goes,
--                      until when it is shown, how many confirmed it / said it's gone.
--   road_report_votes  one vote per driver per report ("still there?" yes / no).
--
-- Nobody touches the tables directly (RLS on, no policies, no table rights). Reading goes
-- through road_reports_in (anyone with the publishable key, no sign-in needed); reporting and
-- voting need an anonymous sign-in, so one driver can't flood the map or vote twice.
-- Privacy: we keep only the reported point, never the driver's track; the reporter's id is kept
-- for rate limiting and is deleted with their anonymous account. Rows are deleted a day after
-- they expire.

create table if not exists public.road_reports (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('police', 'mobile_camera', 'accident', 'hazard', 'stopped_vehicle', 'closure', 'speed_camera')),
  lng double precision not null check (lng between -180 and 180),
  lat double precision not null check (lat between -90 and 90),
  heading real check (heading is null or (heading >= 0 and heading < 360)),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ups integer not null default 0,
  downs integer not null default 0
);
create index if not exists road_reports_where on public.road_reports (lat, lng);
create index if not exists road_reports_expires on public.road_reports (expires_at);

create table if not exists public.road_report_votes (
  report_id uuid not null references public.road_reports (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  still boolean not null,
  created_at timestamptz not null default now(),
  primary key (report_id, user_id)
);

alter table public.road_reports enable row level security;
alter table public.road_report_votes enable row level security;
revoke all on public.road_reports, public.road_report_votes from anon, authenticated;

-- How long a report of each kind stays up after it is made or confirmed.
create or replace function public.road_report_ttl(p_kind text) returns interval
language sql immutable set search_path = '' as $$
  select case p_kind
    when 'police' then interval '60 minutes'
    when 'mobile_camera' then interval '60 minutes'
    when 'stopped_vehicle' then interval '60 minutes'
    when 'accident' then interval '2 hours'
    when 'hazard' then interval '3 hours'
    when 'closure' then interval '12 hours'
    when 'speed_camera' then interval '365 days'
    else interval '60 minutes'
  end;
$$;

-- Active reports inside a box (at most about 3° by 3°), newest first.
create or replace function public.road_reports_in(p_west double precision, p_south double precision, p_east double precision, p_north double precision)
returns json language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(json_build_object(
    'id', r.id, 'kind', r.kind, 'lng', r.lng, 'lat', r.lat, 'heading', r.heading,
    'created_at', r.created_at, 'ups', r.ups
  ) order by r.created_at desc), '[]'::json)
  from (
    select * from public.road_reports
    where expires_at > now()
      and p_east - p_west <= 3 and p_north - p_south <= 3
      and lng between p_west and p_east and lat between p_south and p_north
      and not (downs >= 2 and downs > ups)
    order by created_at desc
    limit 500
  ) r;
$$;

-- Report something where you are. The same kind already reported within 150 m counts as a
-- confirmation instead of a new pin. At most 20 reports an hour per driver.
create or replace function public.road_report_add(p_kind text, p_lng double precision, p_lat double precision, p_heading real default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  near_id uuid;
  new_id uuid;
  ttl interval := public.road_report_ttl(p_kind);
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if (select count(*) from public.road_reports where created_by = uid and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'too many reports' using errcode = '54000';
  end if;
  -- Housekeeping: forget what expired more than a day ago.
  delete from public.road_reports where expires_at < now() - interval '1 day';
  select id into near_id from public.road_reports
    where kind = p_kind and expires_at > now()
      and abs(lat - p_lat) < 0.0014 and abs(lng - p_lng) < 0.0017
      and (p_heading is null or heading is null or abs(((heading - p_heading)::numeric + 540) % 360 - 180) < 60)
    order by created_at desc limit 1;
  if near_id is not null then
    insert into public.road_report_votes (report_id, user_id, still) values (near_id, uid, true)
      on conflict (report_id, user_id) do update set still = true, created_at = now();
    update public.road_reports set ups = ups + 1, expires_at = greatest(expires_at, now() + ttl) where id = near_id;
    return near_id;
  end if;
  insert into public.road_reports (kind, lng, lat, heading, created_by, expires_at)
    values (p_kind, p_lng, p_lat, case when p_heading is null then null else (p_heading::numeric % 360)::real end, uid, now() + ttl)
    returning id into new_id;
  return new_id;
end $$;

-- "Still there?" Yes keeps it up for another TTL; two more "no" than "yes" takes it down.
create or replace function public.road_report_vote(p_id uuid, p_still boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  prev boolean;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select still into prev from public.road_report_votes where report_id = p_id and user_id = uid;
  if prev is not distinct from p_still then return; end if;
  insert into public.road_report_votes (report_id, user_id, still) values (p_id, uid, p_still)
    on conflict (report_id, user_id) do update set still = excluded.still, created_at = now();
  update public.road_reports set
    ups = ups + (case when p_still then 1 else 0 end) - (case when prev is true then 1 else 0 end),
    downs = downs + (case when p_still then 0 else 1 end) - (case when prev is false then 1 else 0 end),
    expires_at = case when p_still then greatest(expires_at, now() + public.road_report_ttl(kind)) else expires_at end
  where id = p_id;
end $$;

revoke all on function public.road_report_ttl(text) from public, anon, authenticated;
revoke all on function public.road_reports_in(double precision, double precision, double precision, double precision) from public;
grant execute on function public.road_reports_in(double precision, double precision, double precision, double precision) to anon, authenticated;
revoke all on function public.road_report_add(text, double precision, double precision, real) from public, anon;
grant execute on function public.road_report_add(text, double precision, double precision, real) to authenticated;
revoke all on function public.road_report_vote(uuid, boolean) from public, anon;
grant execute on function public.road_report_vote(uuid, boolean) to authenticated;
