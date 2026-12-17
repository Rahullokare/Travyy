-- Every account has a profile row, and claiming a username works even when one is missing.
--
-- Accounts created before the `create_profile` trigger existed (20261116000000) have no row in
-- `profiles`. For them, saving a name or bio updated nothing, and `claim_username` returned the
-- name as if it had been saved. This adds the missing rows, and makes `claim_username` add one
-- itself if it ever finds none.

insert into public.profiles (id)
select u.id from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id);

create or replace function public.claim_username(name text) returns text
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

  insert into public.profiles (id) values (me) on conflict (id) do nothing;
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

-- Same rights as before: `create or replace` keeps them, this only restates them.
revoke all on function public.claim_username(text) from public, anon;
grant execute on function public.claim_username(text) to authenticated;

-- Postgres keeps 63 characters of a name; the policy added in 20261202000000 was cut short.
alter policy "Read your own profile, your fellow travellers' and your vault-m" on public.profiles
  rename to "Read profiles: yours, trip-mates' and vault-mates'";
