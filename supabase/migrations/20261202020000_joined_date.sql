-- A public profile's "On Travyy since" is when the account was made.
--
-- It was the profile row's `created_at`, which for accounts older than the `create_profile`
-- trigger is the day 20261202010000 added their missing row, so they all looked brand new.

create or replace function public.public_profile(handle text) returns table (
  username text,
  display_name text,
  bio text,
  joined_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.username, p.display_name, p.bio, u.created_at
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.username = private.normalize_username(handle);
$$;

-- Same rights as before: `create or replace` keeps them, this only restates them.
revoke all on function public.public_profile(text) from public;
grant execute on function public.public_profile(text) to anon, authenticated;
