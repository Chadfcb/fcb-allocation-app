-- Saved shelf prices + ABC Price Changes "Done" checks (2026-12-11, per Chad:
-- "this page needs to be live, and needs to keep whatever price we put in
-- there, so it cannot change when the page reloads, we need to do that with
-- the proposed price changes page as well"). Plan: claude/abc-price-changes-plan.md.
--
-- margin_shelf_prices — the shelf price boxes on Analytics → Margin Analysis →
--   Proposed Price Changes (page 'proposed', the test bed) and ABC Price
--   Changes (page 'abc', the prices we're going with). One row per box:
--   price_key = the can size ('6pk' / '4pack' / 'single') for a can size's
--   line price, or 'own:<brand id>:<size>' for a product with its own shelf
--   price (Nectarine). Kept until someone changes it; shared live.
--
-- abc_price_change_done — the Done checks on ABC Price Changes: someone
--   posted this product's new price to distributors on the CA ABC portal.
--   ptd = the price it was done for, so if the shelf price changes again the
--   row shows as needing a change again.
--
-- Nothing here changes Margin Analysis or the ABC postings snapshot.
-- Run this in Supabase's SQL Editor BEFORE pushing the code. Safe to run more than once.

create table if not exists public.margin_shelf_prices (
  page text not null check (page in ('proposed', 'abc')),
  price_key text not null,
  shelf numeric not null check (shelf > 0),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (page, price_key)
);

comment on table public.margin_shelf_prices is
  $c$Shelf prices (per 6-pack / 4-pack / 19.2oz can) typed on Analytics → Margin Analysis. page 'abc' = ABC Price Changes, the line prices FCB is going with (price_key '6pk' = 12oz 6-pack, '4pack' = 16oz 4-pack, 'single' = 19.2oz can, or 'own:<pricing_brands id>:<size>' for a product priced on its own, e.g. Nectarine); our new price to distributors per case = shelf × units per case × 0.72 × 0.675 (distributor 28%, store 32.5%). page 'proposed' = the Proposed Price Changes test bed (not a decision). Use for "what shelf price are we going with for 16oz".$c$;

alter table public.margin_shelf_prices enable row level security;

drop policy if exists "margin_shelf_prices_section" on public.margin_shelf_prices;
create policy "margin_shelf_prices_section" on public.margin_shelf_prices for all using (
  has_section(auth.uid(), 'margin_analysis')
) with check (
  has_section(auth.uid(), 'margin_analysis')
);

grant select, insert, update, delete on public.margin_shelf_prices to authenticated;
grant select, insert, update, delete on public.margin_shelf_prices to service_role;

create table if not exists public.abc_price_change_done (
  brand_id uuid not null references public.pricing_brands(id) on delete cascade,
  package_key text not null,
  ptd numeric not null,
  done_by uuid references auth.users(id) on delete set null,
  done_at timestamptz not null default now(),
  primary key (brand_id, package_key)
);

comment on table public.abc_price_change_done is
  $c$ABC Price Changes Done checks: this brand + can package (package_key 6pk / 4pack / single) had its new price to distributors (ptd, per case) posted on the CA ABC portal, by done_by at done_at. Only counts while ptd still matches the new price on the page. Use for "which new prices have been posted to ABC yet".$c$;

alter table public.abc_price_change_done enable row level security;

drop policy if exists "abc_price_change_done_section" on public.abc_price_change_done;
create policy "abc_price_change_done_section" on public.abc_price_change_done for all using (
  has_section(auth.uid(), 'margin_analysis')
) with check (
  has_section(auth.uid(), 'margin_analysis')
);

grant select, insert, update, delete on public.abc_price_change_done to authenticated;
grant select, insert, update, delete on public.abc_price_change_done to service_role;

-- Unchecking Done deletes the row; other screens need the whole old row to know which one.
alter table public.abc_price_change_done replica identity full;

-- Live feed (everyone sees changes right away).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'margin_shelf_prices'
  ) then
    alter publication supabase_realtime add table public.margin_shelf_prices;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'abc_price_change_done'
  ) then
    alter publication supabase_realtime add table public.abc_price_change_done;
  end if;
end $$;

-- Check: should return 2 rows (both tables are in the live feed).
select tablename from pg_publication_tables
where pubname = 'supabase_realtime' and tablename in ('margin_shelf_prices', 'abc_price_change_done');
