-- Margin Analysis → "What's posted now" (2026-12-09). Plan:
-- claude/margin-postings-block-plan.md (project doc).
--
-- abc_price_postings — what's currently filed with the CA ABC for each brand
-- and package: our price to distributors (the price posted in the most
-- counties) and each current distributor's posted price to stores, plus the
-- typical distributor price to stores. One row per brand + package. Shown in
-- the light grey "What's posted now" block at the top of each brand's Margin
-- Analysis page. Nothing in the app changes these rows — they're a snapshot.
--
-- Loaded below from Chad's spreadsheets: ABC_Can_Size_Comparison_7.xlsx
-- (12/7: our postings + typical distributor price to stores) and the 12/1
-- distributor price comparison / Save Mart posting notes (each distributor's
-- price). Distributor = current distributors only (Matagrano, Markstein,
-- Mussetter, Valley Wide = Fresno Beverage, Superior = Robert E Carter,
-- Guardian). Promo prices left out. A blank = not in those files.
-- To refresh later: run this again with new numbers (it replaces the rows).
--
-- Run this in Supabase's SQL Editor BEFORE pushing the code. Idempotent —
-- safe to run more than once.

create table if not exists public.abc_price_postings (
  brand_id uuid not null references public.pricing_brands(id) on delete cascade,
  package_key text not null,
  our_price numeric,
  dist_prices jsonb not null default '{}'::jsonb,
  typical_store_price numeric,
  as_of date,
  updated_at timestamptz not null default now(),
  primary key (brand_id, package_key)
);

comment on table public.abc_price_postings is
  $c$CA ABC price postings per Margin Analysis brand and package (package_key 6pk / 4pack / single / sixth / half, per case or keg): our_price = FCB's posted price to distributors (most counties); dist_prices = each current distributor's posted price to stores ({"Matagrano": 64.2, ...}); typical_store_price = typical distributor price to stores. A snapshot loaded from spreadsheets (as_of date). Use for "what is X posted at" / "what does Markstein charge stores for X".$c$;

alter table public.abc_price_postings enable row level security;

drop policy if exists "abc_price_postings_select" on public.abc_price_postings;
create policy "abc_price_postings_select" on public.abc_price_postings
  for select using (has_section(auth.uid(), 'margin_analysis'));

grant select, insert, update, delete on public.abc_price_postings to authenticated;
grant select, insert, update, delete on public.abc_price_postings to service_role;

