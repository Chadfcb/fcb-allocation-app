-- Mussetter page: the account search also finds the old Saccani stores in
-- Mussetter's area (2026-11-30, per Chad: "in the search mussetter accounts
-- section, we also need to be able to search the old saccani accounts that are
-- in mussetters territory").
--
-- Old Saccani store in Mussetter's area = has any Saccani sale in LilyPad, is
-- not a Mussetter account already (those show as Mussetter accounts), and is
-- not in the 9 counties that went to Superior (Shasta, Siskiyou, Plumas,
-- Lassen, Modoc, Trinity, Tehama, Glenn, Colusa — by ZIP) or on Superior's
-- "non buy from Saccani" list. Same area rule as sql/mussetter_saccani_lists.sql.
-- They come back tagged saccani = true with their last Saccani order date;
-- the page opens them with mussetter_saccani_account() (all-time pop-up).
-- Other distributor pages: unchanged (saccani = false on every row).
--
-- Needs sql/mussetter_saccani_lists.sql run first. Run this in Supabase's SQL
-- Editor BEFORE pushing the code. Safe to run more than once.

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

create or replace function public.sales_territory_search(p_dist text, p_q text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  q text := trim(coalesce(p_q, ''));
begin
  if not public.sales_can_see(array[p_dist]) then
    raise exception 'You don''t have access to this distributor.';
  end if;
  if length(q) < 2 then
    return '[]'::json;
  end if;
  return (
    select coalesce(json_agg(x), '[]'::json) from (
      select y.* from (
        select a.outlet_id, a.name, a.city, a.address, a.premise, a.last_buy_date,
               exists (select 1 from public.sales_account_off o where o.outlet_id = a.outlet_id) as is_off,
               false as saccani, null::date as saccani_last
        from public.sales_accounts a
        where a.distributor = p_dist
        union all
        -- Mussetter only: old Saccani stores in Mussetter's area.
        select a.outlet_id, a.name, a.city, a.address, a.premise, a.last_buy_date,
               exists (select 1 from public.sales_account_off o where o.outlet_id = a.outlet_id) as is_off,
               true as saccani, m.last_sac as saccani_last
        from public.mussetter_saccani_area() m
        join public.sales_accounts a on a.outlet_id = m.outlet_id
        where p_dist = 'Mussetter'
      ) y
      where (y.name ilike '%' || q || '%'
             or coalesce(y.city, '') ilike '%' || q || '%'
             or coalesce(y.address, '') ilike '%' || q || '%'
             or y.outlet_id = q)
      order by (y.name ilike q || '%') desc, y.name
      limit 25
    ) x
  );
end;
$$;
revoke all on function public.sales_territory_search(text, text) from public, anon;
grant execute on function public.sales_territory_search(text, text) to authenticated;
comment on function public.sales_territory_search(text, text) is
  $c$[hidden] Distributor pages: search one distributor's accounts by name, store number, city, address or outlet id (up to 25; opens the account pop-up). On Mussetter's page it also finds the old Saccani stores in Mussetter's area (saccani = true, with the last Saccani order date).$c$;
