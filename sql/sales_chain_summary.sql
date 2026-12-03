-- Sales Dashboard → Chain Summary — added 2026-12-03, per Chad (for Mark, the
-- sales manager: "a report per distributor … has all the chains on it", laid
-- out like the Mussetter Territory Chains spreadsheet).
-- Run in Supabase SQL Editor BEFORE pushing the matching code. Idempotent —
-- safe to run more than once.
--
-- One row per distributor × chain:
--   stores    = the chain's stores that distributor services (turned-off
--               accounts left out — same chain store list as the Gap Report)
--   buying    = of those, stores that bought any of our items in the 90 days
--               up to the sales data's as-of date (the Gap Report's "carries" rule)
--   buying60  = stores that bought any of our items in the last 60 days
--   ce12      = their CEs in the last 12 months (same months as the Gap Report)
--   ce_all    = their CEs, all the sales history we have
-- Hidden products are left out. CEs are the store's own sales history, whoever
-- delivered them.
--
-- Fix 2026-12-03 (same day): the first version timed out on the live site
-- ("canceling statement due to statement timeout"). Cause, from the query
-- plan: the "leave out hidden products" step (NOT EXISTS) made the database
-- guess only 1 sales row would be left (really ~110,000), so it checked every
-- sales row against all ~5,000 chain stores one by one (~600 million checks,
-- still running after 2 minutes). Now the sales are matched to the chain
-- store list with a normal join and hidden products are left out with a
-- plain list check — 1.4 seconds for every distributor on the live data.

create or replace function public.sales_chain_summary(p_distributors text[])
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result json;
  v_as_of date;
  v_hidden text[];
begin
  if not public.sales_can_see(case when p_distributors is null or cardinality(p_distributors) = 0 then null else p_distributors end) then
    raise exception 'You don''t have access to the Sales Dashboard.';
  end if;
  select as_of into v_as_of from public.sales_data_meta where id = 1;
  v_as_of := coalesce(v_as_of, current_date);
  v_hidden := coalesce(array(select h.product from public.sales_product_hidden h), '{}');

  with st as (
    select m.chain, a.outlet_id, coalesce(a.distributor, '(none)') as distributor
    from public.sales_chain_member_cache m
    join public.sales_accounts a on a.outlet_id = m.outlet_id
    where p_distributors is null
       or cardinality(p_distributors) = 0
       or coalesce(a.distributor, '(none)') = any(p_distributors)
  ),
  s as (
    select x.outlet_id,
           max(coalesce(x.last_buy_date, x.month)) as last_buy,
           sum(x.ce) filter (where x.month > (date_trunc('month', v_as_of) - interval '12 months')) as ce12,
           sum(x.ce) as ce_all
    from public.sales_account_sales x
    join public.sales_chain_member_cache cm on cm.outlet_id = x.outlet_id
    where x.ce > 0
      and x.product <> all (v_hidden)
    group by x.outlet_id
  ),
  r as (
    select st.distributor, st.chain,
           count(*)::int as stores,
           (count(*) filter (where s.last_buy > v_as_of - 90))::int as buying,
           (count(*) filter (where s.last_buy > v_as_of - 60))::int as buying60,
           round(coalesce(sum(s.ce12), 0), 1) as ce12,
           round(coalesce(sum(s.ce_all), 0), 1) as ce_all
    from st
    left join s on s.outlet_id = st.outlet_id
    group by st.distributor, st.chain
  )
  select json_build_object(
    'as_of', v_as_of,
    'rows', (select coalesce(json_agg(r order by r.distributor, r.ce_all desc, r.chain), '[]'::json) from r)
  ) into result;
  return result;
end;
$$;
revoke all on function public.sales_chain_summary(text[]) from public, anon;
grant execute on function public.sales_chain_summary(text[]) to authenticated, service_role;
comment on function public.sales_chain_summary(text[]) is
  '[needs:sales_dashboard] Chain Summary: per distributor and chain — stores, stores buying (90 days / 60 days), CEs last 12 months and all time.';

-- Check (runs without the access check): chain stores per distributor.
select coalesce(a.distributor, '(none)') as distributor, count(distinct m.chain) as chains, count(*) as chain_stores
from public.sales_chain_member_cache m
join public.sales_accounts a on a.outlet_id = m.outlet_id
group by 1 order by 1;
