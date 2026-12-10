-- Margin Analysis → Batch cost pop-up: what's in the batch cost (2026-12-09).
-- Chad: "the ingredients batch cost doesnt have the right stuff in it, theres
-- no grain, hops or yeast" → option 1: the real Ekos Bill of Materials lines of
-- the batch the cost came from, grouped Grain / Hops / Yeast / Other.
--
-- The morning Ekos Tanks sync already sorts every in-tank batch's Bill of
-- Materials into grain / kettle hops / dry hops / fruit / yeast
-- (ekos_tanks.batch_details → "cats"); until now ekos_batch_costs only kept the
-- total. This adds a column for those lines, and the sync fills it from now on.
--
-- Run in Supabase's SQL Editor before pushing the code. Safe to run more than once.

alter table public.ekos_batch_costs add column if not exists ingredient_lines jsonb;

comment on column public.ekos_batch_costs.ingredient_lines is
  'The batch''s Ekos Bill of Materials ingredient lines, grouped: [{key: grain|kettle|dry|fruit|yeast, items: [{name, qty, uom, cost}]}]. Costs are for the whole batch as brewed (yield_bbl), not scaled.';

-- Fill it for the batches still in tanks (the same place the batch costs came from).
update public.ekos_batch_costs c
set ingredient_lines = t.batch_details->'cats'
from (
  select distinct on (batch_title) batch_title, batch_details
  from public.ekos_tanks
  where batch_title is not null
    and batch_details is not null
    and coalesce((batch_details->>'costs_found')::boolean, false)
  order by batch_title, synced_at desc
) t
where t.batch_title = c.batch_title
  and c.ingredient_lines is null;

-- Check: how many saved batches have their ingredient lines, and which don't.
select 'batches with ingredient lines' as what, count(*)::text as value
  from public.ekos_batch_costs where ingredient_lines is not null
union all
select 'batches without (no longer in a tank)', coalesce(string_agg(batch_title, ', ' order by start_date desc nulls last), '(none)')
  from public.ekos_batch_costs where ingredient_lines is null;
