-- Accounts and the public API.
--
-- 1. Google sign-in. The app's anonymous accounts (people, reviews, road reports) get a Google
--    identity linked to them (Supabase "manual linking"), so friends and reviews are kept and
--    come back on any device. Reviews and road reports used their own anonymous accounts, so
--    their rows are handed over to the Google account once:
--      old account:    account_handover_start()      -> a one-time code (5 minutes)
--      Google account: account_handover_finish(code)  -> moves the rows
--
-- 2. API keys for the REST API and the MCP server (apps/server, deployed as a Cloudflare Worker).
--      api_plans      what each plan allows: monthly calls, calls a minute, which tools, price.
--                     Edit the rows to change pricing; nothing in the code needs to change.
--      api_accounts   the plan of each signed-in (Google) user, set by the payment webhook.
--      api_keys       keys, stored only as a SHA-256 hash; the key itself is shown once.
--      api_usage      calls per user per month (the quota) and per day and tool (the dashboard).
--      api_secrets    the shared secret the Worker sends to api_gate / api_billing_set.
--                     Set it with: insert into public.api_secrets values ('server', '<secret>')
--                     on conflict (name) do update set value = excluded.value;
--
-- Nobody touches the tables directly (RLS on, no policies, no table rights). Everything goes
-- through the functions below. Privacy: the usage tables hold counts per tool, never what was
-- searched or where.

create extension if not exists pgcrypto with schema extensions;

-- ---------- 1. handing reviews and road reports over to the Google account ----------

create table if not exists public.account_handover (
  code text primary key,
  from_user uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null
);
alter table public.account_handover enable row level security;
revoke all on public.account_handover from anon, authenticated;

create or replace function public.account_is_google() returns boolean
language sql stable set search_path = '' as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, true) = false and auth.uid() is not null
$$;

create or replace function public.account_handover_start() returns text
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  c text;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  delete from public.account_handover where expires_at < now() or from_user = uid;
  c := encode(extensions.gen_random_bytes(18), 'hex');
  insert into public.account_handover (code, from_user, expires_at) values (c, uid, now() + interval '5 minutes');
  return c;
end $$;

create or replace function public.account_handover_finish(p_code text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  old uuid;
  moved_reviews integer := 0;
  moved_reports integer := 0;
begin
  if not public.account_is_google() then raise exception 'sign in with Google first' using errcode = '28000'; end if;
  delete from public.account_handover where code = p_code and expires_at > now() returning from_user into old;
  if old is null then raise exception 'unknown or expired code' using errcode = '22023'; end if;
  if old = uid then return json_build_object('reviews', 0, 'reports', 0); end if;

  -- Reviews: where both accounts reviewed the same place, keep the newer one.
  delete from public.place_reviews o using public.place_reviews n
    where o.created_by = old and n.created_by = uid and n.place_key = o.place_key and n.updated_at >= o.updated_at;
  delete from public.place_reviews n using public.place_reviews o
    where o.created_by = old and n.created_by = uid and n.place_key = o.place_key;
  update public.place_reviews set created_by = uid where created_by = old;
  get diagnostics moved_reviews = row_count;
  delete from public.place_review_flags o using public.place_review_flags n
    where o.user_id = old and n.user_id = uid and n.review_id = o.review_id;
  update public.place_review_flags set user_id = uid where user_id = old;

  update public.road_reports set created_by = uid where created_by = old;
  get diagnostics moved_reports = row_count;
  delete from public.road_report_votes o using public.road_report_votes n
    where o.user_id = old and n.user_id = uid and n.report_id = o.report_id;
  update public.road_report_votes set user_id = uid where user_id = old;

  return json_build_object('reviews', moved_reviews, 'reports', moved_reports);
end $$;

revoke all on function public.account_is_google() from public, anon;
grant execute on function public.account_is_google() to authenticated;
revoke all on function public.account_handover_start() from public, anon;
grant execute on function public.account_handover_start() to authenticated;
revoke all on function public.account_handover_finish(text) from public, anon;
grant execute on function public.account_handover_finish(text) to authenticated;

-- ---------- 2. API plans, keys and usage ----------

create table if not exists public.api_plans (
  id text primary key,
  name text not null,
  monthly_calls integer not null,
  per_minute integer not null,
  -- null = every tool the server offers.
  tools text[],
  price_usd numeric(10, 2) not null default 0,
  -- The payment provider's price id for this plan (Paddle "pri_…"), '' = not for sale yet.
  billing_price_id text not null default '',
  commercial boolean not null default false,
  sort integer not null default 0,
  active boolean not null default true
);

create table if not exists public.api_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text not null default 'free' references public.api_plans (id),
  status text not null default 'active',
  billing_customer text,
  billing_subscription text,
  renews_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  prefix text not null,
  hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  minute_start timestamptz not null default now(),
  minute_calls integer not null default 0
);
create index if not exists api_keys_user on public.api_keys (user_id);

