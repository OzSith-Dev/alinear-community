-- Read-only sharing by link. A plan is shared while it has a token; the owner sets or clears it on their own row.
-- The table's policies stay owner-only: a visitor never reads the table, only this function, which returns the one
-- plan whose token they hold and nothing about its owner.
alter table public.plans add column share_token uuid unique;

create function public.shared_plan(token uuid)
returns table (name text, doc jsonb, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.name, p.doc, p.updated_at from public.plans p where token is not null and p.share_token = token
$$;

revoke execute on function public.shared_plan(uuid) from public;
grant execute on function public.shared_plan(uuid) to anon, authenticated;
