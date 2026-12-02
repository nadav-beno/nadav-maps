-- Place reviews ("ביקורות"): star ratings, quick tags and short reviews people leave on a place
-- card, after arriving somewhere with navigation, or by bringing the reviews they already wrote
-- on Google Maps (Google Takeout). Shown on place cards by packages/features/reviews.
--
--   place_reviews       one row per person per place: stars 1-5, tags, optional text.
--   place_review_flags  "this review is inappropriate": one per person per review; three hide it.
--
-- The same shop can reach us under several ids (OSM, Overture, an imported Google review that
-- only has a name and a point), so reading matches by id OR by "within about 60 m with a
-- similar name" (pg_trgm).
--
-- Nobody touches the tables directly (RLS on, no policies, no table rights). Reading goes
-- through place_reviews_for (anyone with the publishable key); writing needs an anonymous
-- sign-in, so one person counts once per place.
-- Privacy: we keep the place's own position and name, never where the reviewer was. The
-- reviewer's id is kept so they can edit or delete their review; it goes with their anonymous
-- account.

create extension if not exists pg_trgm with schema extensions;

create table if not exists public.place_reviews (
  id uuid primary key default gen_random_uuid(),
  place_key text not null check (length(place_key) between 1 and 200),
  name text not null check (length(name) between 1 and 200),
  lng double precision not null check (lng between -180 and 180),
  lat double precision not null check (lat between -90 and 90),
  stars smallint not null check (stars between 1 and 5),
  tags text[] not null default '{}' check (cardinality(tags) <= 12),
  body text check (body is null or length(body) <= 2000),
  source text not null default 'app' check (source in ('app', 'google_import')),
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  flags integer not null default 0,
  unique (created_by, place_key)
);
create index if not exists place_reviews_key on public.place_reviews (place_key);
create index if not exists place_reviews_where on public.place_reviews (lat, lng);

