-- Chains Dashboard: the search bar finds chain STORES (added 2026-12-08, per
-- Chad: "i dont want it to search conversations, i want it to search actual
-- stores like it does in the distributor sections, so we can see which are
-- buying, last buy date" … "we will only be typing in the store name, like
-- bevmo" … "we also want to click on any of those stores, and have it show
-- their data").
--
-- 1. chains_store_search(p_q): type a chain name (2+ letters) → every store of
--    every chain whose name has it (or whose store name has it), with its
--    distributor, last buy of our items and Buying (bought in the 90 days up to
--    the sales data's as-of date — the Chain Summary / Gap Report rule).
--    Same chain store list as the Chain Summary (turned-off accounts left out;
--    hidden products don't count as a buy). Chains Dashboard or Sales Dashboard
--    access (chains_can_see).
-- 2. sales_territory_account (the account pop-up): also opens for someone with
--    Chains Dashboard access when the store is a chain store, so the stores in
--    that search can be clicked. Rewrites the LIVE function in place (adds the
--    one access rule), so nothing else in it changes.
--
-- Run in Supabase SQL Editor BEFORE pushing the code. Safe to run more than once.

-- 1. Chain store search ----------------------------------------------------------
create or replace function public.chains_store_search(p_q text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q text := btrim(coalesce(p_q, ''));
  v_like text;
  v_as_of date;
  v_hidden text[];
  result json;
begin
  if not public.chains_can_see(null) then
    raise exception 'You don''t have access to the Chains Dashboard.';
  end if;
  if length(v_q) < 2 then
    return json_build_object('as_of', null, 'rows', '[]'::json);
  end if;
  -- Typed % and _ are plain letters, not wildcards.
  v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  select as_of into v_as_of from public.sales_data_meta where id = 1;
  v_as_of := coalesce(v_as_of, current_date);
  v_hidden := coalesce(array(select h.product from public.sales_product_hidden h), '{}');

  with st as (
    select m.outlet_id, m.chain, a.name, a.city, a.address, a.premise,
           coalesce(a.distributor, '(none)') as distributor
    from public.sales_chain_member_cache m
    join public.sales_accounts a on a.outlet_id = m.outlet_id
    where m.chain ilike v_like or a.name ilike v_like
    limit 2000
  ),
  s as (
    select x.outlet_id, max(coalesce(x.last_buy_date, x.month)) as last_buy
    from public.sales_account_sales x
    join st on st.outlet_id = x.outlet_id
    where x.ce > 0
      and x.product <> all (v_hidden)
    group by x.outlet_id
  )
  select json_build_object(
    'as_of', v_as_of,
    'rows', (select coalesce(json_agg(json_build_object(
          'outlet_id', st.outlet_id, 'chain', st.chain, 'name', st.name, 'city', st.city,
          'address', st.address, 'premise', st.premise, 'distributor', st.distributor,
          'last_buy', s.last_buy, 'buying', coalesce(s.last_buy > v_as_of - 90, false))
        order by st.chain, st.name), '[]'::json)
      from st left join s on s.outlet_id = st.outlet_id)
  ) into result;
  return result;
end;
$$;
revoke all on function public.chains_store_search(text) from public, anon;
grant execute on function public.chains_store_search(text) to authenticated, service_role;
comment on function public.chains_store_search(text) is
  '[needs:chains_dashboard] Chain store search: type a chain name (e.g. BevMo) → every store of that chain, its distributor, last buy of our items and whether it is buying (bought in the last 90 days).';

-- 2. Account pop-up opens for Chains Dashboard on chain stores ---------------------
do $$
declare
  def text;
  nd text;
begin
  if to_regprocedure('public.sales_territory_account(text)') is null then
    raise notice 'sales_territory_account not found — left alone';
    return;
  end if;
  def := pg_get_functiondef(to_regprocedure('public.sales_territory_account(text)'));
  if def like '%chains_dashboard%' then
    raise notice 'Already done: sales_territory_account';
    return;
  end if;
  nd := replace(def, 'public.sales_can_see(array[v_dist])',
    '(public.sales_can_see(array[v_dist]) or (public.has_section(auth.uid(), ''chains_dashboard'') and exists (select 1 from public.sales_chain_member_cache c where c.outlet_id = p_outlet)))');
  if nd = def then
    raise exception 'Access check not found in sales_territory_account — nothing changed';
  end if;
  execute nd;
  raise notice 'Updated sales_territory_account';
end $$;

-- Check: chain stores the search can find, and the pop-up rule is in place
select
  (select count(*) from public.sales_chain_member_cache) as chain_stores,
  (select pg_get_functiondef('public.sales_territory_account(text)'::regprocedure) like '%chains_dashboard%') as popup_opens_for_chains_dashboard;
