-- Notices by email. The server that sends a notice (apps/api) first records it here with the plan owner's own
-- session, so the limits below hold no matter how the endpoint is called: a row that breaks a limit is refused and
-- no email goes out. Rows are kept after a plan is deleted, so deleting a plan does not reset the count.

create table public.notices (
  id          bigint generated always as identity primary key,
  owner_id    text not null default auth.uid(),
  plan_id     uuid not null,
  resource_id text not null check (char_length(resource_id) between 1 and 40),
  email       text not null check (char_length(email) between 3 and 254),
  created_at  timestamptz not null default now()
);

create index notices_owner_recent on public.notices (owner_id, created_at desc);

alter table public.notices enable row level security;

create policy "notices_select_own" on public.notices for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "notices_insert_own" on public.notices for insert
  to authenticated with check (
    (select auth.uid()) = owner_id
    and exists (select 1 from public.plans p where p.id = plan_id and p.owner_id = (select auth.uid()))
  );

-- No update and no delete: a recorded notice stays recorded.
grant select, insert on public.notices to authenticated;

-- 30 notices per account and 3 per address in any 24 hours.
create function public.notices_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.notices n
      where n.owner_id = new.owner_id and n.created_at > now() - interval '24 hours') >= 30 then
    raise exception 'daily limit' using errcode = 'P0001';
  end if;
  if (select count(*) from public.notices n
      where n.owner_id = new.owner_id and lower(n.email) = lower(new.email)
        and n.created_at > now() - interval '24 hours') >= 3 then
    raise exception 'address limit' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger notices_limit before insert on public.notices
  for each row execute function public.notices_limit();
