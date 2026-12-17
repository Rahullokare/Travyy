-- What an invite link opens: which vault, whose, how big, and whether you're already in it. The link
-- itself is the secret (an unguessable token), so whoever holds it may see the vault's name before
-- joining, signed in or not. The vault's id is only given to people already in it.
create function public.vault_invite(token uuid)
returns table (
  vault_id uuid,
  name text,
  emoji text,
  owner_name text,
  owner_username text,
  spots integer,
  people integer,
  you text
)
language sql
stable
security definer
set search_path = ''
as $$
  with v as (
    select v.id, v.name, v.emoji, v.user_id,
      case
        when v.user_id = (select auth.uid()) then 'owner'
        else (
          select m.role from public.vault_members m
          where m.vault_id = v.id and m.user_id = (select auth.uid())
        )
      end as you
    from public.vaults v
    where v.invite_token = token and v.deleted_at is null
  )
  select
    case when v.you is not null then v.id end,
    v.name,
    v.emoji,
    p.display_name,
    p.username,
    (select count(*)::integer from public.vault_spots s where s.vault_id = v.id and s.deleted_at is null),
    (select 1 + count(*)::integer from public.vault_members m where m.vault_id = v.id),
    v.you
  from v
  left join public.profiles p on p.id = v.user_id;
$$;

revoke all on function public.vault_invite(uuid) from public;
grant execute on function public.vault_invite(uuid) to anon, authenticated;
