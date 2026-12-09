-- Plans drafted with AI. The server that calls the model (apps/api) first records the request here with the
-- caller's own session: that is how it knows the caller is signed in, and where the daily limit is enforced, so the
-- limit holds no matter how the endpoint is called. Only the size of the request is kept, never its text.

create table public.ai_drafts (
  id          bigint generated always as identity primary key,
  owner_id    text not null default auth.uid(),
  chars       integer not null check (chars between 1 and 600),
  created_at  timestamptz not null default now()
);

create index ai_drafts_owner_recent on public.ai_drafts (owner_id, created_at desc);

alter table public.ai_drafts enable row level security;

create policy "ai_drafts_select_own" on public.ai_drafts for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "ai_drafts_insert_own" on public.ai_drafts for insert
  to authenticated with check ((select auth.uid()) = owner_id);

-- No update and no delete: a recorded request stays recorded.
grant select, insert on public.ai_drafts to authenticated;

-- 10 drafts per account in any 24 hours.
create function public.ai_drafts_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.ai_drafts d
      where d.owner_id = new.owner_id and d.created_at > now() - interval '24 hours') >= 10 then
    raise exception 'daily limit' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger ai_drafts_limit before insert on public.ai_drafts
  for each row execute function public.ai_drafts_limit();
