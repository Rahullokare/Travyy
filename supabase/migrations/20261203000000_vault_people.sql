-- Vault people: who is in a shared vault, and what each of them may do. See docs/SOCIAL_PLAN.md, 3.2.
--
-- Until now a shared vault knew only how many people were in it. This adds a role per member
-- (editors add and take out spots, viewers only look), lets the owner change roles, and one call
-- that lists everyone with their name, @username, role, when they joined and how many spots they
-- added. Profiles stay readable only through the existing rules; this call returns names only for
-- the people in a vault you are in yourself.

alter table public.vault_members
  add column role text not null default 'editor' check (role in ('editor', 'viewer'));

-- The owner, or someone who joined as an editor.
create function private.can_edit_vault(vault uuid) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    exists (select 1 from public.vaults v where v.id = vault and v.user_id = (select auth.uid()))
    or exists (
      select 1 from public.vault_members m
      where m.vault_id = vault and m.user_id = (select auth.uid()) and m.role = 'editor'
    );
$$;

revoke all on function private.can_edit_vault(uuid) from public, anon;
grant execute on function private.can_edit_vault(uuid) to authenticated;

-- Viewers can see the spots but not add or take them out.
drop policy "People in a vault add spots as themselves" on public.vault_spots;
create policy "Editors add spots as themselves" on public.vault_spots
  for insert to authenticated
  with check (private.can_edit_vault(vault_id) and added_by = (select auth.uid()));

drop policy "People in a vault can take spots out" on public.vault_spots;
create policy "Editors can take spots out" on public.vault_spots
  for update to authenticated
  using (private.can_edit_vault(vault_id))
  with check (private.can_edit_vault(vault_id));

-- The owner decides who edits. Members can't promote themselves: only the owner passes this.
create policy "The owner sets roles" on public.vault_members
  for update to authenticated
  using (private.owns_vault(vault_id))
  with check (private.owns_vault(vault_id));

grant update (role) on public.vault_members to authenticated;

-- Everyone in a vault, owner first, then by when they joined. Empty unless you are in it.
create function public.vault_people(vault uuid) returns table (
  user_id uuid,
  display_name text,
  username text,
  role text,
  joined_at timestamptz,
  spots integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with people as (
    select v.user_id, 'owner'::text as role, v.created_at as joined_at, 0 as rank
    from public.vaults v
    where v.id = vault and v.deleted_at is null
    union all
    select m.user_id, m.role, m.joined_at, 1
    from public.vault_members m
    join public.vaults v on v.id = m.vault_id and v.deleted_at is null
    where m.vault_id = vault
  )
  select
    people.user_id,
    p.display_name,
    p.username,
    people.role,
    people.joined_at,
    (
      select count(*)::integer from public.vault_spots s
      where s.vault_id = vault and s.added_by = people.user_id and s.deleted_at is null
    )
  from people
  left join public.profiles p on p.id = people.user_id
  where private.is_vault_member(vault)
  order by people.rank, people.joined_at;
$$;

revoke all on function public.vault_people(uuid) from public, anon;
grant execute on function public.vault_people(uuid) to authenticated;
