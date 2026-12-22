-- What We Can Brew: add the last Nectarine batch (2026-12-22).
-- The app only saves a batch's recipe while the beer is in a tank, and it
-- started doing that after Nectarine #1295 (brewed 6/23/2026) was brewed. This
-- adds that one batch so Nectarine shows on What We Can Brew. The numbers are
-- Ekos's own Bill of Materials for #1295, as the app read them on 10/5/2026.
-- The next Nectarine brewed takes over by itself.
--
-- Run in Supabase's SQL Editor before pushing the code. Safe to run more than
-- once: if batch 1295 is already saved, nothing changes.

insert into public.ekos_batch_costs (batch_title, product_name, start_date, yield_bbl, ingredient_cost, ingredient_lines)
values (
  '1295', 'Nectarine Pie of the Tiger', '2026-06-23', 35.77, 2440.81,
  '[
    {"key": "grain", "items": [
      {"name": "Briess Brewers Malt (2 Row)", "qty": 1200, "uom": "lb", "cost": 864},
      {"name": "Montana White Wheat Malt", "qty": 550, "uom": "lb", "cost": 440},
      {"name": "Montana Dextrin Malt", "qty": 220, "uom": "lb", "cost": 184.8},
      {"name": "Montana Melanoidin Malt", "qty": 110, "uom": "lb", "cost": 96.8},
      {"name": "Montana Munich Light", "qty": 110, "uom": "lb", "cost": 90.2}
    ]},
    {"key": "kettle", "items": []},
    {"key": "dry", "items": []},
    {"key": "fruit", "items": [
      {"name": "Nectarine Concentrate", "qty": 1, "uom": "gal", "cost": 134.87},
      {"name": "Imitation Vanilla - Felbro", "qty": 1, "uom": "gal", "cost": 14.55}
    ]},
    {"key": "yeast", "items": [
      {"name": "MIP - 911 (Lacto Brevis 10 BBL)", "qty": 1, "uom": "each", "cost": 357.5},
      {"name": "Fermoale AY4", "qty": 3001, "uom": "g", "cost": 258.09}
    ]}
  ]'::jsonb
)
on conflict (batch_title) do nothing;

-- Check: should show one Nectarine row.
select batch_title, product_name, start_date, yield_bbl, ingredient_cost
from public.ekos_batch_costs where batch_title = '1295';
