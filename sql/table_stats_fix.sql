-- Table statistics fix — added 2026-12-03, per Chad (reports of "canceling
-- statement due to statement timeout" on the Sales Dashboard and elsewhere).
-- Run in Supabase SQL Editor. Changes no data. Safe to run more than once.
--
-- Root cause (claude/statement-timeouts-investigation-2026-12-03.md):
-- many small tables had NEVER been measured by the database (no statistics),
-- including sales_product_hidden (32 rows) and sales_account_off (10 rows).
-- Postgres only measures a table on its own after 50+ rows change, and these
-- small lists never get there. Without a measurement it guesses, and for the
-- "leave out hidden products / turned-off accounts" steps the guess made it
-- pick a very slow plan (checking every sales row against every chain store),
-- so Gap Report / Action Items / Sales Dashboard reports hit the 8-second limit.
--
-- This file:
--   1. Measures every table in the app that has never been measured.
--   2. Has those tables re-measured after just 5 changed rows from now on
--      (they're small, so re-measuring takes a moment), so this can't come back.

do $$
declare
  t record;
  n int := 0;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind = 'r' and c.reltuples < 0
  loop
    execute format('alter table public.%I set (autovacuum_analyze_threshold = 5)', t.relname);
    execute format('analyze public.%I', t.relname);
    n := n + 1;
  end loop;
  raise notice 'Measured % tables', n;
end $$;

-- The two lists behind the timeouts, by name (in case they were already measured).
alter table public.sales_product_hidden set (autovacuum_analyze_threshold = 5);
alter table public.sales_account_off set (autovacuum_analyze_threshold = 5);
analyze public.sales_product_hidden;
analyze public.sales_account_off;

-- Check: should list nothing (every table measured now).
select c.relname as still_not_measured
from pg_class c
join pg_namespace ns on ns.oid = c.relnamespace
where ns.nspname = 'public' and c.relkind = 'r' and c.reltuples < 0;
