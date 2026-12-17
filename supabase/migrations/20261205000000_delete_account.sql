-- Deleting an account from inside the app. See docs/BACKEND.md, "Deleting an account".
--
-- The API server calls this with the service role for the signed-in caller (it checks their
-- token), then deletes their sign-in (`auth.users`) through Supabase's admin API. Everything the
-- account owns goes: its profile, places, vaults (with their members and spots), trips (with
-- their stops, people, expenses and payments), Pro status and AI counts. So do the spots it added
-- to other people's vaults and its memberships there.
--
-- Other people's trips keep their ledger: the account's name on them stays as a plain name, the
-- way friends without an account are kept, so their expenses still add up. Only the link to the
-- account is removed, here and on the stops and expenses it added there.
--
-- Running it twice does nothing the second time, so the server can retry after a failure.

create function public.delete_account(account uuid) returns void
language plpgsql
-- Definer rights: the expense checks call `private.sum_amounts`, which the service role can't.
security definer
set search_path = ''
as $$
begin
  if account is null then
    raise exception 'account is required';
  end if;

  -- Trips the account owns, with everything on them (foreign keys cascade).
  delete from public.trips where owner_id = account;

  -- Other people's trips: unlink, don't delete, so their ledger keeps working.
  update public.trip_members set user_id = null where user_id = account;
  update public.trip_stops set added_by = null where added_by = account;
  update public.expenses set created_by = null where created_by = account;
  update public.settlements set created_by = null where created_by = account;

  -- Vaults the account owns (their members and spots cascade), then its part in other vaults.
  delete from public.vaults where user_id = account;
  delete from public.vault_spots where added_by = account;
  delete from public.vault_members where user_id = account;

  delete from public.places where user_id = account;
  delete from public.entitlements where user_id = account;
  delete from public.ai_usage where user_id = account;
  delete from public.profiles where id = account;
end;
$$;

-- Only the server. The app could otherwise delete anyone's account by naming it.
revoke all on function public.delete_account(uuid) from public, anon, authenticated;
grant execute on function public.delete_account(uuid) to service_role;
