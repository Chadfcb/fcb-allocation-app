-- Twilio texting: "Contact requests" from the text sign-up form (added
-- 2026-12-04). Twilio rejected campaign CM900182e0b02302f9d803548609c0483c
-- (error 30923, "forced consent"): the web form couldn't be sent without
-- checking the consent box, and the mobile number was required. Chad picked
-- option 2: the box and the mobile number are now OPTIONAL.
--   * Box checked (+ mobile): signed up for texts, same as before.
--   * Box NOT checked: saved as status contact_only, a contact request for
--     their rep. Never texted. Mobile number may be blank.
--
-- Run this ONCE in Supabase's SQL Editor BEFORE pushing the code.
-- Safe to run more than once. Changes no existing rows.

-- New status.
alter table public.sms_contacts drop constraint if exists sms_contacts_status_check;
alter table public.sms_contacts
  add constraint sms_contacts_status_check
  check (status in ('opted_in', 'opted_out', 'pending_age', 'under_21', 'contact_only'));

-- A contact request may not have a mobile number. (Still one row per number:
-- the unique rule stays, and blanks don't clash with each other.)
alter table public.sms_contacts alter column phone drop not null;

comment on column public.sms_contacts.status is
  'opted_in = signed up AND confirmed 21+ (the only people ever texted); pending_age = asked for birth date, not signed up yet; under_21 = gave an under-21 birth date, blocked; opted_out = replied STOP; contact_only = sent the web sign-up form without checking the text box (rep follow-up, never texted).';

select 'Text contact requests ready' as result;