create table if not exists public.api_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  month date not null,
  calls integer not null default 0,
  primary key (user_id, month)
);

create table if not exists public.api_usage_daily (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  tool text not null,
  calls integer not null default 0,
  primary key (user_id, day, tool)
);

create table if not exists public.api_secrets (
  name text primary key,
  value text not null check (length(value) >= 32)
);

alter table public.api_plans enable row level security;
alter table public.api_accounts enable row level security;
alter table public.api_keys enable row level security;
alter table public.api_usage enable row level security;
alter table public.api_usage_daily enable row level security;
alter table public.api_secrets enable row level security;
revoke all on public.api_plans, public.api_accounts, public.api_keys, public.api_usage, public.api_usage_daily, public.api_secrets from anon, authenticated;

-- Starting plans. Prices are placeholders until the business side decides: edit these rows.
-- "commercial" plans include only tools whose data sources allow commercial use
-- (docs/data-sources.md): our own geodata, places, reviews and road alerts, plus OSM/Wikimedia.
insert into public.api_plans (id, name, monthly_calls, per_minute, tools, price_usd, commercial, sort) values
  ('free', 'חינם (לא מסחרי)', 1000, 10, array[
    'search_places', 'reverse_geocode', 'place_details', 'identify_place', 'search_nearby', 'places_inside',
    'place_photos', 'place_summary', 'road_alerts',
    'weather_forecast', 'air_quality', 'marine_forecast',
    'transit_directions', 'transit_departures', 'transit_trip',
    'flight_position', 'flight_route', 'flight_track', 'live_flights',
    'live_ships', 'ship_track', 'vessel_info'], 0, false, 0),
  ('starter', 'Starter', 50000, 60, array[
    'search_places', 'reverse_geocode', 'place_details', 'identify_place', 'search_nearby', 'places_inside',
    'place_photos', 'place_summary', 'road_alerts'], 19, true, 1),
  ('pro', 'Pro', 500000, 300, array[
    'search_places', 'reverse_geocode', 'place_details', 'identify_place', 'search_nearby', 'places_inside',
    'place_photos', 'place_summary', 'road_alerts'], 99, true, 2)
on conflict (id) do nothing;

-- Plans for the pricing table (anyone).
create or replace function public.api_plans_list() returns json
language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(json_build_object(
    'id', id, 'name', name, 'monthlyCalls', monthly_calls, 'perMinute', per_minute, 'tools', tools,
    'priceUsd', price_usd, 'commercial', commercial, 'forSale', billing_price_id <> '', 'priceId', billing_price_id
  ) order by sort), '[]'::json)
  from public.api_plans where active
$$;

-- My plan, usage this month, and keys (without the keys themselves).
create or replace function public.api_me() returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  this_month date := date_trunc('month', now() at time zone 'utc')::date;
begin
  if not public.account_is_google() then raise exception 'sign in with Google first' using errcode = '28000'; end if;
  return json_build_object(
    'plan', coalesce((select plan from public.api_accounts where user_id = uid), 'free'),
    'status', coalesce((select status from public.api_accounts where user_id = uid), 'active'),
    'renewsAt', (select renews_at from public.api_accounts where user_id = uid),
    'used', coalesce((select calls from public.api_usage u where u.user_id = uid and u.month = this_month), 0),
    'keys', coalesce((select json_agg(json_build_object('id', id, 'name', name, 'prefix', prefix, 'createdAt', created_at, 'lastUsedAt', last_used_at) order by created_at)
      from public.api_keys where user_id = uid and revoked_at is null), '[]'::json),
    'days', coalesce((select json_agg(json_build_object('day', day, 'tool', tool, 'calls', calls) order by day, tool)
      from public.api_usage_daily d where d.user_id = uid and d.day >= (now() - interval '30 days')::date), '[]'::json)
  );
end $$;

