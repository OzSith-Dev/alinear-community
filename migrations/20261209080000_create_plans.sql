-- One row per saved plan. The whole plan (projects, tasks, people, calendar) is one JSON document:
-- the schedule is recalculated in the browser, so the database only stores and protects it.
create table public.plans (
  id         uuid primary key default gen_random_uuid(),
  owner_id   text not null default auth.uid(),   -- auth.uid() returns text
  name       text not null check (char_length(name) between 1 and 120),
  doc        jsonb not null check (octet_length(doc::text) <= 1000000),
  version    integer not null default 1,         -- optimistic concurrency: the client updates "where version = n"
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index plans_owner_idx on public.plans (owner_id, updated_at desc);

alter table public.plans enable row level security;

create policy "plans_select_own" on public.plans for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "plans_insert_own" on public.plans for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "plans_update_own" on public.plans for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "plans_delete_own" on public.plans for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.plans to authenticated;

-- Community edition limit: three plans per account. The function runs as the caller, so row level security
-- already narrows the count to the caller's own rows.
create function public.plans_enforce_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.plans where owner_id = new.owner_id) >= 3 then
    raise exception 'plan limit reached' using errcode = 'P0001', hint = 'This edition allows up to 3 plans per account.';
  end if;
  return new;
end;
$$;

create trigger plans_limit before insert on public.plans
  for each row execute function public.plans_enforce_limit();

create function public.plans_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.owner_id := old.owner_id;   -- a plan never changes owner
  return new;
end;
$$;

create trigger plans_touch before update on public.plans
  for each row execute function public.plans_touch();
