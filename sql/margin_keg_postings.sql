-- Margin Analysis → "What's posted now": our KEG prices to distributors,
-- read from the CA ABC price posting site on 2026-12-09 (Chad: "you will need
-- to get the keg pricing off abc claude for our items" — FCB, Speakeasy and
-- Sonoma Cider). Active postings to wholesalers, promotions left out; where a
-- keg is posted at more than one price, the price posted in the most counties.
--
-- Sets our_price for the 1/2 bbl ("half") and 1/6 bbl ("sixth") rows in
-- abc_price_postings. Keeps any distributor prices already on a row. Brands
-- are matched by their Margin Analysis name (lower case); names not in
-- Margin Analysis are skipped (listed by the check at the bottom).
--
-- Run in Supabase's SQL Editor (after sql/margin_analysis_postings.sql, which
-- made the table). Safe to run more than once.
--
-- ABC product name → keg prices (1/2 · 1/6), counties:
--   Captain Save A Hop Hazy 143 · 71.50 (52) | Captain Save A Hop WC 143 · 71.50 (52)
--   Juicy NE IPA 143 · 71.50 (52)            | Mango Bomb 174.30 · 82 (52)
--   Pie of the Tiger - Nectarine 160 · 74.50 (52) | Lime Thirty Lager 115 · 55 (57; 179 · 92 in 1)
--   Peachy Vibes 128 · 61 (58)               | Metropolis Lager 129 · 66 (5)
--   Speakeasy Big Daddy 129 · 64 (56; 135 · 70 Sacramento)
--   Speakeasy Mystic Haze 129 · 64 (56; 135.11 · 70 Sacramento)
--   Speakeasy Prohibition Ale 128 · 59 (27; also 116 · 55 in 21, 133 · 67 in 3, 135 · 70 in 1)
--   Speakeasy Blind Tiger 147 · 76 (58)      | Speakeasy Town & City 147 · 76 (58)
--   Sonoma Cider (The Hatchet) 151 · 72 (58) | The Pitchfork - Pear Cider 151 · 68 (7)

with v(brand, pkg, our_price) as (
  values
  ('capt hazy', 'half', 143.00), ('capt hazy', 'sixth', 71.50),
  ('capt wc ipa', 'half', 143.00), ('capt wc ipa', 'sixth', 71.50),
  ('juicy', 'half', 143.00), ('juicy', 'sixth', 71.50),
  ('mango bomb', 'half', 174.30), ('mango bomb', 'sixth', 82.00),
  ('nectarine', 'half', 160.00), ('nectarine', 'sixth', 74.50),
  ('lime 30', 'half', 115.00), ('lime 30', 'sixth', 55.00),
  ('peachy vibes', 'half', 128.00), ('peachy vibes', 'sixth', 61.00),
  ('metropolis', 'half', 129.00), ('metropolis', 'sixth', 66.00),
  ('metropolis lager', 'half', 129.00), ('metropolis lager', 'sixth', 66.00),
  ('big daddy', 'half', 129.00), ('big daddy', 'sixth', 64.00),
  ('mystic haze', 'half', 129.00), ('mystic haze', 'sixth', 64.00),
  ('prohibition', 'half', 128.00), ('prohibition', 'sixth', 59.00),
  ('blind tiger', 'half', 147.00), ('blind tiger', 'sixth', 76.00),
  ('town & city', 'half', 147.00), ('town & city', 'sixth', 76.00),
  ('town and city', 'half', 147.00), ('town and city', 'sixth', 76.00),
  ('the hatchet', 'half', 151.00), ('the hatchet', 'sixth', 72.00),
  ('the pitchfork', 'half', 151.00), ('the pitchfork', 'sixth', 68.00)
)
insert into public.abc_price_postings (brand_id, package_key, our_price, as_of, updated_at)
select b.id, v.pkg, v.our_price, date '2026-12-09', now()
from v
join public.pricing_brands b on lower(trim(b.name)) = v.brand
on conflict (brand_id, package_key) do update set
  our_price = excluded.our_price,
  as_of = excluded.as_of,
  updated_at = now();

-- Check: keg prices now loaded, per brand.
select b.name as brand,
       max(p.our_price) filter (where p.package_key = 'half') as half_bbl,
       max(p.our_price) filter (where p.package_key = 'sixth') as sixth_bbl
from public.abc_price_postings p
join public.pricing_brands b on b.id = p.brand_id
where p.package_key in ('half', 'sixth')
group by b.name order by b.name;

-- Margin Analysis brands that still have no keg price (not posted, or a name
-- above doesn't match theirs).
select b.name as no_keg_price
from public.pricing_brands b
where coalesce(b.active, true)
  and not exists (select 1 from public.abc_price_postings p
                  where p.brand_id = b.id and p.package_key in ('half', 'sixth') and p.our_price is not null)
order by b.name;
