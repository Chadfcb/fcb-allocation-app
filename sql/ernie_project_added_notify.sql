-- Ernie AI → Projects: tell people when they're added to a Project
-- (added 2026-12-08, per Chad: "if someone adds someone to a project in the
-- ernie ai section, there also needs to be a notification and a trace so the
-- user can find it" — Ernie AI → Projects → the Project's tile; "lets try
-- green" for the number).
-- Plan: claude/ernie-project-added-notification-plan.md
--
-- seen_at = when that person first opened the Project after being added.
-- Empty = new for them → green number on "Ernie AI" and "Projects" in the
-- sidebar, green "New" on the Project's tile. Opening the Project fills it in.
--
-- Run this ONCE in Supabase's SQL Editor BEFORE pushing the code.
-- Safe to run more than once.

-- 1. The column. The first time only, everyone's existing Projects are marked
--    seen, so nobody gets alerts for Projects they already had.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'ernie_project_access' and column_name = 'seen_at'
  ) then
    alter table public.ernie_project_access add column seen_at timestamptz;
    update public.ernie_project_access set seen_at = coalesce(granted_at, now()) where seen_at is null;
  end if;
end $$;

-- 2. Adding yourself (e.g. creating a Project) isn't news.
create or replace function public.ernie_project_access_self_seen()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.seen_at is null and new.granted_by is not null and new.granted_by = new.user_id then
    new.seen_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists ernie_project_access_self_seen on public.ernie_project_access;
create trigger ernie_project_access_self_seen
  before insert on public.ernie_project_access
  for each row execute function public.ernie_project_access_self_seen();

-- 3. The Projects I've been added to and haven't opened yet (open Projects only).
create or replace function public.ernie_new_projects()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(json_agg(a.project_id), '[]'::json)
  from public.ernie_project_access a
  join public.ernie_projects p on p.id = a.project_id
  where a.user_id = auth.uid() and a.seen_at is null and p.active;
$$;
revoke all on function public.ernie_new_projects() from public, anon;
grant execute on function public.ernie_new_projects() to authenticated;
comment on function public.ernie_new_projects() is
  '[hidden] Ernie Projects the signed-in person was added to and has not opened yet (sidebar green number).';

-- 4. Opened it → not new anymore (only your own row).
create or replace function public.ernie_project_mark_seen(p_project uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.ernie_project_access
     set seen_at = now()
   where project_id = p_project and user_id = auth.uid() and seen_at is null;
$$;
revoke all on function public.ernie_project_mark_seen(uuid) from public, anon;
grant execute on function public.ernie_project_mark_seen(uuid) to authenticated;
comment on function public.ernie_project_mark_seen(uuid) is
  '[hidden] Marks an Ernie Project as opened by the signed-in person (clears its green New).';

select 'Ernie Project notifications ready' as result;
