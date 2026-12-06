-- Trip sync: a person's trips, their plans and their costs are backed up and reach their other
-- phones. See docs/BACKEND.md, "How sync should work".
--
-- The phone writes through the four `save_*` functions below rather than upserting the tables
-- directly. An upsert through the API sets every column it was sent, `trip_id` included, so it
-- would need `update (trip_id)` granted, and that would let a cost or a stop be moved to another
-- trip. These functions insert new rows and update existing ones without ever touching `id` or
-- `trip_id`. They run as the caller (not `security definer`), so every policy and grant still
-- applies exactly as it does to a direct write.

-- ---------------------------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------------------------

-- Added from a link someone shared: doesn't count against the free plan's trips.
alter table public.trips add column from_link boolean not null default false;
grant update (from_link) on public.trips to authenticated;

-- Which of the planner's saved places a stop is a copy of. Null for a stop that isn't anyone's
-- saved place. One place appears once per trip, which is what lets the phone save a whole plan
-- without knowing the stops' ids.
alter table public.trip_stops add column place_id uuid;
alter table public.trip_stops add constraint trip_stops_trip_place unique (trip_id, place_id);
alter table public.trip_stops alter column id set default gen_random_uuid();

-- ---------------------------------------------------------------------------------------------
-- Writing
-- ---------------------------------------------------------------------------------------------

-- Saves trips and replaces each one's plan. `payload` is
-- `[{id, name, city, day_count, from_link, created_at, stops: [{place_id, day, position, name,
-- city, country_code, category, lat, lng}]}]`. Saving a trip brings it back if it was deleted, as
-- saving a place does. Stops missing from the plan are marked deleted.
create function public.save_trips(payload jsonb) returns void
language plpgsql
set search_path = ''
as $$
declare
  t record;
begin
  for t in
    select *
    from jsonb_to_recordset(payload) as x(
      id uuid, name text, city text, day_count integer, from_link boolean, created_at timestamptz,
      stops jsonb
    )
  loop
    -- Update, else insert, not `on conflict`: an upsert must also pass the read policy, and
    -- "is on this trip" can't see a trip the same statement is creating.
    update public.trips cur
    set name = t.name,
        city = coalesce(t.city, ''),
        day_count = t.day_count,
        from_link = coalesce(t.from_link, false),
        deleted_at = null
    where cur.id = t.id;
    if not found then
      -- Someone else's trip isn't visible to update, so this insert fails on its id.
      insert into public.trips (id, name, city, day_count, from_link, created_at)
      values (
        t.id, t.name, coalesce(t.city, ''), t.day_count, coalesce(t.from_link, false),
        coalesce(t.created_at, now())
      );
    end if;

    insert into public.trip_stops as cur
      (trip_id, place_id, day, position, name, city, country_code, category, lat, lng)
    select t.id, s.place_id, s.day, s.position, s.name, s.city, s.country_code, s.category, s.lat, s.lng
    from jsonb_to_recordset(coalesce(t.stops, '[]'::jsonb)) as s(
      place_id uuid, day integer, position integer, name text, city text, country_code text,
      category text, lat double precision, lng double precision
    )
    on conflict (trip_id, place_id) do update
      set day = excluded.day,
          position = excluded.position,
          name = excluded.name,
          city = excluded.city,
          country_code = excluded.country_code,
          category = excluded.category,
          lat = excluded.lat,
          lng = excluded.lng,
          deleted_at = null;

    update public.trip_stops st
    set deleted_at = now()
    where st.trip_id = t.id
      and st.deleted_at is null
      and st.place_id is not null
      and st.place_id not in (
        select (e ->> 'place_id')::uuid from jsonb_array_elements(coalesce(t.stops, '[]'::jsonb)) e
      );
  end loop;
end;
$$;

-- `[{id, trip_id, name, is_self}]`. The person holding the phone is linked to their account, unless
-- another name on that trip already is. A name someone has claimed stays theirs.
create function public.save_trip_members(payload jsonb) returns void
language sql
set search_path = ''
as $$
  insert into public.trip_members as cur (id, trip_id, name, user_id)
  select
    m.id,
    m.trip_id,
    m.name,
    case
      when coalesce(m.is_self, false) and not exists (
        select 1
        from public.trip_members o
        where o.trip_id = m.trip_id and o.user_id = (select auth.uid()) and o.id <> m.id
      ) then (select auth.uid())
    end
  from jsonb_to_recordset(payload) as m(id uuid, trip_id uuid, name text, is_self boolean)
  on conflict (id) do update
    set name = excluded.name,
        user_id = coalesce(cur.user_id, excluded.user_id),
        deleted_at = null
    where cur.trip_id = excluded.trip_id;
$$;

-- `[{id, trip_id, title, category, spent_on, amount_minor, original, payers, split_mode, shares,
-- stop, created_at}]`, as on the phone. The checks on `expenses` still refuse one that doesn't add up.
create function public.save_expenses(payload jsonb) returns void
language sql
set search_path = ''
as $$
  insert into public.expenses as cur (
    id, trip_id, title, category, spent_on, amount_minor, original, payers, split_mode, shares, stop,
    created_at
  )
  select
    e.id, e.trip_id, e.title, e.category, e.spent_on, e.amount_minor, e.original, e.payers,
    e.split_mode, e.shares, e.stop, coalesce(e.created_at, now())
  from jsonb_to_recordset(payload) as e(
    id uuid, trip_id uuid, title text, category text, spent_on date, amount_minor bigint,
    original jsonb, payers jsonb, split_mode text, shares jsonb, stop jsonb, created_at timestamptz
  )
  on conflict (id) do update
    set title = excluded.title,
        category = excluded.category,
        spent_on = excluded.spent_on,
        amount_minor = excluded.amount_minor,
        original = excluded.original,
        payers = excluded.payers,
        split_mode = excluded.split_mode,
        shares = excluded.shares,
        stop = excluded.stop,
        deleted_at = null
    where cur.trip_id = excluded.trip_id;
$$;

-- `[{id, trip_id, from_member, to_member, amount_minor, paid_on, created_at}]`.
create function public.save_settlements(payload jsonb) returns void
language sql
set search_path = ''
as $$
  insert into public.settlements as cur (
    id, trip_id, from_member, to_member, amount_minor, paid_on, created_at
  )
  select s.id, s.trip_id, s.from_member, s.to_member, s.amount_minor, s.paid_on, coalesce(s.created_at, now())
  from jsonb_to_recordset(payload) as s(
    id uuid, trip_id uuid, from_member uuid, to_member uuid, amount_minor bigint, paid_on date,
    created_at timestamptz
  )
  on conflict (id) do update
    set from_member = excluded.from_member,
        to_member = excluded.to_member,
        amount_minor = excluded.amount_minor,
        paid_on = excluded.paid_on,
        deleted_at = null
    where cur.trip_id = excluded.trip_id;
$$;

revoke all on function public.save_trips(jsonb) from public, anon;
revoke all on function public.save_trip_members(jsonb) from public, anon;
revoke all on function public.save_expenses(jsonb) from public, anon;
revoke all on function public.save_settlements(jsonb) from public, anon;

grant execute on function public.save_trips(jsonb) to authenticated;
grant execute on function public.save_trip_members(jsonb) to authenticated;
grant execute on function public.save_expenses(jsonb) to authenticated;
grant execute on function public.save_settlements(jsonb) to authenticated;
