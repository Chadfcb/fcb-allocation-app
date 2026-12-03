-- Chains Dashboard → Chain Conversations, round 2 (added 2026-12-03, per Chad).
-- 1) The main chain person's email (and phone, when we have it) on each
--    conversation: "what about the email from the main chain person in those
--    emails, can we add that" + "if we have that persons phone number in our
--    system, lets add below". Read from Adam's and Ryan's mailboxes 2026-12-03
--    (email headers + signatures). Plain text on the card (no click to email/call).
-- 2) Saved Notes: each note Mark saves becomes its own line — "Chad - 12/3/26 - Test"
--    — listed above the notes box. Notes already typed are carried over.
-- Run in Supabase SQL Editor BEFORE pushing the code. Safe to run more than once.

alter table public.sales_chain_conversations add column if not exists contact_name text;
alter table public.sales_chain_conversations add column if not exists contact_email text;
alter table public.sales_chain_conversations add column if not exists contact_phone text;

with v(chain, d, subject, name, email, phone) as (values
  ('Albertson''s', '2026-11-18', 'APP ITEM Module! Albertsons Partner Portal', 'Patricia Wilson', 'patricia.wilson@albertsons.com', '(714) 300-6470'),
  ('Albertson''s', '2026-11-17', '2027 Spring AVP SoCal Beer NEW and EXPAND Items UPDATED', 'Patricia Wilson', 'patricia.wilson@albertsons.com', '(714) 300-6470'),
  ('Albertson''s', '2026-11-17', 'Fall 2026 Assortment file', 'Patricia Wilson', 'patricia.wilson@albertsons.com', '(714) 300-6470'),
  ('Buffalo Wild Wings', '2025-10-06', 'Full Circle, New May Menu from BWW AW3', 'Jeff Ward', 'jeffward@inspirebrands.com', '(559) 273-9417'),
  ('Buffalo Wild Wings', '2025-06-13', 'Exploring Regional Market Opportunities for Full Circle Brewing', 'Will Fruchtl', 'wfruchtl@inspirebrands.com', '(209) 756-3840'),
  ('Buffalo Wild Wings', '2025-01-07', 'Full Circle Brewing Beer Placement', 'Stephanie Campanile', 'scampanile@inspirebrands.com', null),
  ('Disney', '2026-09-08', 'Full Circle Brewing RE: Black History Month', 'Johnson Thomas', 'johnson.e.thomas@disney.com', null),
  ('Disney', '2026-09-01', 'New Full Circle Contact - Ryan Morrison', 'Zach Masongsong', 'zachary.l.masongsong@disney.com', '(714) 883-4784'),
  ('Disney', '2026-06-04', 'Juneteenth Beer Supply for Disney', 'Zach Masongsong', 'zachary.l.masongsong@disney.com', '(714) 883-4784'),
  ('Kroger', '2026-11-20', 'Kroger Beer Spring 2027 Preliminary Adds', 'Mike Davis', 'mike.davis@kroger.com', null),
  ('Kroger', '2026-08-13', 'Full Circle Brewing Kroger Spring 2027 New Item Submission Forms', 'Kroger Beer Planogram Support', 'krogerbeerplanogramsupport@kroger.com', null),
  ('Kroger', '2026-08-04', 'REVISED Kroger Beer Spring 2027 request for New Item Submission', 'Mike Davis', 'mike.davis@kroger.com', null),
  ('Lazy Dog', '2026-10-21', 'New Full Circle Contact - Ryan Morrison', 'Eric Odom', 'eodom@ldeat.com', null),
  ('Lazy Dog', '2026-08-24', 'Beer Club', 'Evelyn Stanga', 'estanga@ldeat.com', null),
  ('Lazy Dog', '2025-07-16', 'Full Circle Beer Dinner', 'Kenney Talamantez', 'ktalamantez@ldeat.com', '(559) 240-0831 cell · (559) 691-5300 work'),
  ('Raley''s', '2026-09-10', 'Full Circle Brewing: New Distrubutor', 'Thomas Jones', 'tjones13@raleys.com', '(916) 373-6456'),
  ('Raley''s', '2026-09-09', 'Submission Calendar Request', 'Clarice Flores', 'cflores@raleys.com', null),
  ('Raley''s', '2026-08-25', 'New Full Circle Contact - Ryan Morrison', 'Clarice Flores', 'cflores@raleys.com', null),
  ('Safeway', '2026-10-08', 'Spring 2027 New Item Submissions Received- Please Don''t Reply', 'Michael Pinney', 'michael.pinney@safeway.com', null),
  ('Safeway', '2026-10-07', 'Fall 2026 Auth Grid & Reset Schedule', 'Michael Pinney', 'michael.pinney@safeway.com', null),
  ('Safeway', '2026-10-05', 'Spring 2027 New Item Form', 'Michael Pinney', 'michael.pinney@safeway.com', null),
  ('Target', '2026-10-12', 'Target October 26 Revision Execution', 'Reilly Sullivan', 'reilly.sullivan@target.com', null),
  ('Target', '2026-10-05', 'Target October Revision 10/11 Reminders', 'Reilly Sullivan', 'reilly.sullivan@target.com', null),
  ('Target', '2026-10-03', 'Target - CoPro File Posted', 'Thomas Leung', 'thomas.leung@target.com', null),
  ('Walmart', '2026-10-28', 'Spring 2027 Reset Supplier Availability Confirmation', 'Walmart Beer Team', 'beerteam@walmart.com', null),
  ('Walmart', '2026-09-25', 'Walmart Beer Team - Merchandising Announcement', 'Walmart Beer Team', 'beerteam@walmart.com', null),
  ('Walmart', '2026-06-19', 'Walmart 2027 Spring Line Review Form - FULL CIRCLE BREWING CO', 'Walmart Beer Team', 'beerteam@walmart.com', null),
  ('Costco', '2026-08-25', 'New Full Circle Contact - Ryan Morrison', 'Marisol Cervantes', 'marisolcervantes@costco.com', null),
  ('Costco', '2026-02-02', 'Black History Month 2026', 'Marisol Cervantes', 'marisolcervantes@costco.com', null),
  ('Costco', '2025-10-01', 'Invitation: Full Circle Beverage - Adam & Arthur', 'Joshua Duff', 'jduff@costco.com', null),
  ('Food 4 Less', '2026-08-25', 'New Full Circle Contact - Ryan Morrison', 'Doug Gong', 'doug@gongcofoods.com', null),
  ('Food 4 Less', '2025-09-23', 'Full Circle Brewing Test Stores, are we still a go?', 'Doug Gong', 'doug@gongcofoods.com', null),
  ('Food 4 Less', '2025-09-04', 'Full Circle Brewing Item Activation, are we still a go?', 'Doug Gong', 'doug@gongcofoods.com', null),
  ('Save Mart', '2026-11-17', 'Beer Grid 2027 Q1 UPDATE - Full Circle', 'Brian Holder', 'brian.holder@savemart.com', null),
  ('Save Mart', '2026-09-30', 'Spring Submissions Info', 'Brian Holder', 'brian.holder@savemart.com', null),
  ('Save Mart', '2026-08-26', 'Full Circle Brewing New Contact', 'Brian Holder', 'brian.holder@savemart.com', null),
  ('Sprouts', '2026-09-16', 'Release Calandar', 'Hunter LaRavia', 'hunterlaravia@sprouts.com', null),
  ('Sprouts', '2026-09-09', 'Submission Calendar Request', 'Karen Martinez', 'karenmartinez@sprouts.com (bounces — she may have left Sprouts)', '(602) 682-1430'),
  ('Sprouts', '2025-12-18', 'January 2026 Display Planner', 'Karen Martinez', 'karenmartinez@sprouts.com (bounces — she may have left Sprouts)', '(602) 682-1430'),
  ('Trader Joe''s', '2026-10-02', 'Full Circle Brewing Introduction', 'Abigail Coronel', 'acoronel@traderjoes.com', null),
  ('Trader Joe''s', '2026-09-09', 'Submission Calendar Request', 'Abigail Coronel', 'acoronel@traderjoes.com', null),
  ('Trader Joe''s', '2026-08-25', 'New Full Circle Contact - Ryan Morrison', 'Abigail Coronel', 'acoronel@traderjoes.com', null),
  ('Whole Foods', '2026-08-25', 'New Full Circle Contact - Ryan Morrison', 'Justin Ray', 'justin.ray@wholefoods.com', null),
  ('Whole Foods', '2026-08-05', 'WFM Coldbox RD10 2026 Core List - FULL CIRCLE BREWING CO.', 'Jade Burnham', 'jade.gilliss@wholefoods.com', null),
  ('Whole Foods', '2026-01-21', 'WFM COLDBOX RD4 2026 Final Core List - FULL CIRCLE BREWING CO.', 'Whole Foods beer team', 'beerandspirits@wholefoods.com', null),
  ('Gus''s Community Market', '2026-02-12', 'Speakeasy Promotion', 'Jeremy Vacheresse', 'jeremy@gussmarket.com', '(415) 655-9366'),
  ('Gus''s Community Market', '2025-06-20', 'Great to Meet You Today! Speakeasy Ales and Lagers', 'Jeremy Vacheresse', 'jeremy@gussmarket.com', '(415) 655-9366'),
  ('Gus''s Community Market', '2025-06-19', 'Speakeasy Ales & Lagers, would love to connect!', 'Alex Steinmetz', 'asteinmetz@gussmarket.com', '(415) 431-9300'),
  ('Mollie Stone''s', '2026-09-16', 'Submission Calendar Request', 'Kiley Van Zant', 'kvz@molliestones.com', null),
  ('Mollie Stone''s', '2026-08-25', 'New Full Circle Contact - Ryan Morrison', 'Kiley Van Zant', 'kvz@molliestones.com', null),
  ('Mollie Stone''s', '2024-06-24', 'Speakeasy & Full Circle Brewing', 'Mike Bisda', 'mikeb@matagrano.com', '(650) 267-3829'),
  ('New Leaf Market', '2026-09-09', 'Submission Calendar Request', 'Brian Taylor', 'brian.taylor@newleaf.com', '(831) 320-2740'),
  ('New Leaf Market', '2026-08-25', 'New Full Circle Contact - Ryan Morrison', 'Brian Taylor', 'brian.taylor@newleaf.com', '(831) 320-2740'),
  ('New Leaf Market', '2025-08-12', 'Full Circle Brewing Co. Re-Introduction', 'Brian Taylor', 'brian.taylor@newleaf.com', '(831) 320-2740'),
  ('Nugget Markets', '2026-09-16', 'Submission Calendar Request', 'Chris Luoma', 'chris.luoma@nuggetmarket.com', '(916) 806-3562 cell · (530) 669-3365 office'),
  ('Nugget Markets', '2026-08-25', 'New Full Circle Contact - Ryan Morrison', 'Chris Luoma', 'chris.luoma@nuggetmarket.com', '(916) 806-3562 cell · (530) 669-3365 office'),
  ('Nugget Markets', '2025-10-08', 'Can we grab a beer soon?', 'Chris Luoma', 'chris.luoma@nuggetmarket.com', '(916) 806-3562 cell · (530) 669-3365 office'),
  ('Oliver''s Market', '2026-09-29', 'Full Circle Brewing/Sonoma Cider Introduction', 'Joshua Kirchhoff', 'jkirchhoff@oliversmarket.com', null),
  ('Oliver''s Market', '2024-09-13', 'Largest Black Owned Brewery in the Nation - Can we connect?', 'Joshua Kirchhoff', 'jkirchhoff@oliversmarket.com', null),
  ('BevMo', '2026-10-14', 'Oobli x Gopuff National Low-Sugar NFL Campaign & Retail Partnership', 'Jodi Messa', 'jodi.messa@gopuff.com', null),
  ('BevMo', '2026-09-29', 'Oobli x Gopuff! National Low-Sugar NFL Campaign & Retail Partnership', 'Jon Harrop', 'jonathan.harrop@gopuff.com', null),
  ('BevMo', '2026-04-07', 'Full Circle Peachy Vibes', 'Jon Harrop', 'jonathan.harrop@gopuff.com', null),
  ('Grocery Outlet', '2026-09-01', 'Grocery Outlet', 'Carol Yu', 'cyu@cfgo.com', '(510) 845-1999'),
  ('Grocery Outlet', '2026-08-27', 'New Full Circle Contact - Ryan Morrison', 'Carol Yu', 'cyu@cfgo.com', '(510) 845-1999'),
  ('Grocery Outlet', '2026-01-14', 'Special Discount Offering', 'Carol Yu', 'cyu@cfgo.com', '(510) 845-1999'),
  ('Total Wine', '2026-10-15', 'Full Circle Brewing New Items', 'Patrick O''Meallie', 'pomeallie@totalwine.com', '(240) 541-9759'),
  ('Total Wine', '2026-10-12', 'Total Wine & More', 'Patrick O''Meallie', 'pomeallie@totalwine.com', '(240) 541-9759'),
  ('Total Wine', '2026-04-07', 'Full Circle Brewing Peachy Vibes', 'Nader Tayeh', 'ntayeh@totalwine.com', null)
)
update public.sales_chain_conversations c
set contact_name = v.name, contact_email = v.email, contact_phone = v.phone
from v
where c.seed_key = md5(lower(v.chain) || '|' || v.d || '|' || v.subject);