-- A new key: returned once, kept only as a hash.
create or replace function public.api_key_create(p_name text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  k text;
  kid uuid;
begin
  if not public.account_is_google() then raise exception 'sign in with Google first' using errcode = '28000'; end if;
  if (select count(*) from public.api_keys where user_id = uid and revoked_at is null) >= 5 then
    raise exception 'at most 5 keys' using errcode = '54000';
  end if;
  insert into public.api_accounts (user_id) values (uid) on conflict (user_id) do nothing;
  k := 'nm_' || encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.api_keys (user_id, name, prefix, hash)
    values (uid, coalesce(nullif(trim(p_name), ''), 'מפתח'), left(k, 10), encode(extensions.digest(k, 'sha256'), 'hex'))
    returning id into kid;
  return json_build_object('id', kid, 'key', k);
end $$;

create or replace function public.api_key_revoke(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.api_keys set revoked_at = now() where id = p_id and user_id = auth.uid() and revoked_at is null
$$;

create or replace function public.api_secret_ok(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.api_secrets where name = 'server' and value = p_secret)
$$;

-- Called by the API server before every tool call: is this key allowed this tool now? Counts the call.
-- p_hash is the SHA-256 (hex) of the key; the key itself never reaches the database.
create or replace function public.api_gate(p_secret text, p_hash text, p_tool text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  k public.api_keys%rowtype;
  p public.api_plans%rowtype;
  this_month date := date_trunc('month', now() at time zone 'utc')::date;
  used integer;
begin
  if not public.api_secret_ok(p_secret) then raise exception 'bad secret' using errcode = '28000'; end if;
  select * into k from public.api_keys where hash = p_hash and revoked_at is null for update;
  if not found then return json_build_object('ok', false, 'reason', 'bad_key'); end if;
  select pl.* into p from public.api_plans pl
    where pl.id = coalesce((select plan from public.api_accounts where user_id = k.user_id), 'free');
  if p.tools is not null and not (p_tool = any (p.tools)) then
    return json_build_object('ok', false, 'reason', 'tool_not_in_plan', 'plan', p.id);
  end if;
  -- Calls a minute, per key.
  if k.minute_start < now() - interval '1 minute' then
    update public.api_keys set minute_start = now(), minute_calls = 1, last_used_at = now() where id = k.id;
  elsif k.minute_calls >= p.per_minute then
    return json_build_object('ok', false, 'reason', 'rate_limited', 'plan', p.id,
      'retryAfter', greatest(1, ceil(extract(epoch from k.minute_start + interval '1 minute' - now()))::integer));
  else
    update public.api_keys set minute_calls = minute_calls + 1, last_used_at = now() where id = k.id;
  end if;
  -- Calls a month, per user (all their keys together).
  insert into public.api_usage (user_id, month, calls) values (k.user_id, this_month, 1)
    on conflict (user_id, month) do update set calls = public.api_usage.calls + 1
    returning calls into used;
  if used > p.monthly_calls then
    update public.api_usage set calls = calls - 1 where user_id = k.user_id and api_usage.month = this_month;
    return json_build_object('ok', false, 'reason', 'quota', 'plan', p.id, 'quota', p.monthly_calls);
  end if;
  insert into public.api_usage_daily (user_id, day, tool, calls) values (k.user_id, (now() at time zone 'utc')::date, left(p_tool, 60), 1)
    on conflict (user_id, day, tool) do update set calls = public.api_usage_daily.calls + 1;
  return json_build_object('ok', true, 'plan', p.id, 'used', used, 'quota', p.monthly_calls, 'commercial', p.commercial);
end $$;

-- Called by the API server's payment webhook: sets a user's plan.
create or replace function public.api_billing_set(p_secret text, p_user uuid, p_price_id text, p_status text, p_customer text, p_subscription text, p_renews timestamptz)
returns json
language plpgsql security definer set search_path = '' as $$
declare
  plan_id text;
begin
  if not public.api_secret_ok(p_secret) then raise exception 'bad secret' using errcode = '28000'; end if;
  select id into plan_id from public.api_plans where billing_price_id = p_price_id and p_price_id <> '';
  if plan_id is null then return json_build_object('ok', false, 'reason', 'unknown_price'); end if;
  if not exists (select 1 from auth.users where id = p_user) then return json_build_object('ok', false, 'reason', 'unknown_user'); end if;
  -- An ended subscription drops back to the free plan.
  if p_status in ('canceled', 'past_due', 'paused') then plan_id := 'free'; end if;
  insert into public.api_accounts (user_id, plan, status, billing_customer, billing_subscription, renews_at, updated_at)
    values (p_user, plan_id, p_status, p_customer, p_subscription, p_renews, now())
    on conflict (user_id) do update set plan = excluded.plan, status = excluded.status,
      billing_customer = excluded.billing_customer, billing_subscription = excluded.billing_subscription,
      renews_at = excluded.renews_at, updated_at = now();
  return json_build_object('ok', true, 'plan', plan_id);
end $$;

revoke all on function public.api_plans_list() from public;
grant execute on function public.api_plans_list() to anon, authenticated;
revoke all on function public.api_me() from public, anon;
grant execute on function public.api_me() to authenticated;
revoke all on function public.api_key_create(text) from public, anon;
grant execute on function public.api_key_create(text) to authenticated;
revoke all on function public.api_key_revoke(uuid) from public, anon;
grant execute on function public.api_key_revoke(uuid) to authenticated;
revoke all on function public.api_secret_ok(text) from public, anon, authenticated;
-- The server calls these with the publishable key; the shared secret is what protects them.
revoke all on function public.api_gate(text, text, text) from public;
grant execute on function public.api_gate(text, text, text) to anon;
revoke all on function public.api_billing_set(text, uuid, text, text, text, text, timestamptz) from public;
grant execute on function public.api_billing_set(text, uuid, text, text, text, text, timestamptz) to anon;
