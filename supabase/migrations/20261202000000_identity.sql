-- Identity: a username, a bio, and who can see them. See docs/SOCIAL_PLAN.md, Phase 1.
--
-- * `username` is how people find and link to you (travyy.netlify.app/@asha). It's unique,
--   lower case, and changed only through `claim_username`, which enforces the rules: the format,
--   a reserved list, and at most one change every 30 days after the first, so links keep working.
-- * Your name, username and bio are public once you have a username: `public_profile` shows them
--   to anyone with the link, signed in or not. Nothing else about you is.
-- * People in a shared vault with you can now read your profile row, like people on a trip with
--   you already could, so a vault can show who's in it.

alter table public.profiles
  add column username text unique check (
    username ~ '^[a-z0-9][a-z0-9._]{1,18}[a-z0-9]$' and username !~ '[._]{2}'
  ),
  add column bio text check (char_length(bio) between 1 and 160),
  -- When the username last changed. Null until the first change after claiming one.
  add column username_changed_at timestamptz;

-- Whether two accounts are in a shared vault together: the owner and anyone who joined.
create function private.shares_vault_with(other uuid) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.vault_members m where m.user_id = other and private.is_vault_member(m.vault_id)
  )
  or exists (
    select 1 from public.vaults v where v.user_id = other and private.is_vault_member(v.id)
  );
$$;

drop policy "Read your own profile and your fellow travellers'" on public.profiles;
create policy "Read your own profile, your fellow travellers' and your vault-mates'" on public.profiles
  for select to authenticated
  using (
    id = (select auth.uid()) or private.shares_trip_with(id) or private.shares_vault_with(id)
  );

-- Names nobody can take: the app's own words, and ones that would pass for staff.
create function private.is_reserved_username(name text) returns boolean
language sql
immutable
set search_path = ''
as $$
  select name = any (array[
    'about', 'account', 'admin', 'administrator', 'api', 'app', 'auth', 'blog', 'contact', 'help',
    'home', 'join', 'login', 'logout', 'me', 'mod', 'moderator', 'new', 'null', 'official', 'privacy',
    'profile', 'root', 'security', 'settings', 'share', 'shared', 'signin', 'signup', 'staff',
    'support', 'system', 'team', 'terms', 'travyy', 'travyyapp', 'trip', 'trips', 'undefined', 'user',
    'vault', 'vaults', 'www'
  ]) or name like 'travyy%';
$$;

-- What a name would be once claimed: trimmed, lower case, without a leading @.
create function private.normalize_username(name text) returns text
language sql
immutable
set search_path = ''
as $$
  select lower(regexp_replace(trim(coalesce(name, '')), '^@', ''));
$$;

/**
 * Whether the signed-in person could take this username: 'available', 'yours', 'taken',
 * 'reserved' or 'invalid'. For the live check while typing.
 */
create function public.username_status(name text) returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  wanted text := private.normalize_username(name);
  owner uuid;
begin
  if wanted !~ '^[a-z0-9][a-z0-9._]{1,18}[a-z0-9]$' or wanted ~ '[._]{2}' then
    return 'invalid';
  end if;
  if private.is_reserved_username(wanted) then
    return 'reserved';
  end if;
  select p.id into owner from public.profiles p where p.username = wanted;
  if owner is null then
    return 'available';
  end if;
  return case when owner = (select auth.uid()) then 'yours' else 'taken' end;
end;
$$;

/**
 * Takes a username for the signed-in person and returns it. Fails with one of these messages:
 * username_invalid, username_reserved, username_taken, username_too_soon (changed in the last
 * 30 days; the hint says when it can change again).
 */
create function public.claim_username(name text) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  wanted text := private.normalize_username(name);
  current_name text;
  changed_at timestamptz;
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  case public.username_status(wanted)
    when 'invalid' then raise exception 'username_invalid' using errcode = '22023';
    when 'reserved' then raise exception 'username_reserved' using errcode = '22023';
    when 'taken' then raise exception 'username_taken' using errcode = '23505';
    else null;
  end case;

  select p.username, p.username_changed_at into current_name, changed_at
  from public.profiles p where p.id = me for update;
  if current_name = wanted then
    return wanted;
  end if;
  if changed_at > now() - interval '30 days' then
    raise exception 'username_too_soon'
      using errcode = '22023', hint = (changed_at + interval '30 days')::text;
  end if;

  update public.profiles
  set username = wanted,
      -- The first username is free; changing it starts the clock.
      username_changed_at = case when current_name is null then null else now() end
  where id = me;
  return wanted;
exception
  -- Two people claiming the same name at once: the unique index decides.
  when unique_violation then
    raise exception 'username_taken' using errcode = '23505';
end;
$$;

/**
 * A profile as anyone with its link sees it: name, username, bio and when they joined. Only for
 * accounts that have a username. Callable signed out, for the web page at /@username.
 */
create function public.public_profile(handle text) returns table (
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
  select p.username, p.display_name, p.bio, p.created_at
  from public.profiles p
  where p.username = private.normalize_username(handle);
$$;

revoke all on function
  private.shares_vault_with(uuid),
  private.is_reserved_username(text),
  private.normalize_username(text),
  public.username_status(text),
  public.claim_username(text),
  public.public_profile(text)
from public, anon;

grant execute on function private.shares_vault_with(uuid) to authenticated;
grant execute on function public.username_status(text) to authenticated;
grant execute on function public.claim_username(text) to authenticated;
grant execute on function public.public_profile(text) to anon, authenticated;

-- The bio is yours to edit directly; the username only through claim_username.
grant update (bio) on public.profiles to authenticated;
