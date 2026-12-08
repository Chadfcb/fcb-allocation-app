-- Email Studio: "Sent" status for emails (added 2026-12-08, Eddie's ask via
-- Chad: "may we add a sent option in the draft and ready area?").
-- Emails can now be Draft, Ready or Sent (Archived stays as the hidden
-- "deleted" state). An email is also switched to Sent automatically when it's
-- sent to a list (Send… in the designer).
--
-- Run this ONCE in Supabase's SQL Editor BEFORE pushing the code.
-- Safe to run more than once. Changes no existing rows.

-- Drop the old Draft/Ready/Archived rule, whatever it's named.
do $$
declare r record;
begin
  for r in
    select conname from pg_constraint
    where conrelid = 'public.email_designs'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table public.email_designs drop constraint %I', r.conname);
  end loop;
end $$;
alter table public.email_designs
  add constraint email_designs_status_check
  check (status in ('draft', 'ready', 'sent', 'archived'));

select 'Email Sent status ready' as result;
