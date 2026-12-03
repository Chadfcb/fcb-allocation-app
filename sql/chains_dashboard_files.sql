-- Chains Dashboard Drop Box (2026-12-03, per Chad: "lets also add a drop box
-- at the top so we can drop spreadsheets into it").
-- The same drop box as the Sales Dashboard Files (sql/sales_dashboard_files.sql),
-- same distributor_files table and distributor-files bucket:
--   table rows with dist = 'Chains Dashboard'
--   storage files under chains-dashboard/
-- Access: Sales Dashboard access (Admin → Users), like the Sales Dashboard files.
-- Everything else is unchanged (copied from the live rules, checked 2026-12-03).
-- Run once in Supabase's SQL Editor BEFORE pushing the code. Safe to re-run.

-- 1. File list access
drop policy if exists "distributor_files_page" on distributor_files;
create policy "distributor_files_page" on distributor_files for all using (
  case when dist in ('Sales Dashboard', 'Chains Dashboard')
    then has_section(auth.uid(), 'sales_dashboard')
    else has_section(auth.uid(), public.dist_section(dist))
  end
) with check (
  case when dist in ('Sales Dashboard', 'Chains Dashboard')
    then has_section(auth.uid(), 'sales_dashboard')
    else has_section(auth.uid(), public.dist_section(dist))
  end
);

comment on table distributor_files is
  'Files boxes: dropped-in files for each distributor page (dist = distributor name, e.g. The Localist; storage folder = page slug, e.g. the-localist), for the Sales Dashboard (dist = ''Sales Dashboard''; folder sales-dashboard) and for the Chains Dashboard Drop Box (dist = ''Chains Dashboard''; folder chains-dashboard). Files live in the distributor-files storage bucket. Access: that distributor''s page (dist_<name>), or Sales Dashboard access for the two dashboards.';

-- 2. Storage access
drop policy if exists "distributor_files_bucket_page" on storage.objects;
create policy "distributor_files_bucket_page" on storage.objects for all using (
  bucket_id = 'distributor-files'
  and case when (storage.foldername(name))[1] in ('sales-dashboard', 'chains-dashboard')
    then has_section(auth.uid(), 'sales_dashboard')
    else has_section(auth.uid(), 'dist_' || replace((storage.foldername(name))[1], '-', '_'))
  end
) with check (
  bucket_id = 'distributor-files'
  and case when (storage.foldername(name))[1] in ('sales-dashboard', 'chains-dashboard')
    then has_section(auth.uid(), 'sales_dashboard')
    else has_section(auth.uid(), 'dist_' || replace((storage.foldername(name))[1], '-', '_'))
  end
);

-- Check: both rules now mention chains-dashboard / Chains Dashboard
select policyname, position('hains' in coalesce(qual, '')) > 0 as covers_chains_dashboard
from pg_policies where policyname in ('distributor_files_page', 'distributor_files_bucket_page');
