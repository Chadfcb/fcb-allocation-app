-- Mussetter → Today's priorities → "(Saccani) Slipping now" and
-- "(Saccani) Must win back" (2026-11-30, per Chad). Saccani (closed) was FCB's
-- distributor here; Mussetter took over its accounts. These are stores that
-- bought from Saccani and have NOT started buying from Mussetter.
-- Plan: claude/mussetter-saccani-buttons-plan.md.
--
-- Rules:
--   Saccani store       = has any Saccani sale in LilyPad.
--   Mussetter's area    = leaves out the 9 counties that went to Superior
--                         (Shasta, Siskiyou, Plumas, Lassen, Modoc, Trinity,
--                         Tehama, Glenn, Colusa) by ZIP code, and every store
--                         on Superior's "non buy from Saccani" list.
--   Left out            = any store that has bought from Mussetter (or any
--                         other distributor) since its last Saccani order,
--                         and stores taken off with "Remove from lists".
--                         (11/30: a Mussetter sale from BEFORE the last Saccani
--                         order no longer keeps a store off — SACYARD TAP HOUSE.)
--   Slipping now        = last Saccani order 61–90 days before LilyPad's
--                         latest sales date.
--   Must win back       = last Saccani order 90+ days ago, on or after
--                         1/1/2026 (moved back from 6/1/2026 on 11/30, per Chad).
--   Biggest Saccani buyers first.
--
-- What this file adds:
--   mussetter_saccani_lists()          both lists (Today's priorities buttons)
--   mussetter_saccani_account(outlet)  the account pop-up for one of them, with
--                                      ALL-TIME purchases and ALL check-ins
-- Access: anyone who can see the Mussetter page.
--
-- Run this in Supabase's SQL Editor BEFORE pushing the code.
-- Safe to run more than once. The last statement shows how many stores are on
-- each list.

-- The lists themselves (no access check — only called by the function below
-- and by the count at the end of this file; nobody can call it directly).
create or replace function public.mussetter_saccani_lists_build()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_asof date;
  result json;
begin
  select m.as_of into v_asof from public.sales_data_meta m where m.id = 1;

  with sales as (
    select s.outlet_id, s.distributor, s.ce,
      coalesce(s.last_buy_date, (s.month + interval '1 month' - interval '1 day')::date) as d
    from public.sales_account_sales s
  ),
  sac as (
    select x.outlet_id, max(x.d) as last_sac, round(sum(x.ce), 1) as sac_ce
    from sales x
    where x.distributor = 'Saccani'
    group by x.outlet_id
  ),
  keep as (
    select sac.*, (v_asof - sac.last_sac) as dark
    from sac
    join public.sales_accounts a on a.outlet_id = sac.outlet_id
    where not exists (select 1 from sales x where x.outlet_id = sac.outlet_id
                        and coalesce(x.distributor, '') <> 'Saccani' and x.d > sac.last_sac and x.ce > 0)
      and not exists (select 1 from public.sales_account_off o where o.outlet_id = sac.outlet_id)
      and not exists (select 1 from public.superior_saccani_nonbuy_accounts b where b.outlet_id = sac.outlet_id)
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
  ),
  rows as (
    select k.outlet_id, a.name, a.city, a.address, a.phone, a.premise,
      k.last_sac as last_buy, k.dark, k.sac_ce,
      (select max(c.checkin_date) from public.sales_account_checkins c where c.outlet_id = k.outlet_id) as last_checkin,
      (select count(*) from public.sales_account_contacts c where c.outlet_id = k.outlet_id)::int as contacts,
      case when k.dark between 61 and 90 then 'slip'
           when k.dark > 90 and k.last_sac >= date '2026-01-01' then 'lost' end as list
    from keep k join public.sales_accounts a on a.outlet_id = k.outlet_id
  )
  select json_build_object(
    'as_of', v_asof,
    'slip', (select coalesce(json_agg(r order by r.sac_ce desc nulls last, r.name), '[]'::json) from rows r where r.list = 'slip'),
    'lost', (select coalesce(json_agg(r order by r.sac_ce desc nulls last, r.name), '[]'::json) from rows r where r.list = 'lost')
  ) into result;
  return result;
end;
$$;
revoke all on function public.mussetter_saccani_lists_build() from public, anon, authenticated;

create or replace function public.mussetter_saccani_lists()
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
  return public.mussetter_saccani_lists_build();
end;
$$;
revoke all on function public.mussetter_saccani_lists() from public, anon;
grant execute on function public.mussetter_saccani_lists() to authenticated;
comment on function public.mussetter_saccani_lists() is
  $c$[needs:dist_mussetter] Saccani stores in Mussetter's area that haven't bought from Mussetter: 'slip' = last Saccani order 61–90 days ago, 'lost' = 90+ days ago (since 1/1/2026). Each: name, city, premise, last Saccani order, days since, CEs bought from Saccani all time, last check-in, contacts count.$c$;

-- ---------------------------------------------------------------------------
-- Account pop-up for one of them: ALL-TIME purchases (with who sold it) and
-- ALL check-ins. Same shape as superior_saccani_nonbuy_account().
-- ---------------------------------------------------------------------------
create or replace function public.mussetter_saccani_account(p_outlet text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_dist text;
  result json;
begin
  select a.distributor into v_dist from public.sales_accounts a where a.outlet_id = p_outlet;
  if not found or not (
      (public.sales_can_see(array['Mussetter'])
        and exists (select 1 from public.sales_account_sales s where s.outlet_id = p_outlet and s.distributor = 'Saccani'))
      or public.has_section(auth.uid(), 'accounts')
      or (v_dist is not null and public.sales_can_see(array[v_dist]))) then
    raise exception 'You don''t have access to this account.';
  end if;
  select json_build_object(
    'account', (select json_build_object('outlet_id', a.outlet_id, 'name', a.name, 'address', a.address, 'city', a.city,
        'zip', a.zip, 'phone', a.phone, 'distributor', a.distributor, 'premise', a.premise, 'last_buy', a.last_buy_date,
        'first_buy', a.first_buy_date, 'ce_12mo', a.ce_12mo, 'lifetime_ce', a.lifetime_ce)
      from public.sales_accounts a where a.outlet_id = p_outlet),
    'as_of', (select m.as_of from public.sales_data_meta m where m.id = 1),
    'all_time', true,
    'sales', (select coalesce(json_agg(x order by x.month desc, x.ce desc), '[]'::json) from (
        select s.month, s.product, coalesce(s.size, '') as size, coalesce(s.distributor, '') as dist,
          round(sum(s.ce), 1) as ce, max(s.last_buy_date) as last_buy
        from public.sales_account_sales s
        where s.outlet_id = p_outlet
        group by 1, 2, 3, 4) x),
    'checkins', (select coalesce(json_agg(x order by x.checkin_date desc), '[]'::json) from (
        select k.checkin_date, k.rep, k.activity, k.notes, k.brands, k.contact
        from public.sales_account_checkins k where k.outlet_id = p_outlet) x),
    'contacts', (select coalesce(json_agg(x order by x.name nulls last), '[]'::json) from (
        select c.name, c.title, c.phone, c.mobile, c.email, c.notes
        from public.sales_account_contacts c where c.outlet_id = p_outlet) x)
  ) into result;
  return result;
end;
$$;
revoke all on function public.mussetter_saccani_account(text) from public, anon;
grant execute on function public.mussetter_saccani_account(text) to authenticated;
comment on function public.mussetter_saccani_account(text) is
  $c$[needs:dist_mussetter] One Saccani store's details for the Mussetter page: address, phone, last order, every month of what it bought all time (and which distributor sold it), every check-in, contacts.$c$;

-- How many stores are on each list (the SQL Editor runs as admin, so this
-- works there).
select json_array_length(r -> 'slip') as saccani_slipping_now,
       json_array_length(r -> 'lost') as saccani_must_win_back,
       r ->> 'as_of' as sales_as_of
from (select public.mussetter_saccani_lists_build() as r) t;
