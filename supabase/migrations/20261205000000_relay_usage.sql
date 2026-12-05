-- Edge Function usage, counted by the functions themselves (packages/tools/src/usage-meter.ts).
-- The Free Plan allows 500,000 Edge Function calls a month for the whole project; every live
-- layer poll (your bus, flights, ships) is one. The functions add their calls here about every
-- 30 s per instance, get the month's total back, and stop answering browsers ("paused") near the
-- cap instead of letting the project be restricted. A daily GitHub Action reads the total
-- (relay_usage_month, public: only counts) and opens an issue at 70%.
-- Only counts per day and function: no addresses, positions or anything about a user.

create table if not exists public.relay_usage (
  day date not null,
  fn text not null,
  calls bigint not null default 0,
  primary key (day, fn)
);
alter table public.relay_usage enable row level security;
revoke all on public.relay_usage from anon, authenticated;

create or replace function public.relay_usage_add(p_fn text, p_calls integer)
returns bigint
language sql
security definer
set search_path = public
as $$
  insert into relay_usage (day, fn, calls)
  values ((now() at time zone 'utc')::date, left(p_fn, 20), greatest(0, least(p_calls, 100000)))
  on conflict (day, fn) do update set calls = relay_usage.calls + excluded.calls;
  select coalesce(sum(calls), 0)::bigint from relay_usage
  where day >= date_trunc('month', now() at time zone 'utc')::date;
$$;
revoke all on function public.relay_usage_add(text, integer) from public, anon, authenticated;
grant execute on function public.relay_usage_add(text, integer) to service_role;

create or replace function public.relay_usage_month()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'month', to_char(now() at time zone 'utc', 'YYYY-MM'),
    'calls', coalesce(sum(calls), 0),
    'today', coalesce(sum(calls) filter (where day = (now() at time zone 'utc')::date), 0),
    'by_fn', coalesce((select jsonb_object_agg(fn, c) from (select fn, sum(calls) c from relay_usage
      where day >= date_trunc('month', now() at time zone 'utc')::date group by fn) f), '{}'::jsonb)
  )
  from relay_usage where day >= date_trunc('month', now() at time zone 'utc')::date;
$$;
revoke all on function public.relay_usage_month() from public;
grant execute on function public.relay_usage_month() to anon, authenticated, service_role;
