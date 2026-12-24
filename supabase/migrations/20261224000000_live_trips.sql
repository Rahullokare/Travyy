-- Live shared trips: friends join a trip from a link and work on the same plan, either able to
-- edit it or only to look. See docs/ARCHITECTURE.md, 26.
--
-- * Two links per trip, one per role, kept in `trip_invites`. The old `trips.invite_token` stops
--   working: everyone on a trip can read that row, so someone who may only look could have used it
--   to let themselves edit. (No app version ever sent that token to anyone.)
-- * `trip_members.role`. Editors change the plan and the costs. Viewers see the plan and who is on
--   the trip; the costs are not theirs to see.
-- * Leaving, or being taken out, keeps the name when costs mention it, so the group's balances
--   still add up; only the link to the account goes.

alter table public.trip_members
  add column role text not null default 'editor' check (role in ('editor', 'viewer'));

-- No policies and no grants: tokens come only from `trip_invite_link`.
create table public.trip_invites (
  trip_id uuid not null references public.trips (id) on delete cascade,
  role text not null check (role in ('editor', 'viewer')),
  token uuid not null default gen_random_uuid() unique,
  created_at timestamptz not null default now(),
  primary key (trip_id, role)
);
alter table public.trip_invites enable row level security;
revoke all on public.trip_invites from anon, authenticated;

create function private.owns_trip(trip uuid) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.trips t where t.id = trip and t.owner_id = (select auth.uid()));
$$;

-- The owner, or someone who joined as an editor.
create function private.can_edit_trip(trip uuid) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.owns_trip(trip)
    or exists (
      select 1 from public.trip_members m
      where m.trip_id = trip
        and m.user_id = (select auth.uid())
        and m.deleted_at is null
        and m.role = 'editor'
    );
$$;

-- ---------------------------------------------------------------------------------------------
-- Who may write what
-- ---------------------------------------------------------------------------------------------

drop policy "The owner changes the trip" on public.trips;
create policy "Editors change the trip" on public.trips
  for update to authenticated
  using (private.can_edit_trip(id))
  with check (private.can_edit_trip(id));

-- Editors change the name, the days and the currency. Deleting the trip (or bringing it back by
-- saving an old copy) stays with its owner. Kept as it was rather than refused, so a phone that
-- was offline when the trip was deleted can still finish its sync.
create function private.guard_trip() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null and old.owner_id <> (select auth.uid()) then
    new.deleted_at := old.deleted_at;
    new.from_link := old.from_link;
    new.invite_token := old.invite_token;
  end if;
  return new;
end;
$$;
create trigger trips_guard before update on public.trips
  for each row execute function private.guard_trip();

drop policy "People on a trip can add people" on public.trip_members;
create policy "Editors add people" on public.trip_members
  for insert to authenticated
  with check (private.can_edit_trip(trip_id) and (user_id is null or user_id = (select auth.uid())));

-- Your own row (to leave), and for editors the names nobody has claimed.
drop policy "People on a trip can rename names and themselves" on public.trip_members;
create policy "Editors rename names, everyone themselves" on public.trip_members
  for update to authenticated
  using (
    (user_id = (select auth.uid()) and private.is_trip_member(trip_id))
    or (user_id is null and private.can_edit_trip(trip_id))
  )
  with check (
    (user_id = (select auth.uid()) and private.is_trip_member(trip_id))
    or (user_id is null and private.can_edit_trip(trip_id))
  );

drop policy "People on a trip share its plan" on public.trip_stops;
create policy "People on a trip see its plan" on public.trip_stops
  for select to authenticated using (private.is_trip_member(trip_id));
create policy "Editors add stops" on public.trip_stops
  for insert to authenticated with check (private.can_edit_trip(trip_id));
create policy "Editors change stops" on public.trip_stops
  for update to authenticated
  using (private.can_edit_trip(trip_id)) with check (private.can_edit_trip(trip_id));
create policy "Editors remove stops" on public.trip_stops
  for delete to authenticated using (private.can_edit_trip(trip_id));

drop policy "People on a trip share its costs" on public.expenses;
create policy "Editors share the costs" on public.expenses
  for all to authenticated
  using (private.can_edit_trip(trip_id)) with check (private.can_edit_trip(trip_id));

drop policy "People on a trip share its payments" on public.settlements;
create policy "Editors share the payments" on public.settlements
  for all to authenticated
  using (private.can_edit_trip(trip_id)) with check (private.can_edit_trip(trip_id));

