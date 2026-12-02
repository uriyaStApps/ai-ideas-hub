-- AI Ideas Hub schema for Supabase (Postgres)
-- Access: only the two hard-listed Google accounts, enforced with RLS.

create or replace function public.ideas_is_team()
returns boolean language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) in ('uriya19@gmail.com', 'orichayun@gmail.com')
$$;

create table if not exists public.ideas_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  idea text default '',
  owner text default '',
  status text not null default 'idea' check (status in ('idea','active','paused','done')),
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ideas_tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.ideas_projects(id) on delete cascade,
  title text not null,
  assignee text default '',
  status text not null default 'todo' check (status in ('todo','doing','done')),
  notes text default '',
  seq int default 0,
  created_by text,
  created_at timestamptz not null default now()
);

create table if not exists public.ideas_updates (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.ideas_projects(id) on delete cascade,
  text text not null,
  author text,
  seq int default 0,
  created_at timestamptz not null default now()
);

create index if not exists ideas_tasks_project_idx on public.ideas_tasks(project_id);
create index if not exists ideas_updates_project_idx on public.ideas_updates(project_id);

alter table public.ideas_projects enable row level security;
alter table public.ideas_tasks    enable row level security;
alter table public.ideas_updates  enable row level security;

drop policy if exists ideas_team_all on public.ideas_projects;
drop policy if exists ideas_team_all on public.ideas_tasks;
drop policy if exists ideas_team_all on public.ideas_updates;
create policy ideas_team_all on public.ideas_projects for all to authenticated using (public.ideas_is_team()) with check (public.ideas_is_team());
create policy ideas_team_all on public.ideas_tasks    for all to authenticated using (public.ideas_is_team()) with check (public.ideas_is_team());
create policy ideas_team_all on public.ideas_updates  for all to authenticated using (public.ideas_is_team()) with check (public.ideas_is_team());

-- Table privileges: signed-in users only (RLS narrows to the team); nothing for anon
revoke all on public.ideas_projects, public.ideas_tasks, public.ideas_updates from anon;
revoke all on public.ideas_projects, public.ideas_tasks, public.ideas_updates from authenticated;
grant select, insert, update, delete on public.ideas_projects, public.ideas_tasks, public.ideas_updates to authenticated;

-- Bump project.updated_at whenever a task or update changes
create or replace function public.ideas_touch_project()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.ideas_projects set updated_at = now()
  where id = coalesce(new.project_id, old.project_id);
  return coalesce(new, old);
end $$;

drop trigger if exists ideas_tasks_touch on public.ideas_tasks;
drop trigger if exists ideas_updates_touch on public.ideas_updates;
create trigger ideas_tasks_touch   after insert or update or delete on public.ideas_tasks   for each row execute function public.ideas_touch_project();
create trigger ideas_updates_touch after insert or update or delete on public.ideas_updates for each row execute function public.ideas_touch_project();

-- Realtime
do $$ begin
  begin alter publication supabase_realtime add table public.ideas_projects; exception when others then null; end;
  begin alter publication supabase_realtime add table public.ideas_tasks;    exception when others then null; end;
  begin alter publication supabase_realtime add table public.ideas_updates;  exception when others then null; end;
end $$;