-- brand (Margin Analysis name, lower case) | package | our price | distributor prices | typical to stores | as of
with v(brand, pkg, our_price, dist, typical, as_of) as (
  values
  -- 12oz 6-packs (case of 4x6)
  ('big daddy',    '6pk',    27.48, '{"Matagrano":40.45,"Markstein":40.45,"Valley Wide":40.45,"Superior":41.72}', 40.45, date '2026-12-07'),
  ('mystic haze',  '6pk',    null,  '{"Matagrano":40.45,"Markstein":40.45,"Superior":41.72}',                      40.45, date '2026-12-07'),
  ('prohibition',  '6pk',    28.25, '{"Matagrano":40.45,"Markstein":40.45}',                                       40.45, date '2026-12-07'),
  ('peachy vibes', '6pk',    27.25, '{"Matagrano":39.20,"Markstein":39.20,"Valley Wide":39.20,"Mussetter":40.40,"Superior":38.70}', 39.20, date '2026-12-07'),
  -- 16oz 4-packs (case of 6x4)
  ('capt hazy',    '4pack',  45.34, '{"Matagrano":64.20,"Markstein":64.20,"Mussetter":66.30,"Valley Wide":64.20,"Superior":64.20}', 64.20, date '2026-12-07'),
  ('juicy',        '4pack',  45.34, '{"Matagrano":64.20,"Markstein":64.20,"Valley Wide":64.20}',                   64.20, date '2026-12-07'),
  ('mystic haze',  '4pack',  null,  '{"Markstein":59.95}',                                                         59.95, date '2026-12-07'),
  ('capt wc ipa',  '4pack',  45.34, '{"Matagrano":64.20,"Markstein":64.20,"Mussetter":66.30,"Valley Wide":64.20,"Superior":64.20}', 64.20, date '2026-12-07'),
  ('big daddy',    '4pack',  null,  '{}',                                                                          64.00, date '2026-12-07'),
  ('mango bomb',   '4pack',  48.35, '{"Markstein":68.20,"Valley Wide":68.20}',                                     68.20, date '2026-12-07'),
  ('nectarine',    '4pack',  48.35, '{"Matagrano":64.20,"Markstein":64.20,"Mussetter":66.30,"Valley Wide":68.20,"Superior":64.20}', 64.20, date '2026-12-07'),
  ('prohibition',  '4pack',  null,  '{}',                                                                          64.00, date '2026-12-07'),
  ('lime 30',      '4pack',  31.00, '{"Matagrano":68.20,"Valley Wide":51.60}',                                     51.60, date '2026-12-07'),
  ('the pitchfork','4pack',  42.00, '{"Matagrano":64.20}',                                                         null,  date '2026-12-07'),
  ('the hatchet',  '4pack',  42.00, '{}',                                                                          null,  date '2026-12-07'),
  -- 19.2oz singles (case of 12)
  ('capt hazy',    'single', 24.50, '{"Markstein":34.20,"Valley Wide":34.08,"Superior":35.16,"Guardian":37.20}',  34.62, date '2026-12-07'),
  ('juicy',        'single', 24.50, '{"Markstein":34.20,"Valley Wide":34.08,"Guardian":37.20}',                   34.12, date '2026-12-07'),
  ('mystic haze',  'single', 19.00, '{}',                                                                          32.40, date '2026-12-07'),
  ('capt wc ipa',  'single', 24.50, '{}',                                                                          36.60, date '2026-12-07'),
  ('big daddy',    'single', 19.00, '{}',                                                                          34.10, date '2026-12-07'),
  ('mango bomb',   'single', 30.50, '{"Matagrano":36.60,"Markstein":42.60,"Mussetter":36.60,"Valley Wide":42.60,"Superior":42.35,"Guardian":49.48}', 42.48, date '2026-12-07'),
  ('peachy vibes', 'single', 24.00, '{}',                                                                          34.15, date '2026-12-07'),
  -- Kegs (per keg; deposits left out)
  ('capt hazy',    'half',   143.00, '{}', null, date '2026-12-01'),
  ('capt hazy',    'sixth',  71.50,  '{}', null, date '2026-12-01'),
  ('juicy',        'half',   143.00, '{}', null, date '2026-12-01'),
  ('juicy',        'sixth',  71.50,  '{}', null, date '2026-12-01'),
  ('big daddy',    'half',   129.00, '{}', null, date '2026-12-01'),
  ('big daddy',    'sixth',  64.00,  '{}', null, date '2026-12-01'),
  ('mystic haze',  'half',   129.00, '{}', null, date '2026-12-01'),
  ('mystic haze',  'sixth',  64.00,  '{}', null, date '2026-12-01'),
  ('peachy vibes', 'half',   128.00, '{}', null, date '2026-12-01'),
  ('peachy vibes', 'sixth',  61.00,  '{}', null, date '2026-12-01'),
  ('prohibition',  'half',   128.00, '{"Matagrano":200,"Markstein":200,"Valley Wide":200}', 200, date '2026-12-01'),
  ('prohibition',  'sixth',  59.00,  '{"Matagrano":100,"Markstein":100}',                  100, date '2026-12-01')
)
insert into public.abc_price_postings (brand_id, package_key, our_price, dist_prices, typical_store_price, as_of, updated_at)
select b.id, v.pkg, v.our_price, v.dist::jsonb, v.typical, v.as_of, now()
from v
join public.pricing_brands b on lower(trim(b.name)) = v.brand
on conflict (brand_id, package_key) do update set
  our_price = excluded.our_price,
  dist_prices = excluded.dist_prices,
  typical_store_price = excluded.typical_store_price,
  as_of = excluded.as_of,
  updated_at = now();

-- Check: rows loaded per brand, and any brand name above that isn't in Margin Analysis.
select b.name as brand, count(*) as packages_loaded
from public.abc_price_postings p join public.pricing_brands b on b.id = p.brand_id
group by b.name order by b.name;

select x.brand as not_matched
from (values ('big daddy'),('mystic haze'),('prohibition'),('peachy vibes'),('capt hazy'),('juicy'),
             ('capt wc ipa'),('mango bomb'),('nectarine'),('lime 30'),('the pitchfork'),('the hatchet')) x(brand)
where not exists (select 1 from public.pricing_brands b where lower(trim(b.name)) = x.brand);
