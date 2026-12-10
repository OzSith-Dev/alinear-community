-- History of a plan: one row per save that changed something, with who saved it, what changed and where the plan
-- stood afterwards (end date, conflicts, hours, progress). The app works out the changes from the two versions of the
-- document; the database keeps them next to the plan, protects them like the plan and removes them with it.

create table public.plan_events (
  id         bigint generated always as identity primary key,
  plan_id    uuid not null references public.plans (id) on delete cascade,
  owner_id   text not null default auth.uid(),
  actor      text not null default '' check (char_length(actor) <= 120),
  changes    jsonb not null check (jsonb_typeof(changes) = 'array' and octet_length(changes::text) <= 20000),
  more       integer not null default 0 check (more >= 0),
  after      jsonb not null default '{}'::jsonb check (octet_length(after::text) <= 500),
  created_at timestamptz not null default now()
);

create index plan_events_plan_idx on public.plan_events (plan_id, id desc);

alter table public.plan_events enable row level security;

create policy "plan_events_select_own" on public.plan_events for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "plan_events_insert_own" on public.plan_events for insert
  to authenticated with check (
    (select auth.uid()) = owner_id
    and exists (select 1 from public.plans p where p.id = plan_id and p.owner_id = (select auth.uid()))
  );
create policy "plan_events_delete_own" on public.plan_events for delete
  to authenticated using ((select auth.uid()) = owner_id);

-- No update: what was recorded is never rewritten. Delete exists only so the oldest rows can be trimmed below.
grant select, insert, delete on public.plan_events to authenticated;

-- The newest 400 entries of each plan are kept. The function runs as the caller, so row level security already
-- narrows what it can remove to the caller's own rows.
create function public.plan_events_trim() returns trigger
language plpgsql set search_path = '' as $$
begin
  delete from public.plan_events e
  where e.plan_id = new.plan_id
    and e.id <= (select x.id from public.plan_events x where x.plan_id = new.plan_id order by x.id desc offset 400 limit 1);
  return null;
end;
$$;

create trigger plan_events_trim after insert on public.plan_events
  for each row execute function public.plan_events_trim();
