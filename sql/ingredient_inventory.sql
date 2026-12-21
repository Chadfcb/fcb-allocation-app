-- Ingredient Inventory (2026-12-21, per Chad) — Operations → Ingredient Inventory.
-- Plan: claude/ingredient-inventory-plan.md.
--
-- Chad: "we are going to need to pull the inventory from ekos, ekos is the
-- backbone". Each weekday morning the automatic Ekos sync reads Ekos's
-- Ingredients list (Home → Ingredients: Item, On-Hand, Reserved, Available,
-- UOM, Item Category) and replaces this table with it. The page shows the
-- grain, hops and yeast, and works out "What We Can Brew" from the grain on
-- hand and each beer's latest Ekos grain bill (ekos_batch_costs).
--
-- Safe to run more than once.

create table if not exists public.ekos_ingredient_inventory (
  item_name text primary key,
  item_number text,
  category text,             -- Ekos "Item Category": Grain, Hops, Yeasts, Fruit… (some items have none)
  uom text,                  -- Pound(s), Gram(s), Each…
  on_hand numeric not null default 0,
  reserved numeric not null default 0,
  available numeric not null default 0,
  synced_at timestamptz not null default now()
);

comment on table public.ekos_ingredient_inventory is
  'Ingredient inventory from Ekos (Home → Ingredients), replaced every weekday morning by the automatic Ekos sync: every ingredient item with its Ekos category (Grain, Hops, Yeasts, Fruit…), unit, quantity on hand, reserved and available. Use for "how much grain / hops / yeast do we have", "how much Chinook is on hand", "are we out of Pilsner". Shown on Operations → Ingredient Inventory.';

alter table public.ekos_ingredient_inventory enable row level security;

drop policy if exists "ekos_ingredient_inventory_select" on public.ekos_ingredient_inventory;
create policy "ekos_ingredient_inventory_select" on public.ekos_ingredient_inventory
  for select using (has_section(auth.uid(), 'ingredient_inventory'));

grant select, insert, update, delete on public.ekos_ingredient_inventory to authenticated;
grant select, insert, update, delete on public.ekos_ingredient_inventory to service_role;

-- The page reads each beer's latest grain bill from ekos_batch_costs on the
-- server (after the access check), so no change to that table's rules.

-- New source on Admin → Ekos Sync, right after Ekos — Packaging. On by default.
insert into public.sync_sources (key, label, enabled, sort_order) values
  ('ekos_ingredient_inventory', 'Ekos — Ingredient Inventory', true, 5)
on conflict (key) do nothing;

-- Check: the table exists (0 rows until the first sync) and the source row is there.
select 'ekos_ingredient_inventory rows' as what, count(*) from public.ekos_ingredient_inventory
union all select 'sync source ekos_ingredient_inventory', count(*) from public.sync_sources where key = 'ekos_ingredient_inventory';
