-- Vigía's inbox: at most one notice per promised date. A notice is written when a commitment is at risk or waits
-- for an estimate, updated when what it says changes, and removed when the commitment is back on track or gone.
-- Two writers: the owner's browser right after a save (as the owner, under the policies below) and the scheduled
-- check of the server, which works with the browser closed (as the service role of this backend).

create table public.vigia_alerts (
  id            bigint generated always as identity primary key,
  plan_id       uuid not null references public.plans (id) on delete cascade,
  owner_id      text not null default auth.uid(),
  commitment_id text not null check (char_length(commitment_id) between 1 and 40),
  status        text not null check (status in ('at_risk', 'no_way', 'needs_update')),
  -- What the notice is about (status, promised date, recommended option). A new fingerprint is news; the same one is not.
  fingerprint   text not null check (char_length(fingerprint) <= 300),
  detail        jsonb not null check (octet_length(detail::text) <= 4000),
  source        text not null check (source in ('change', 'schedule')),
  first_seen    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  seen_at       timestamptz,
  unique (plan_id, commitment_id)
);

create index vigia_alerts_owner_idx on public.vigia_alerts (owner_id, updated_at desc);

alter table public.vigia_alerts enable row level security;

create policy "vigia_alerts_select_own" on public.vigia_alerts for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "vigia_alerts_insert_own" on public.vigia_alerts for insert
  to authenticated with check (
    (select auth.uid()) = owner_id
    and exists (select 1 from public.plans p where p.id = plan_id and p.owner_id = (select auth.uid()))
  );
create policy "vigia_alerts_update_own" on public.vigia_alerts for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "vigia_alerts_delete_own" on public.vigia_alerts for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, insert, delete on public.vigia_alerts to authenticated;
grant update (status, fingerprint, detail, source, updated_at, seen_at) on public.vigia_alerts to authenticated;
