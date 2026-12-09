-- Margin Analysis rebuild (2026-12-09). Plan: claude/margin-analysis-sliders-plan.md
-- (project doc).
--
-- 1. ekos_batch_costs — a running history of each Ekos batch's ingredient cost.
--    The automatic Ekos sync ("Ekos — Tanks") already reads every in-tank
--    batch's Bill of Materials cost for the Tanks page (grain, kettle /
--    whirlpool hops, dry hops, fruit, yeast — packaging and lactic acid left
--    out), but that is lost once the tank is emptied. From now on the sync
--    also saves it here, one row per batch, so Margin Analysis's
--    "Pull latest batch cost from Ekos" button can always find the newest
--    batch of a beer, even after it's packaged. Filled straight away with the
--    batches in tanks right now (below); older batches aren't available.
--
-- 2. Mango Bomb → Full Circle Brewing. The Margin Analysis brand list is now
--    split by company (Full Circle Brewing / Speakeasy Ales & Lagers /
--    Sonoma Cider). Mango Bomb was never given a company, so it would have
--    shown outside the three groups. Only changed if it has no company yet.
--
-- Run this in Supabase's SQL Editor BEFORE pushing the code. Idempotent —
-- safe to run more than once.

create table if not exists public.ekos_batch_costs (
  batch_title text primary key,
  product_name text,
  start_date date,
  yield_bbl numeric,
  ingredient_cost numeric not null,
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.ekos_batch_costs is
  $c$History of each Ekos batch's ingredient cost (grain, hops, fruit, yeast — no packaging), saved by the automatic Ekos sync while the batch is in a tank and kept after it's packaged. yield_bbl = BBL brewed. Use for "what did the last batch of X cost to brew" and Margin Analysis's Ekos batch cost (scaled to a 30 BBL batch there).$c$;

alter table public.ekos_batch_costs enable row level security;

-- Read: anyone with Margin Analysis (admins included, per has_section).
-- Written only by the app's server (the sync), never from the browser.
drop policy if exists "ekos_batch_costs_select" on public.ekos_batch_costs;
create policy "ekos_batch_costs_select" on public.ekos_batch_costs
  for select using (has_section(auth.uid(), 'margin_analysis'));

grant select, insert, update, delete on public.ekos_batch_costs to authenticated;
grant select, insert, update, delete on public.ekos_batch_costs to service_role;

-- Start the history with the batches in tanks right now.
insert into public.ekos_batch_costs (batch_title, product_name, start_date, yield_bbl, ingredient_cost)
select distinct on (t.batch_title)
  t.batch_title,
  t.product_name,
  t.start_date,
  nullif(t.batch_details->>'yield_bbl', '')::numeric,
  (t.batch_details->>'total')::numeric
from public.ekos_tanks t
where t.batch_title is not null
  and t.batch_details is not null
  and coalesce((t.batch_details->>'costs_found')::boolean, false)
  and coalesce((t.batch_details->>'total')::numeric, 0) > 0
order by t.batch_title, t.synced_at desc
on conflict (batch_title) do update set
  product_name = excluded.product_name,
  start_date = excluded.start_date,
  yield_bbl = excluded.yield_bbl,
  ingredient_cost = excluded.ingredient_cost,
  updated_at = now();

update public.pricing_brands
  set company = 'Full Circle Brewing'
  where name = 'Mango Bomb' and company is null;

-- Check: the batches saved so far, and Mango Bomb's company.
select 'ekos_batch_costs rows' as what, count(*)::text as value from public.ekos_batch_costs
union all
select 'Mango Bomb company', coalesce(max(company), '(none)') from public.pricing_brands where name = 'Mango Bomb';