create table if not exists public.place_review_flags (
  review_id uuid not null references public.place_reviews (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (review_id, user_id)
);

alter table public.place_reviews enable row level security;
alter table public.place_review_flags enable row level security;
revoke all on public.place_reviews, public.place_review_flags from anon, authenticated;

-- Lower case, no punctuation, single spaces: "Café  Aroma!" and "cafe aroma" compare alike.
create or replace function public.place_review_norm(p text) returns text
language sql immutable set search_path = '' as $$
  select trim(regexp_replace(lower(coalesce(p, '')), '[^[:alnum:]]+', ' ', 'g'));
$$;

-- The reviews of one place: by its id, or anything within ~60 m whose name looks the same.
-- Returns {count, avg, hist[5], tags{tag: n}, reviews[newest 30]}.
create or replace function public.place_reviews_for(p_key text, p_lng double precision, p_lat double precision, p_name text)
returns json language sql stable security definer set search_path = '' as $$
  with m as (
    select r.* from public.place_reviews r
    where r.flags < 3
      and (
        r.place_key = p_key
        or (
          abs(r.lat - p_lat) < 0.00055 and abs(r.lng - p_lng) < 0.00065
          and (
            public.place_review_norm(r.name) = public.place_review_norm(p_name)
            or extensions.similarity(public.place_review_norm(r.name), public.place_review_norm(p_name)) >= 0.45
          )
        )
      )
  ),
  -- One person, one vote, even if they rated the same shop under two ids.
  one as (
    select distinct on (created_by) * from m order by created_by, updated_at desc
  )
  select json_build_object(
    'count', (select count(*) from one),
    'avg', (select round(avg(stars)::numeric, 2) from one),
    'hist', (select json_build_array(
      count(*) filter (where stars = 1), count(*) filter (where stars = 2), count(*) filter (where stars = 3),
      count(*) filter (where stars = 4), count(*) filter (where stars = 5)) from one),
    'tags', (select coalesce(json_object_agg(t, n), '{}'::json) from (
      select t, count(*) as n from one, unnest(one.tags) as t group by t) x),
    'reviews', (select coalesce(json_agg(json_build_object(
        'id', id, 'stars', stars, 'tags', tags, 'body', body, 'created_at', created_at,
        'source', source, 'mine', created_by is not distinct from auth.uid()
      ) order by (created_by is not distinct from auth.uid()) desc, (body is not null) desc, updated_at desc), '[]'::json)
      from (select * from one order by (created_by is not distinct from auth.uid()) desc, (body is not null) desc, updated_at desc limit 30) y)
  );
$$;

-- Rate a place (again): one review per person per place, the newest wins. At most 60 an hour.
create or replace function public.place_review_set(
  p_key text, p_name text, p_lng double precision, p_lat double precision,
  p_stars integer, p_tags text[] default '{}', p_body text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  rid uuid;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if (select count(*) from public.place_reviews where created_by = uid and updated_at > now() - interval '1 hour' and source = 'app') >= 60 then
    raise exception 'too many reviews' using errcode = '54000';
  end if;
  insert into public.place_reviews (place_key, name, lng, lat, stars, tags, body, source, created_by)
    values (p_key, left(p_name, 200), p_lng, p_lat, p_stars, coalesce(p_tags, '{}'), nullif(left(trim(p_body), 2000), ''), 'app', uid)
    on conflict (created_by, place_key) do update set
      name = excluded.name, lng = excluded.lng, lat = excluded.lat, stars = excluded.stars,
      tags = excluded.tags, body = excluded.body, source = 'app', updated_at = now(), flags = 0
    returning id into rid;
  delete from public.place_review_flags where review_id = rid;
  return rid;
end $$;

-- Bring your own Google Maps reviews (Takeout): up to 1000 per call,
-- [{name, lng, lat, stars, body?, date?}]. Each becomes yours under the key
-- "takeout:<lat>,<lng>" so importing the same file twice changes nothing. Returns how many.
create or replace function public.place_review_import(p_rows json)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  n integer;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if json_typeof(p_rows) <> 'array' or json_array_length(p_rows) > 1000 then
    raise exception 'bad rows' using errcode = '22023';
  end if;
  insert into public.place_reviews (place_key, name, lng, lat, stars, body, source, created_by, created_at, updated_at)
  select distinct on (k)
    k, left(x.name, 200), x.lng, x.lat, x.stars, nullif(left(trim(x.body), 2000), ''), 'google_import', uid,
    coalesce(x.date, now()), coalesce(x.date, now())
  from (
    select r.name, r.lng, r.lat, r.stars, r.body, least(r.date, now()) as date,
      'takeout:' || round(r.lat::numeric, 5) || ',' || round(r.lng::numeric, 5) as k
    from json_to_recordset(p_rows) as r(name text, lng double precision, lat double precision, stars integer, body text, date timestamptz)
    where r.name is not null and length(trim(r.name)) > 0
      and r.lng between -180 and 180 and r.lat between -90 and 90 and r.stars between 1 and 5
  ) x
  order by k, x.date desc nulls last
  on conflict (created_by, place_key) do update set
    name = excluded.name, stars = excluded.stars, body = excluded.body, updated_at = excluded.updated_at
    where public.place_reviews.source = 'google_import';
  get diagnostics n = row_count;
  return n;
end $$;

-- Delete my review of this place (or every review I imported from Google, with p_key = 'takeout:*').
create or replace function public.place_review_delete(p_key text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  n integer;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if p_key = 'takeout:*' then
    delete from public.place_reviews where created_by = uid and source = 'google_import';
  else
    delete from public.place_reviews where created_by = uid and place_key = p_key;
  end if;
  get diagnostics n = row_count;
  return n;
end $$;

-- My reviews, newest first (the "הביקורות שלי" screen).
create or replace function public.place_reviews_mine()
returns json language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(json_build_object(
    'id', id, 'place_key', place_key, 'name', name, 'lng', lng, 'lat', lat, 'stars', stars, 'tags', tags,
    'body', body, 'source', source, 'created_at', created_at
  ) order by updated_at desc), '[]'::json)
  from (select * from public.place_reviews where created_by = auth.uid() order by updated_at desc limit 2000) r;
$$;

-- "Report this review": three different people hide it until its author edits it.
create or replace function public.place_review_flag(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  insert into public.place_review_flags (review_id, user_id) values (p_id, uid) on conflict do nothing;
  if found then
    update public.place_reviews set flags = flags + 1 where id = p_id and created_by <> uid;
  end if;
end $$;

revoke all on function public.place_review_norm(text) from public, anon, authenticated;
revoke all on function public.place_reviews_for(text, double precision, double precision, text) from public;
grant execute on function public.place_reviews_for(text, double precision, double precision, text) to anon, authenticated;
revoke all on function public.place_review_set(text, text, double precision, double precision, integer, text[], text) from public, anon;
grant execute on function public.place_review_set(text, text, double precision, double precision, integer, text[], text) to authenticated;
revoke all on function public.place_review_import(json) from public, anon;
grant execute on function public.place_review_import(json) to authenticated;
revoke all on function public.place_review_delete(text) from public, anon;
grant execute on function public.place_review_delete(text) to authenticated;
revoke all on function public.place_reviews_mine() from public, anon;
grant execute on function public.place_reviews_mine() to authenticated;
revoke all on function public.place_review_flag(uuid) from public, anon;
grant execute on function public.place_review_flag(uuid) to authenticated;
