create table public.novels (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null,
  author text not null default '',
  starred boolean not null default false,
  opened bigint not null default 0,
  pos jsonb not null default '{"i":0,"f":0}',
  chapters jsonb not null default '[]',
  source text,
  got jsonb
);
create index on public.novels (user_id);

-- No foreign key to novels: chapters are uploaded in batches before their novel is saved.
create table public.chapters (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  novel text not null,
  html text not null
);
create index on public.chapters (novel, id);
create index on public.chapters (user_id);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  url text not null,
  have jsonb not null default '[]',
  state text not null default 'queued' check (state in ('queued','running','done','none','failed')),
  message text not null default 'Waiting for the downloader to start…',
  done integer not null default 0,
  total integer not null default 0,
  notes jsonb not null default '[]',
  titles jsonb not null default '[]',
  updated_at timestamptz not null default now()
);
create index on public.jobs (user_id);
create unique index jobs_one_active on public.jobs (user_id) where state in ('queued','running');

create function public.delete_novel_chapters() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.chapters where novel = old.id;
  return old;
end $$;
create trigger novels_delete_chapters after delete on public.novels
  for each row execute function public.delete_novel_chapters();

alter table public.novels enable row level security;
alter table public.chapters enable row level security;
alter table public.jobs enable row level security;

revoke all on public.novels, public.chapters, public.jobs from anon, authenticated;
grant select, insert, update, delete on public.novels, public.chapters to authenticated;
grant select, delete on public.jobs to authenticated;
grant all on public.novels, public.chapters, public.jobs to service_role;

create policy "own novels" on public.novels for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own chapters" on public.chapters for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "see own jobs" on public.jobs for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "delete own jobs" on public.jobs for delete to authenticated
  using ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public) values ('library', 'library', false);
create policy "own library files" on storage.objects for all to authenticated
  using (bucket_id = 'library' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'library' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- This is a one-person library: once an account exists, nobody else can sign up.
create function public.only_one_account() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from auth.users) then
    raise exception 'This library already has its owner';
  end if;
  return new;
end $$;
revoke execute on function public.only_one_account() from public, anon, authenticated;
revoke execute on function public.delete_novel_chapters() from public, anon;
grant execute on function public.only_one_account() to supabase_auth_admin;
create trigger only_one_account before insert on auth.users
  for each row execute function public.only_one_account();
