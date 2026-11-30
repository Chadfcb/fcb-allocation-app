-- Mussetter page → "CEs sold by month": all sales in Mussetter's territory,
-- no matter which distributor made them (2026-11-30, per Chad: "we have to do
-- it by all sales for mussetters territory. Doesnt matter who made the sale. if
-- this time last year all sales in that territory were saccani, so be it").
--
-- Mussetter's territory = every Mussetter account + every old Saccani store in
-- Mussetter's area (same rule as the Saccani buttons and search: leaves out
-- the 9 counties that went to Superior and Superior's "non buy from Saccani"
-- list). Leaves out stores taken off with "Remove from lists" and hidden
-- products, same as the rest of the page.
-- Returns one row per month (last 26 months): month, CEs — the page draws this
-- year vs the same months last year from it.
--
-- Run this in Supabase's SQL Editor BEFORE pushing the code. Safe to run more
-- than once. The last statement shows the months it returns.

-- Old Saccani stores in Mussetter's area (internal; nobody can call it directly).
create or replace function public.mussetter_saccani_area()
returns table (outlet_id text, last_sac date)
language sql
stable
security definer
set search_path = ''
as $$
  select s.outlet_id,
    max(coalesce(s.last_buy_date, (s.month + interval '1 month' - interval '1 day')::date)) as last_sac
  from public.sales_account_sales s
  join public.sales_accounts a on a.outlet_id = s.outlet_id
  where s.distributor = 'Saccani'
    and coalesce(a.distributor, '') <> 'Mussetter'
    and not exists (select 1 from public.superior_saccani_nonbuy_accounts b where b.outlet_id = s.outlet_id)
    and left(coalesce(a.zip, ''), 5) not in (
        '95527','95552','95563','95568','95595','95912','95913','95915','95920','95923','95932','95934','95939',
        '95943','95947','95950','95951','95955','95956','95963','95970','95971','95979','95980','95981','95983',
        '95984','95987','95988','96001','96002','96003','96006','96007','96008','96009','96010','96011','96013',
        '96014','96015','96016','96017','96019','96020','96021','96022','96023','96024','96025','96027','96028',
        '96029','96031','96032','96033','96034','96035','96037','96038','96039','96040','96041','96044','96046',
        '96047','96048','96049','96050','96051','96052','96054','96055','96056','96057','96058','96059','96061',
        '96062','96063','96064','96065','96067','96068','96069','96070','96071','96073','96074','96075','96076',
        '96078','96079','96080','96084','96085','96086','96087','96088','96089','96090','96091','96092','96093',
        '96094','96095','96096','96097','96099','96101','96103','96104','96105','96106','96108','96109','96110',
        '96112','96113','96114','96115','96116','96117','96119','96121','96122','96123','96127','96128','96129',
        '96130','96132','96134','96135','96136','96137')
  group by s.outlet_id;
$$;
revoke all on function public.mussetter_saccani_area() from public, anon, authenticated;

create or replace function public.mussetter_territory_monthly_build()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  with terr as (
    select a.outlet_id from public.sales_accounts a where a.distributor = 'Mussetter'
    union
    select m.outlet_id from public.mussetter_saccani_area() m
  ),
  asof as (select coalesce((select m.as_of from public.sales_data_meta m where m.id = 1), current_date) as a)
  select coalesce(json_agg(c order by c.month), '[]'::json) from (
    select r.month, round(sum(r.ce), 1) as ce
    from public.sales_account_sales r
    join terr t on t.outlet_id = r.outlet_id
    cross join asof
    where r.month >= (date_trunc('month', asof.a) - interval '25 months')::date
      and not exists (select 1 from public.sales_account_off o where o.outlet_id = r.outlet_id)
      and not exists (select 1 from public.sales_product_hidden h where h.product = r.product)
    group by r.month
  ) c;
$$;
revoke all on function public.mussetter_territory_monthly_build() from public, anon, authenticated;

create or replace function public.mussetter_territory_monthly()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.sales_can_see(array['Mussetter']) then
    raise exception 'You don''t have access to the Mussetter page.';
  end if;
  return public.mussetter_territory_monthly_build();
end;
$$;
revoke all on function public.mussetter_territory_monthly() from public, anon;
grant execute on function public.mussetter_territory_monthly() to authenticated;
comment on function public.mussetter_territory_monthly() is
  $c$[needs:dist_mussetter] CEs sold per month (last 26 months) to every store in Mussetter's territory — Mussetter accounts plus the old Saccani stores in its area — from ANY distributor (Saccani last year, Mussetter now).$c$;

-- The months it returns (SQL Editor runs as admin, so this works there).
select (e ->> 'month') as month, (e ->> 'ce') as ces
from json_array_elements(public.mussetter_territory_monthly_build()) e;