-- Saved notes: one line per note (who, when, what). Anyone with Sales Dashboard
-- access can read them and add one; nobody can change or delete them from the site.
create table if not exists public.sales_chain_conversation_notes (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.sales_chain_conversations(id) on delete cascade,
  note text not null check (length(trim(note)) > 0),
  author_name text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists sales_chain_conversation_notes_conv_idx on public.sales_chain_conversation_notes (conversation_id, created_at);

alter table public.sales_chain_conversation_notes enable row level security;
drop policy if exists sales_chain_conversation_notes_read on public.sales_chain_conversation_notes;
create policy sales_chain_conversation_notes_read on public.sales_chain_conversation_notes
  for select using (public.has_section(auth.uid(), 'sales_dashboard'));
drop policy if exists sales_chain_conversation_notes_add on public.sales_chain_conversation_notes;
create policy sales_chain_conversation_notes_add on public.sales_chain_conversation_notes
  for insert with check (public.has_section(auth.uid(), 'sales_dashboard') and created_by = auth.uid());
revoke all on public.sales_chain_conversation_notes from anon;
revoke all on public.sales_chain_conversation_notes from authenticated;
grant select, insert on public.sales_chain_conversation_notes to authenticated;
grant select, insert, update, delete on public.sales_chain_conversation_notes to service_role;

comment on table public.sales_chain_conversation_notes is
  'Saved Notes on Chain Conversations (Chains Dashboard): one row per note the sales team saved on a conversation — who (author_name), when (created_at), the note. Use for "what notes did Mark leave on the Raley''s conversation".';
comment on column public.sales_chain_conversations.contact_email is 'Main chain person''s email for this conversation (from the email headers).';
comment on column public.sales_chain_conversations.contact_phone is 'Main chain person''s phone, when it was in their email signature.';

-- Carry over notes already typed in the old single notes box (once).
insert into public.sales_chain_conversation_notes (conversation_id, note, author_name, created_by, created_at)
select c.id, c.notes, coalesce(p.full_name, 'Note'), c.updated_by, coalesce(c.updated_at, now())
from public.sales_chain_conversations c
left join public.profiles p on p.id = c.updated_by
where nullif(trim(c.notes), '') is not null
  and not exists (select 1 from public.sales_chain_conversation_notes n where n.conversation_id = c.id and n.note = c.notes);

-- Check: should say 68 / 68
select count(*) as conversations, count(contact_email) as with_email, count(contact_phone) as with_phone
from public.sales_chain_conversations;
