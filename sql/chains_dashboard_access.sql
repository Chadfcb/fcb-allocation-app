-- Chains Dashboard gets its own access checkbox (added 2026-12-04, per Chad:
-- "i need the ability to give access to the dashboards to members if i want"
-- ... "specificalaly chains dashboard").
-- Until now the Chains Dashboard rode on Sales Dashboard access. After this:
--   * Admin → Users has a "Chains Dashboard" checkbox (key chains_dashboard).
--     Admins always have it.
--   * Everyone who has Sales Dashboard today is given Chains Dashboard once,
--     so nobody (Mark) loses it. Untick it in Admin → Users for anyone who
--     shouldn't have it.
--   * Everything the Chains Dashboard reads accepts either key:
--     the 3 reports it uses (chain summary, sales overview, stores missing
--     items), the chain / conversation tables, the new-email count, and the
--     Chains Drop Box. Sales Dashboard itself is unchanged and still needs
--     Sales Dashboard access.
-- Rewrites the LIVE rules in place (reads each one, adds "or Chains Dashboard"),
-- so nothing else in them changes.
-- Run in Supabase SQL Editor BEFORE pushing the code. Safe to run more than once.

-- 1. Give Chains Dashboard to everyone who has Sales Dashboard now (once).
insert into public.user_section_access (user_id, section_key)
select distinct u.user_id, 'chains_dashboard'
from public.user_section_access u
where u.section_key = 'sales_dashboard'
on conflict do nothing;

-- 2. Small helper for the reports: Sales Dashboard rules, or Chains Dashboard
--    access for the all-distributors view the Chains Dashboard uses.
create or replace function public.chains_can_see(p_dists text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.sales_can_see(p_dists)
    or ((p_dists is null or cardinality(p_dists) = 0) and public.has_section(auth.uid(), 'chains_dashboard'));
$$;
revoke all on function public.chains_can_see(text[]) from public, anon;
grant execute on function public.chains_can_see(text[]) to authenticated;
comment on function public.chains_can_see(text[]) is '[hidden] Access check: Sales Dashboard rules, or Chains Dashboard access (all distributors).';

-- 3. The reports and the new-email count: also accept Chains Dashboard.
do $$
declare
  f text;
  def text;
  nd text;
begin
  foreach f in array array[
    'public.sales_chain_summary(text[])',
    'public.sales_dash_overview()',
    'public.sales_gap_by_store_many(text[], text)',
    'public.chains_new_email_count()'
  ] loop
    if to_regprocedure(f) is null then
      raise notice 'Skipped % (not found)', f;
      continue;
    end if;
    def := pg_get_functiondef(to_regprocedure(f));
    if def like '%chains_dashboard%' or def like '%chains_can_see%' then
      raise notice 'Already done: %', f;
      continue;
    end if;
    nd := replace(def, 'public.sales_can_see(', 'public.chains_can_see(');
    nd := regexp_replace(nd, '(public\.)?has_section\(auth\.uid\(\),\s*''sales_dashboard''\)',
      '(public.has_section(auth.uid(), ''sales_dashboard'') or public.has_section(auth.uid(), ''chains_dashboard''))', 'g');
    if nd = def then
      raise notice 'No access check found in % — left alone', f;
      continue;
    end if;
    execute nd;
    raise notice 'Updated %', f;
  end loop;
end $$;

-- 4. The chain and conversation tables: every rule that says Sales Dashboard
--    also accepts Chains Dashboard.
do $$
declare
  p record;
  q text;
  w text;
  sql text;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and tablename in ('sales_chain_tiers', 'sales_chain_class', 'sales_chain_class_contacts',
                        'sales_chain_conversations', 'sales_chain_conversation_notes', 'sales_chain_conversation_emails')
  loop
    if coalesce(p.qual, '') || coalesce(p.with_check, '') like '%chains_dashboard%' then continue; end if;
    q := regexp_replace(p.qual, 'has_section\(auth\.uid\(\), ''sales_dashboard''::text\)',
      '(has_section(auth.uid(), ''sales_dashboard''::text) OR has_section(auth.uid(), ''chains_dashboard''::text))', 'g');
    w := regexp_replace(p.with_check, 'has_section\(auth\.uid\(\), ''sales_dashboard''::text\)',
      '(has_section(auth.uid(), ''sales_dashboard''::text) OR has_section(auth.uid(), ''chains_dashboard''::text))', 'g');
    if q is not distinct from p.qual and w is not distinct from p.with_check then continue; end if;
    sql := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if q is not null then sql := sql || ' using (' || q || ')'; end if;
    if w is not null then sql := sql || ' with check (' || w || ')'; end if;
    execute sql;
    raise notice 'Updated rule % on %', p.policyname, p.tablename;
  end loop;
end $$;

-- 5. Chains Drop Box: Chains Dashboard access (Sales Dashboard files unchanged).
drop policy if exists "distributor_files_page" on distributor_files;
create policy "distributor_files_page" on distributor_files for all using (
  case when dist = 'Sales Dashboard' then has_section(auth.uid(), 'sales_dashboard')
       when dist = 'Chains Dashboard' then has_section(auth.uid(), 'chains_dashboard')
    else has_section(auth.uid(), public.dist_section(dist))
  end
) with check (
  case when dist = 'Sales Dashboard' then has_section(auth.uid(), 'sales_dashboard')
       when dist = 'Chains Dashboard' then has_section(auth.uid(), 'chains_dashboard')
    else has_section(auth.uid(), public.dist_section(dist))
  end
);

drop policy if exists "distributor_files_bucket_page" on storage.objects;
create policy "distributor_files_bucket_page" on storage.objects for all using (
  bucket_id = 'distributor-files'
  and case when (storage.foldername(name))[1] = 'sales-dashboard' then has_section(auth.uid(), 'sales_dashboard')
           when (storage.foldername(name))[1] = 'chains-dashboard' then has_section(auth.uid(), 'chains_dashboard')
    else has_section(auth.uid(), 'dist_' || replace((storage.foldername(name))[1], '-', '_'))
  end
) with check (
  bucket_id = 'distributor-files'
  and case when (storage.foldername(name))[1] = 'sales-dashboard' then has_section(auth.uid(), 'sales_dashboard')
           when (storage.foldername(name))[1] = 'chains-dashboard' then has_section(auth.uid(), 'chains_dashboard')
    else has_section(auth.uid(), 'dist_' || replace((storage.foldername(name))[1], '-', '_'))
  end
);

-- Check: who has Chains Dashboard now, and how many rules accept it
select
  (select count(*) from public.user_section_access where section_key = 'chains_dashboard') as people_with_chains_dashboard,
  (select count(*) from pg_policies where (coalesce(qual,'') || coalesce(with_check,'')) like '%chains_dashboard%') as rules_that_accept_it;
