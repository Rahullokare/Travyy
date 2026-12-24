-- A viewer could leave a shared vault and join again with the same link to become an editor, because
-- joining always starts as one. This remembers who left as a viewer, so they come back as a viewer.
-- When the owner removes someone, or makes them an editor, nothing is remembered.
create table private.vault_left_as_viewer (
  vault_id uuid not null references public.vaults (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  primary key (vault_id, user_id)
);

alter table private.vault_left_as_viewer enable row level security;
revoke all on private.vault_left_as_viewer from public, anon, authenticated;

create function private.remember_viewer() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only leaving by yourself. When a vault or an account is deleted, its rows are going away too.
  if old.role = 'viewer' and old.user_id = (select auth.uid()) then
    insert into private.vault_left_as_viewer (vault_id, user_id)
    values (old.vault_id, old.user_id) on conflict do nothing;
  end if;
  return old;
end;
$$;

create trigger vault_members_remember_viewer after delete on public.vault_members
  for each row execute function private.remember_viewer();

create function private.rejoin_as_viewer() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.vault_left_as_viewer l
  where l.vault_id = new.vault_id and l.user_id = new.user_id;
  if found then
    new.role := 'viewer';
  end if;
  return new;
end;
$$;

create trigger vault_members_rejoin before insert on public.vault_members
  for each row execute function private.rejoin_as_viewer();

revoke all on function private.remember_viewer(), private.rejoin_as_viewer() from public, anon, authenticated;
