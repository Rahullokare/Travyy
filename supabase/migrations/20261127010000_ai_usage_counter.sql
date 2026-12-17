-- Counting AI imports per account, on the server. See docs/BACKEND.md, "AI limits per account".
--
-- `ai_usage` is written only by the API server with the service role, so the app can't reset its
-- own count. This adds one to the caller-named account's count for a month and returns the new
-- total, in one statement so two imports at once can't lose a count.

create function public.record_ai_import(account uuid, month text) returns integer
language sql
set search_path = ''
as $$
  insert into public.ai_usage as cur (user_id, month, imports)
  values (account, month, 1)
  on conflict (user_id, month) do update set imports = cur.imports + 1
  returning imports;
$$;

-- Only the server. Signed-in users would otherwise be able to count imports against anyone.
revoke all on function public.record_ai_import(uuid, text) from public, anon, authenticated;
grant execute on function public.record_ai_import(uuid, text) to service_role;
