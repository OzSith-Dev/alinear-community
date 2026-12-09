-- Team progress. Each person of a plan can get a personal link (no account) to see their tasks and report on them:
-- hours worked, the progress they see, and messages to the lead. Reports never change the plan by themselves: the
-- plan's owner reads them and decides what to take into it.
--
-- As with sharing by link, visitors never read a table. They call functions that answer only for the link they hold.

create table public.member_links (
  token       uuid primary key default gen_random_uuid(),   -- the secret in the link
  plan_id     uuid not null references public.plans (id) on delete cascade,
  resource_id text not null check (char_length(resource_id) between 1 and 40),
  owner_id    text not null default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (plan_id, resource_id)
);

alter table public.member_links enable row level security;

create policy "member_links_select_own" on public.member_links for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "member_links_insert_own" on public.member_links for insert
  to authenticated with check (
    (select auth.uid()) = owner_id
    and exists (select 1 from public.plans p where p.id = plan_id and p.owner_id = (select auth.uid()))
  );
create policy "member_links_delete_own" on public.member_links for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, insert, delete on public.member_links to authenticated;

-- One row per message or report on a task, from the person ('member') or from the plan's owner ('owner').
create table public.updates (
  id          uuid primary key default gen_random_uuid(),
  plan_id     uuid not null references public.plans (id) on delete cascade,
  owner_id    text not null default auth.uid(),
  resource_id text not null check (char_length(resource_id) between 1 and 40),
  task_id     text not null check (char_length(task_id) between 1 and 40),
  author      text not null check (author in ('member', 'owner')),
  body        text not null default '' check (char_length(body) <= 1000),
  minutes     integer not null default 0 check (minutes between 0 and 1440),
  percent     integer check (percent between 0 and 100),
  work_date   date,
  applied     boolean not null default false,   -- the owner took the hours and progress into the plan
  created_at  timestamptz not null default now()
);

create index updates_plan_idx on public.updates (plan_id, created_at);

alter table public.updates enable row level security;

create policy "updates_select_own" on public.updates for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "updates_insert_own" on public.updates for insert
  to authenticated with check (
    (select auth.uid()) = owner_id and author = 'owner' and minutes = 0 and percent is null
    and exists (select 1 from public.plans p where p.id = plan_id and p.owner_id = (select auth.uid()))
  );
create policy "updates_update_own" on public.updates for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "updates_delete_own" on public.updates for delete
  to authenticated using ((select auth.uid()) = owner_id);

-- The owner may only mark a report as taken; what the person wrote is never rewritten.
grant select, insert, delete on public.updates to authenticated;
grant update (applied) on public.updates to authenticated;

-- The plan behind a personal link, without the team's email addresses.
create function public.member_plan(link uuid)
returns table (name text, doc jsonb, resource_id text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.name, p.doc - 'contacts', l.resource_id, p.updated_at
  from public.member_links l join public.plans p on p.id = l.plan_id
  where link is not null and l.token = link
$$;

-- The conversation of the person who holds the link: their own reports and the owner's answers to them.
create function public.member_updates(link uuid)
returns table (id uuid, task_id text, author text, body text, minutes integer, percent integer, work_date date, applied boolean, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.id, u.task_id, u.author, u.body, u.minutes, u.percent, u.work_date, u.applied, u.created_at
  from public.member_links l join public.updates u on u.plan_id = l.plan_id and u.resource_id = l.resource_id
  where link is not null and l.token = link
  order by u.created_at
$$;

-- A report from the person who holds the link, only on a task of the plan that is assigned to them.
create function public.member_post(link uuid, task text, message text, worked integer, progress integer, worked_on date)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  l public.member_links%rowtype;
  new_id uuid;
begin
  select * into l from public.member_links ml where ml.token = link;
  if not found then
    raise exception 'link not found' using errcode = 'P0002';
  end if;
  if coalesce(btrim(message), '') = '' and coalesce(worked, 0) = 0 and progress is null then
    raise exception 'empty report' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.plans p, jsonb_array_elements(p.doc -> 'input' -> 'assignments') a
    where p.id = l.plan_id and a ->> 'taskId' = task and a ->> 'resourceId' = l.resource_id
  ) then
    raise exception 'task not assigned' using errcode = 'P0001';
  end if;
  if (select count(*) from public.updates u where u.plan_id = l.plan_id) >= 2000 then
    raise exception 'update limit reached' using errcode = 'P0001', hint = 'This edition keeps up to 2000 messages per plan.';
  end if;
  insert into public.updates (plan_id, owner_id, resource_id, task_id, author, body, minutes, percent, work_date)
  values (l.plan_id, l.owner_id, l.resource_id, task, 'member', coalesce(btrim(message), ''), coalesce(worked, 0), progress, worked_on)
  returning id into new_id;
  return new_id;
end;
$$;

revoke execute on function public.member_plan(uuid) from public;
revoke execute on function public.member_updates(uuid) from public;
revoke execute on function public.member_post(uuid, text, text, integer, integer, date) from public;
grant execute on function public.member_plan(uuid) to anon, authenticated;
grant execute on function public.member_updates(uuid) to anon, authenticated;
grant execute on function public.member_post(uuid, text, text, integer, integer, date) to anon, authenticated;

-- The read-only shared link also stops carrying the team's email addresses.
create or replace function public.shared_plan(token uuid)
returns table (name text, doc jsonb, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.name, p.doc - 'contacts', p.updated_at from public.plans p where token is not null and p.share_token = token
$$;