-- ---------------------------------------------------------------------------------------------
-- Inviting and joining
-- ---------------------------------------------------------------------------------------------

/** The token for this trip's edit or view-only link, made the first time. Editors can pass links on. */
create function public.trip_invite_link(trip uuid, invite_role text) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
  found_token uuid;
begin
  if not private.can_edit_trip(trip) then
    raise exception 'not_an_editor' using errcode = '42501';
  end if;
  select t.owner_id into owner from public.trips t where t.id = trip and t.deleted_at is null;
  if owner is null then
    raise exception 'trip_deleted' using errcode = 'P0002';
  end if;

  -- The owner is on the trip too: friends who set up the costs need them on the list.
  if not exists (select 1 from public.trip_members m where m.trip_id = trip and m.user_id = owner) then
    insert into public.trip_members (id, trip_id, name, user_id)
    values (
      gen_random_uuid(), trip,
      coalesce((select p.display_name from public.profiles p where p.id = owner), 'Organiser'),
      owner
    );
  end if;

  insert into public.trip_invites (trip_id, role) values (trip, invite_role) on conflict do nothing;
  select i.token into found_token
  from public.trip_invites i where i.trip_id = trip and i.role = invite_role;
  return found_token;
end;
$$;

/**
 * What an invite link opens, signed in or not: whoever holds the link may see the trip's name and
 * size before joining. The trip's id is only given to people already on it, and the names waiting
 * to be claimed only to someone signed in who could claim one.
 */
create function public.trip_invite(invite uuid) returns table (
  trip_id uuid,
  name text,
  city text,
  days integer,
  stops integer,
  people integer,
  owner_name text,
  owner_username text,
  role text,
  you text,
  names jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with found as (
    select t.id, t.name, t.city, t.day_count, t.owner_id, i.role,
      case
        when t.owner_id = (select auth.uid()) then 'owner'
        else (
          select m.role from public.trip_members m
          where m.trip_id = t.id and m.user_id = (select auth.uid()) and m.deleted_at is null
        )
      end as you
    from public.trip_invites i
    join public.trips t on t.id = i.trip_id and t.deleted_at is null
    where i.token = invite
  )
  select
    case when f.you is not null then f.id end,
    f.name,
    f.city,
    f.day_count,
    (select count(*)::integer from public.trip_stops s where s.trip_id = f.id and s.deleted_at is null),
    (
      select 1 + count(*)::integer from public.trip_members m
      where m.trip_id = f.id and m.deleted_at is null and m.user_id <> f.owner_id
    ),
    p.display_name,
    p.username,
    f.role,
    f.you,
    case
      when (select auth.uid()) is null or f.you is not null or f.role <> 'editor' then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name) order by m.created_at, m.name)
        from public.trip_members m
        where m.trip_id = f.id and m.user_id is null and m.deleted_at is null
      ), '[]'::jsonb)
    end
  from found f
  left join public.profiles p on p.id = f.owner_id;
$$;

-- Joins the caller with the role their link gives and returns the trip's id. With `claim`, an
-- editor takes over a name the organiser already added, so its costs become theirs. A second link
-- can raise a viewer to editor, never lower an editor.
create or replace function public.join_trip(token uuid, claim uuid default null) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  trip uuid;
  owner uuid;
  gives text;
begin
  if me is null then
    raise exception 'Sign in to join a trip' using errcode = '28000';
  end if;

  select t.id, t.owner_id, i.role into trip, owner, gives
  from public.trip_invites i
  join public.trips t on t.id = i.trip_id and t.deleted_at is null
  where i.token = join_trip.token;
  if trip is null then
    raise exception 'This invite link is no longer valid' using errcode = 'P0002';
  end if;
  if owner = me then
    return trip;
  end if;

  -- Already on it with at least this much access: the link gets tapped more than once.
  if exists (
    select 1 from public.trip_members m
    where m.trip_id = trip and m.user_id = me and m.deleted_at is null
      and (m.role = 'editor' or gives = 'viewer')
  ) then
    return trip;
  end if;

  update public.trip_members m set deleted_at = null, role = gives
  where m.trip_id = trip and m.user_id = me;
  if not found and claim is not null and gives = 'editor' then
    update public.trip_members m set user_id = me, role = gives
    where m.id = claim and m.trip_id = trip and m.user_id is null and m.deleted_at is null;
  end if;
  if not found then
    insert into public.trip_members (id, trip_id, name, user_id, role)
    values (
      gen_random_uuid(), trip,
      coalesce((select p.display_name from public.profiles p where p.id = me), 'New traveller'),
      me, gives
    );
  end if;

  -- Phones ask for "what changed since my last pull", and this trip may be older than that.
  -- Touching it makes it new to every phone of whoever joined.
  update public.trips t set name = t.name where t.id = trip;
  return trip;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- People on a trip
