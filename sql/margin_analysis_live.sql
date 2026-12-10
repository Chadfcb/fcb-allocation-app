-- Margin Analysis — live "Try different numbers" (2026-12-10, per Chad:
-- "can we make the margins pages where the sliders and price feature are live,
-- so i can work on them together with other people and see their changes").
--
-- One row per brand analysis + package while someone is trying numbers:
-- our price to the distributor, the distributor margin and the store margin.
-- Everyone on that brand sees changes as they happen. "Reset to saved numbers"
-- deletes the row (back to the saved numbers for everyone).
-- Nothing here changes the saved analysis.
--
-- Safe to run more than once.

create table if not exists public.margin_analysis_live (
  analysis_id uuid not null references public.margin_analyses(id) on delete cascade,
  package_key text not null,
  our_price numeric not null default 0,
  dist_margin numeric not null,   -- distributor margin, %
  store_margin numeric not null,  -- store margin, %
  shelf_hold numeric,             -- shelf price per unit held steady while the margin sliders move
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (analysis_id, package_key)
);

comment on table public.margin_analysis_live is
  '[hidden] Margin Analysis live "Try different numbers" slider values shared between people on the same brand (not the saved analysis).';

alter table public.margin_analysis_live enable row level security;

drop policy if exists "margin_analysis_live_section" on public.margin_analysis_live;
create policy "margin_analysis_live_section" on public.margin_analysis_live for all using (
  has_section(auth.uid(), 'margin_analysis')
) with check (
  has_section(auth.uid(), 'margin_analysis')
);

-- Deletes (Reset) need the whole old row so other screens know which brand/package reset.
alter table public.margin_analysis_live replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'margin_analysis_live'
  ) then
    alter publication supabase_realtime add table public.margin_analysis_live;
  end if;
end $$;

-- Check: should return 1 row (the table is in the live feed).
select tablename from pg_publication_tables
where pubname = 'supabase_realtime' and tablename = 'margin_analysis_live';