-- ---------------------------------------------------------------------------------------------

/** Takes an account off a trip. Its name stays while live costs mention it. */
create function private.unlink_from_trip(trip uuid, account uuid) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  member uuid;
  entry jsonb;
begin
  select m.id into member from public.trip_members m
  where m.trip_id = trip and m.user_id = account and m.deleted_at is null;
  if member is null then
    return false;
  end if;
  entry := jsonb_build_array(jsonb_build_object('memberId', member));
  update public.trip_members m
  set user_id = null,
      role = 'editor',
      deleted_at = case
        when exists (
          select 1 from public.expenses e
          where e.trip_id = trip and e.deleted_at is null and (e.payers @> entry or e.shares @> entry)
        ) or exists (
          select 1 from public.settlements s
          where s.trip_id = trip and s.deleted_at is null and member in (s.from_member, s.to_member)
        ) then null
        else now()
      end
  where m.id = member;
  return true;
end;
$$;

create function public.leave_trip(trip uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.owns_trip(trip) then
    raise exception 'owner_cannot_leave' using errcode = '42501';
  end if;
  perform private.unlink_from_trip(trip, auth.uid());
end;
$$;

/** The owner takes someone out. Both links are cancelled: that person has one of them. */
create function public.remove_from_trip(trip uuid, person uuid) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed boolean;
begin
  if not private.owns_trip(trip) or person = auth.uid() then
    raise exception 'only_the_owner' using errcode = '42501';
  end if;
  removed := private.unlink_from_trip(trip, person);
  delete from public.trip_invites i where i.trip_id = trip;
  return removed;
end;
$$;

/** The owner decides who edits. Taking editing away cancels the edit link, which would give it back. */
create function public.set_trip_role(trip uuid, person uuid, new_role text) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.owns_trip(trip) or person = auth.uid() then
    raise exception 'only_the_owner' using errcode = '42501';
  end if;
  update public.trip_members m set role = new_role
  where m.trip_id = trip and m.user_id = person and m.deleted_at is null;
  if not found then
    return false;
  end if;
  if new_role = 'viewer' then
    delete from public.trip_invites i where i.trip_id = trip and i.role = 'editor';
  end if;
  -- Their phone downloads the trip again: an editor gets the costs with it.
  update public.trips t set name = t.name where t.id = trip;
  return true;
end;
$$;

/** The owner stops sharing: everyone else is taken out and both links stop working. */
create function public.stop_sharing_trip(trip uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  person uuid;
begin
  if not private.owns_trip(trip) then
    raise exception 'only_the_owner' using errcode = '42501';
  end if;
  delete from public.trip_invites i where i.trip_id = trip;
  for person in
    select m.user_id from public.trip_members m
    where m.trip_id = trip and m.user_id is not null and m.user_id <> auth.uid() and m.deleted_at is null
  loop
    perform private.unlink_from_trip(trip, person);
  end loop;
end;
$$;

/** The accounts on a trip, owner first. Empty unless you are on it. */
create function public.trip_people(trip uuid) returns table (
  user_id uuid,
  display_name text,
  username text,
  role text,
  joined_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with people as (
    select t.owner_id as user_id, 'owner'::text as role, t.created_at as joined_at, 0 as rank
    from public.trips t where t.id = trip and t.deleted_at is null
    union all
    select m.user_id, m.role, m.created_at, 1
    from public.trip_members m
    join public.trips t on t.id = m.trip_id and t.deleted_at is null
    where m.trip_id = trip and m.deleted_at is null and m.user_id <> t.owner_id
  )
  select people.user_id, p.display_name, p.username, people.role, people.joined_at
  from people
  left join public.profiles p on p.id = people.user_id
  where private.is_trip_member(trip)
  order by people.rank, people.joined_at;
$$;

/** The caller's shared trips: ones they joined, and their own that have a link or friends on them. */
create function public.my_shared_trips() returns table (trip_id uuid, role text, people integer)
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select t.id, t.owner_id, 'owner'::text as role
    from public.trips t
    where t.owner_id = (select auth.uid()) and t.deleted_at is null
    union all
    select t.id, t.owner_id, m.role
    from public.trip_members m
    join public.trips t on t.id = m.trip_id and t.deleted_at is null
    where m.user_id = (select auth.uid()) and m.deleted_at is null and t.owner_id <> m.user_id
  ),
  counted as (
    select mine.*, (
      select 1 + count(*)::integer from public.trip_members m
      where m.trip_id = mine.id and m.deleted_at is null and m.user_id <> mine.owner_id
    ) as people
    from mine
  )
  select c.id, c.role, c.people from counted c
  where c.role <> 'owner' or c.people > 1
    or exists (select 1 from public.trip_invites i where i.trip_id = c.id);
$$;

-- When anything the caller can see on a trip last changed. What an open trip screen asks every few
-- seconds, so it only downloads when there is something new. Runs as the caller, under the policies.
create function public.trip_changed_at(trip uuid) returns timestamptz
language sql
stable
set search_path = ''
as $$
  select greatest(
    (select t.updated_at from public.trips t where t.id = trip),
    (select max(s.updated_at) from public.trip_stops s where s.trip_id = trip),
    (select max(m.updated_at) from public.trip_members m where m.trip_id = trip),
    (select max(e.updated_at) from public.expenses e where e.trip_id = trip),
    (select max(p.updated_at) from public.settlements p where p.trip_id = trip)
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- Saving, now that others may have changed the same trip
-- ---------------------------------------------------------------------------------------------

-- As before, plus `removed`: the place ids the phone took out. A phone working on a shared trip
-- sends it, and then only those stops go: a stop a friend added a moment ago, which this phone
-- hasn't seen, is no longer mistaken for one that was deleted.
create or replace function public.save_trips(payload jsonb) returns void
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
      stops jsonb, removed jsonb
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
      -- A trip you can't edit isn't visible to update, so this insert fails on its id.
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

    if jsonb_typeof(t.removed) = 'array' then
      update public.trip_stops st
      set deleted_at = now()
      where st.trip_id = t.id
        and st.deleted_at is null
        and st.place_id in (select r::uuid from jsonb_array_elements_text(t.removed) r);
    else
      update public.trip_stops st
      set deleted_at = now()
      where st.trip_id = t.id
        and st.deleted_at is null
        and st.place_id is not null
        and st.place_id not in (
          select (e ->> 'place_id')::uuid from jsonb_array_elements(coalesce(t.stops, '[]'::jsonb)) e
        );
    end if;
  end loop;
end;
$$;

-- As before, but a name that belongs to another account is left alone. Saving the people on a trip
-- sends all of them, and changing someone else's row is refused, which failed the whole save.
create or replace function public.save_trip_members(payload jsonb) returns void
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
  where not exists (
    select 1 from public.trip_members o
    where o.id = m.id and o.user_id is not null and o.user_id <> (select auth.uid())
  )
  on conflict (id) do update
    set name = excluded.name,
        user_id = coalesce(cur.user_id, excluded.user_id),
        deleted_at = null
    where cur.trip_id = excluded.trip_id;
$$;

-- ---------------------------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------------------------

revoke all on function
  private.owns_trip(uuid),
  private.can_edit_trip(uuid),
  private.guard_trip(),
  private.unlink_from_trip(uuid, uuid),
  public.trip_invite_link(uuid, text),
  public.trip_invite(uuid),
  public.leave_trip(uuid),
  public.remove_from_trip(uuid, uuid),
  public.set_trip_role(uuid, uuid, text),
  public.stop_sharing_trip(uuid),
  public.trip_people(uuid),
  public.my_shared_trips(),
  public.trip_changed_at(uuid)
from public, anon;

grant execute on function
  private.owns_trip(uuid),
  private.can_edit_trip(uuid),
  public.trip_invite_link(uuid, text),
  public.trip_invite(uuid),
  public.leave_trip(uuid),
  public.remove_from_trip(uuid, uuid),
  public.set_trip_role(uuid, uuid, text),
  public.stop_sharing_trip(uuid),
  public.trip_people(uuid),
  public.my_shared_trips(),
  public.trip_changed_at(uuid)
to authenticated;
grant execute on function public.trip_invite(uuid) to anon;
