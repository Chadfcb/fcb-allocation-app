-- Chains Dashboard → Chain Conversations (added 2026-12-03, per Chad: "a place,
-- where mark can see the chain data we pulled from ryan and adams emails,
-- meaning conversations that were going on, that have been completed, are in
-- progress, are behind, or need followup, and a description of what needs to be
-- done still" + "it needs to have a notes section mark can fill in" + "he needs
-- to be able to mark things completed").
-- Run in Supabase SQL Editor BEFORE pushing the code. Safe to run more than once:
-- it only adds conversations that aren't there yet, so Mark's notes and
-- "completed" marks are never wiped.
--
-- Source: the last few emails with each Chain Classification chain, read from
-- Adam Band's and Ryan Morrison's mailboxes on 2026-12-02 (68 emails; the
-- "Recent emails" pull — claude/chain-class-recent-emails-2026-12-02.md).
-- Status, sorted by Claude from what each email says (Chad/Mark to skim):
--   behind       we owed something and it wasn't done
--   follow_up    waiting on the chain and it went quiet, or nobody knows if it happened
--   in_progress  waiting on the chain, recently
--   completed    done, or nothing was left to do
-- People with Sales Dashboard access can read it and change only: notes and
-- completed (status / completed_at / completed_by).

create table if not exists public.sales_chain_conversations (
  id uuid primary key default gen_random_uuid(),
  chain_id uuid not null references public.sales_chain_class(id) on delete cascade,
  email_date date not null,
  mailbox text not null,            -- whose mailbox it came from: Adam / Ryan
  people text,                      -- who it was between
  subject text not null,
  what_happened text not null,      -- plain English
  still_to_do text not null,        -- plain English
  status text not null check (status in ('behind', 'follow_up', 'in_progress', 'completed')),
  notes text,                       -- Mark's notes
  completed_at timestamptz,
  completed_by uuid,
  completed_by_name text,
  updated_at timestamptz,
  updated_by uuid,
  seed_key text unique,             -- keeps re-runs from adding a conversation twice
  source text not null default 'mailboxes-2026-12-02',
  created_at timestamptz not null default now()
);
create index if not exists sales_chain_conversations_chain_idx on public.sales_chain_conversations (chain_id, email_date desc);

alter table public.sales_chain_conversations enable row level security;
drop policy if exists sales_chain_conversations_read on public.sales_chain_conversations;
create policy sales_chain_conversations_read on public.sales_chain_conversations
  for select using (public.has_section(auth.uid(), 'sales_dashboard'));
drop policy if exists sales_chain_conversations_update on public.sales_chain_conversations;
create policy sales_chain_conversations_update on public.sales_chain_conversations
  for update using (public.has_section(auth.uid(), 'sales_dashboard'))
  with check (public.has_section(auth.uid(), 'sales_dashboard'));
revoke all on public.sales_chain_conversations from anon;
revoke all on public.sales_chain_conversations from authenticated;
grant select on public.sales_chain_conversations to authenticated;
grant update (notes, status, completed_at, completed_by, completed_by_name, updated_at, updated_by)
  on public.sales_chain_conversations to authenticated;
grant select, insert, update, delete on public.sales_chain_conversations to service_role;

comment on table public.sales_chain_conversations is
  'Chain Conversations on the Chains Dashboard: conversations with each classified chain from Adam''s and Ryan''s mailboxes (pulled 2026-12-02) — date, who, subject, what happened, what is still to do, status (behind / follow_up = needs follow-up / in_progress / completed), and the sales manager''s notes. Use for "what is behind with chains", "what do I need to follow up on with Raley''s", "what did we last talk to Safeway about".';

with v(chain, d, mailbox, people, subject, what_happened, still_to_do, status) as (values
  ('Albertson''s', '2026-11-18', 'Ryan', 'Patricia Wilson (Albertsons) → all beer suppliers', 'APP ITEM Module! Albertsons Partner Portal', 'Mass reminder: new items have to be set up in the Albertsons Partner Portal (APP). Patricia only approves an item after she gets a real sample. No sign anyone set up an item or sent a sample.', 'If we have a Spring 2027 item for Albertsons/Vons: set it up in APP, tell Patricia, and send her a sample.', 'behind'),
  ('Albertson''s', '2026-11-17', 'Ryan', 'Patricia Wilson (Albertsons) → all beer suppliers', '2027 Spring AVP SoCal Beer NEW and EXPAND Items UPDATED', 'Mass email with the updated list of new and expanding beer items for the Spring 2027 SoCal reset (spreadsheet attached). No sign anyone checked it — it came in after Ryan left.', 'Check the list for any Full Circle items.', 'behind'),
  ('Albertson''s', '2026-11-17', 'Ryan', 'Patricia Wilson (Albertsons) → all beer suppliers', 'Fall 2026 Assortment file', 'Mass email with the final Fall 2026 set list. Suppliers should tell her right away if an item in the set doesn''t scan, and not send stores items that aren''t in the set.', 'Nothing to do.', 'completed'),
  ('Buffalo Wild Wings', '2025-10-06', 'Adam', 'Adam → Patrick Houston (FCB), about Jeff Ward (BWW local buyer)', 'Full Circle, New May Menu from BWW AW3', 'Adam pitched a Full Circle or Sonoma Cider handle for the local stores. In June 2025 Jeff said he''s keeping handles on longer and would reach back out when he makes changes. In Oct 2025 Adam asked Patrick to nudge Jeff. No later email with Jeff.', 'Follow up with Jeff Ward for the next handle change.', 'behind'),
  ('Buffalo Wild Wings', '2025-06-13', 'Adam', 'Adam → Will Fruchtl (BWW regional), cc Art', 'Exploring Regional Market Opportunities for Full Circle Brewing', 'Adam asked Will several times (Oct 2024 – Jun 2025) to get Full Circle back into rotation, last for the mid-July 2025 menu set. No reply from Will found.', 'Get a call with Will about the menu set.', 'behind'),
  ('Buffalo Wild Wings', '2025-01-07', 'Adam', 'Adam and Ryan → Stephanie Campanile (BWW district)', 'Full Circle Brewing Beer Placement', 'Ryan and Adam followed up on setting up a handle in Stephanie''s 7 stores (Pitchfork, Captain Hazy, Big Daddy) and what marketing support she wanted. No reply from Stephanie found.', 'Get the timeline for handles in her 7 stores.', 'behind'),
  ('Disney', '2026-09-08', 'Ryan', 'Ryan → Johnson Thomas (Disney), cc Art', 'Full Circle Brewing RE: Black History Month', 'Ryan pitched a Black History Month story (Black-owned brewery using upcycled Central Valley fruit) on 8/28, then followed up asking for the BHM sprint timing and offered to drop off samples at the park on 9/21. No reply from Disney found.', 'Get the Black History Month timing and drop off samples 9/21.', 'behind'),
  ('Disney', '2026-09-01', 'Ryan', 'Adam, Ryan, Art → Zach Masongsong and Johnson Thomas (Disney)', 'New Full Circle Contact - Ryan Morrison', 'Adam introduced Ryan (8/25). Ryan introduced himself (8/31). Art asked both Zach and Johnson to connect on Black History Month timing so we don''t miss the window again. No reply found.', 'Disney to reply about BHM timing.', 'follow_up'),
  ('Disney', '2026-06-04', 'Adam', 'Shanelle Robinson (FCB) → Zach Masongsong (Disney), cc Adam', 'Juneteenth Beer Supply for Disney', 'Shanelle set up a call with Art and Adam about stocking Full Circle for Juneteenth. Zach asked to move it to 2:30; Shanelle then asked if he could still make it. No email shows whether the call happened.', 'Juneteenth call with Art and Adam.', 'follow_up'),
  ('Kroger', '2026-11-20', 'Adam', 'Kroger Beer Planogram Support (Mike Davis) → all beer suppliers', 'Kroger Beer Spring 2027 Preliminary Adds', 'Mass email with the preliminary store-level adds for the Spring 2027 reset. Final facing grids and reset schedule to follow. Came in to Adam''s mailbox after he left — no sign anyone opened it.', 'Check the adds file for Full Circle items.', 'behind'),
  ('Kroger', '2026-08-13', 'Ryan', 'Ryan → Kroger Beer Planogram Support, cc Art', 'Full Circle Brewing Kroger Spring 2027 New Item Submission Forms', 'Ryan sent Full Circle''s Spring 2027 new item submission (presentation + assortment template). Preliminary adds went out 11/20 — check them for our items.', 'Kroger decides on our Spring 2027 items.', 'in_progress'),
  ('Kroger', '2026-08-04', 'Adam', 'Kroger Beer Planogram Support (Mike Davis) → all beer suppliers', 'REVISED Kroger Beer Spring 2027 request for New Item Submission', 'Kroger sent revised Spring 2027 new item forms (Alabama stores were left off the first ones). Ryan sent it 8/13.', 'Nothing — done.', 'completed'),
  ('Lazy Dog', '2026-10-21', 'Ryan', 'Eric Odom and Evelyn Stanga (Lazy Dog) ↔ Ryan, Art, Chad, Shanelle', 'New Full Circle Contact - Ryan Morrison', 'Full Circle is confirmed for the Lazy Dog Beer Club Q3 2027 release. Eric asked for two times for a 45-minute kickoff call (10/26–10/28). Kickoff happened — FCB is now picking the beer (Czech lager is the first choice).', 'Nothing — done.', 'completed'),
  ('Lazy Dog', '2026-08-24', 'Adam', 'Evelyn Stanga (Lazy Dog) → Adam', 'Beer Club', 'Evelyn asked if Full Circle wanted to do the beer club again. We''re in the Q3 2027 release.', 'Nothing — done.', 'completed'),
  ('Lazy Dog', '2025-07-16', 'Adam', 'Kenney Talamantez (Lazy Dog Fresno) ↔ Adam', 'Full Circle Beer Dinner', 'Kenney went with another brewery for the August 2025 menu. He said he''d loop us in on the next changeover and on beer dinners. No later email from Kenney.', 'Kenney to reach out for the next menu change / beer dinner.', 'follow_up'),
  ('Raley''s', '2026-09-10', 'Ryan', 'Ryan ↔ Thomas Jones (Raley''s)', 'Full Circle Brewing: New Distrubutor', 'Ryan asked how to move Raley''s stores in the old Saccani counties (Solano, Yolo, Sacramento, El Dorado, Placer, Nevada, Yuba, Sierra, Butte, Sutter) to Mussetter. Tom said to fill out the attached NIF and send it back, and sent the Spring assortment grid. No reply to Tom found — Raley''s stores in that area may still not be set up with Mussetter.', 'Fill out the NIF and send it back to Tom.', 'behind'),
  ('Raley''s', '2026-09-09', 'Ryan', 'Ryan → Clarice Flores and Thomas Jones (Raley''s)', 'Submission Calendar Request', 'Ryan asked for Raley''s submission calendar and to be made our main contact. No reply found.', 'Raley''s to send the calendar.', 'follow_up'),
  ('Raley''s', '2026-08-25', 'Ryan', 'Adam → Clarice and Thomas (Raley''s)', 'New Full Circle Contact - Ryan Morrison', 'Adam introduced Ryan as the new chain contact.', 'Nothing to do.', 'completed'),
  ('Safeway', '2026-10-08', 'Ryan', 'Mike Pinney (Safeway) → all beer suppliers', 'Spring 2027 New Item Submissions Received- Please Don''t Reply', 'Safeway confirmed they got the Spring 2027 submissions and are reviewing them. They''ll reach out if they need more. Nothing since 10/8.', 'Safeway decides on our Spring 2027 items.', 'in_progress'),
  ('Safeway', '2026-10-07', 'Ryan', 'Mike Pinney (Safeway) → suppliers; Ryan → Steve Bruce', 'Fall 2026 Auth Grid & Reset Schedule', 'Safeway sent the NorCal Fall 2026 reset schedule and store-by-store authorization grid (resets from 9/10). Ryan forwarded it to Steve on 9/9 and again 10/7. No email shows it was checked.', 'Steve to check our items are set in the Safeway stores.', 'follow_up'),
  ('Safeway', '2026-10-05', 'Ryan', 'Ryan → Mike Pinney, Bob Riley, Sarah Gudbrandsen, cc Art', 'Spring 2027 New Item Form', 'Ryan sent Full Circle''s Spring 2027 new item form and our Safeway deck. (The H2 2026 planning disk was also handled — Pinney replied on it 8/18.) Sent 10/5, Safeway confirmed 10/8.', 'Nothing — done.', 'completed'),
  ('Target', '2026-10-12', 'Adam', 'Reilly Sullivan (Target) → all partners', 'Target October 26 Revision Execution', 'Mass email: the October set happened 10/11 and must be 100% done by 10/18; items not set may be removed later.', 'Nothing to do.', 'completed'),
  ('Target', '2026-10-05', 'Adam', 'Reilly Sullivan (Target) → all partners', 'Target October Revision 10/11 Reminders', 'Mass reminder a week before the October set.', 'Nothing to do.', 'completed'),
  ('Target', '2026-10-03', 'Adam', 'Thomas Leung (Target) → all partners', 'Target - CoPro File Posted', 'Mass email: the November/December promo (CoPro) file was posted on Target''s supplier site.', 'Nothing to do.', 'completed'),
  ('Walmart', '2026-10-28', 'Adam', 'Walmart Beer Team → all suppliers', 'Spring 2027 Reset Supplier Availability Confirmation', 'Walmart''s Spring 2027 reset is April 19, 2027. Suppliers have to confirm availability for placements, sent in waves from Nov 20 to mid-December. Came in to Adam''s mailbox after he left — no sign it was answered.', 'Confirm availability if we have Spring 2027 placements.', 'behind'),
  ('Walmart', '2026-09-25', 'Adam', 'Walmart Beer Team → all suppliers', 'Walmart Beer Team - Merchandising Announcement', 'Walmart named new beer merchants: Annie Secker (Craft Beer), Chandler Webb, Colton Root.', 'Nothing to do.', 'completed'),
  ('Walmart', '2026-06-19', 'Adam', 'Walmart Beer Team → Art, Chad, Chris, Adam; Art → Adam', 'Walmart 2027 Spring Line Review Form - FULL CIRCLE BREWING CO', 'Walmart asked for our Spring 2027 line review form. Art sent Adam a filled-in spreadsheet the same day. No email shows it went back to Walmart.', 'Send the line review form to Walmart.', 'follow_up'),
  ('Costco', '2026-08-25', 'Adam', 'Adam → Marisol Cervantes, Andrew Wheat, Crystal Vizuet (Costco)', 'New Full Circle Contact - Ryan Morrison', 'Adam introduced Ryan as the new chain contact. No reply found.', 'Nothing to do.', 'completed'),
  ('Costco', '2026-02-02', 'Adam', 'Adam ↔ Marisol Cervantes (Costco)', 'Black History Month 2026', 'Adam proposed a Black History Month promo with road shows (Central Valley and some Bay Area stores). Marisol said she''d talk to Crystal. Adam followed up 1/14 and 2/2. No answer from Costco found.', 'Costco to come back on BHM / Q1 beer.', 'follow_up'),
  ('Costco', '2025-10-01', 'Adam', 'Joshua Duff (Costco) → Adam, Art', 'Invitation: Full Circle Beverage - Adam & Arthur', 'Costco set a meeting with Adam and Art for 10/21/2025. No email shows what came of it.', 'Meeting 10/21/2025.', 'follow_up'),
  ('Food 4 Less', '2026-08-25', 'Adam', 'Adam → Doug Gong (Food 4 Less)', 'New Full Circle Contact - Ryan Morrison', 'Adam introduced Ryan as the new chain contact. No reply found.', 'Nothing to do.', 'completed'),
  ('Food 4 Less', '2025-09-23', 'Adam', 'Adam → Doug Gong', 'Full Circle Brewing Test Stores, are we still a go?', 'Adam asked if we were still on for test stores with our 19.2oz cans, as planned in person. No reply found.', 'Doug to confirm the test stores.', 'follow_up'),
  ('Food 4 Less', '2025-09-04', 'Adam', 'Adam → Doug Gong', 'Full Circle Brewing Item Activation, are we still a go?', 'Same ask: launch some 19.2oz cans in a few test stores. No reply found.', 'Doug to confirm.', 'follow_up'),
  ('Save Mart', '2026-11-17', 'Adam', 'Brian Holder (Save Mart) → Adam, cc Art, Ryan', 'Beer Grid 2027 Q1 UPDATE - Full Circle', 'Save Mart asked for our 2027 cost grid (costs by week for all of 2027), due 11/13. Brian followed up 11/17 asking when it''s coming. Grid was filled out 12/1 but not sent yet.', 'Send the 2027 cost grid to Brian.', 'behind'),
  ('Save Mart', '2026-09-30', 'Ryan', 'Ryan ↔ Brian Holder and Mariah Ainsworth (Save Mart)', 'Spring Submissions Info', 'Frank Chandler no longer works there; Mariah Ainsworth is the beer category manager. She asked for our portfolio for the Spring 2027 review; Ryan sent it 9/30 (we have no items in the Save Mart set). No reply found since 9/30.', 'Save Mart decides on Spring 2027.', 'follow_up'),
  ('Save Mart', '2026-08-26', 'Ryan', 'Ryan → Brian Holder and Frank Chandler', 'Full Circle Brewing New Contact', 'Ryan introduced himself and pointed out we''ve had no placements in the last few resets. Led to the portfolio sent 9/30.', 'Nothing — done.', 'completed'),
  ('Sprouts', '2026-09-16', 'Ryan', 'Ryan → Hunter LaRavia (Sprouts)', 'Release Calandar', 'Ryan asked when the next item submission round is, pitched Lime Thirty Lager and Sonoma Cider. Only an auto-reply came back. No real reply found.', 'Hunter to send the submission timing.', 'follow_up'),
  ('Sprouts', '2026-09-09', 'Ryan', 'Ryan → Hunter LaRavia and Karen Martinez', 'Submission Calendar Request', 'Ryan asked for the submission calendar. Karen''s email bounced — she''s no longer at Sprouts. Karen is still listed as a contact here.', 'Get a reply, and replace Karen as a contact.', 'behind'),
  ('Sprouts', '2025-12-18', 'Adam', 'Karen Martinez (Sprouts) → suppliers', 'January 2026 Display Planner', 'Mass email with the January 2026 display planner.', 'Nothing to do.', 'completed'),
  ('Trader Joe''s', '2026-10-02', 'Ryan', 'Ryan → Abigail Coronel (Trader Joe''s)', 'Full Circle Brewing Introduction', 'Adam had missed a call from Trader Joe''s, so Ryan reached out, pitched Sonoma Cider and Lime Thirty Lager, and asked for a call. A follow-up on 10/6 was started but never sent. No reply found; the 10/6 follow-up is still a draft.', 'Get a call with Abigail.', 'behind'),
  ('Trader Joe''s', '2026-09-09', 'Ryan', 'Ryan → Abigail Coronel and James Zichterman', 'Submission Calendar Request', 'Ryan asked for the submission calendar and to be made our main contact. No reply found.', 'Trader Joe''s to reply.', 'follow_up'),
  ('Trader Joe''s', '2026-08-25', 'Adam', 'Adam → Abigail Coronel', 'New Full Circle Contact - Ryan Morrison', 'Adam introduced Ryan as the new chain contact.', 'Nothing to do.', 'completed'),
  ('Whole Foods', '2026-08-25', 'Adam', 'Adam → Justin Ray, Dan Barrera, Samantha Fletcher (Whole Foods)', 'New Full Circle Contact - Ryan Morrison', 'Adam introduced Ryan as the new chain contact. No reply found.', 'Nothing to do.', 'completed'),
  ('Whole Foods', '2026-08-05', 'Adam', 'Whole Foods (Jade Burnham) → Adam', 'WFM Coldbox RD10 2026 Core List - FULL CIRCLE BREWING CO.', 'Our items are part of the October 2026 coldbox refresh. Any item showing "*unknown" distributor needs the right distributor sent in, and the list should go to our distributors. No email shows it was done.', 'Send distributor info and forward the list to our distributors.', 'follow_up'),
  ('Whole Foods', '2026-01-21', 'Adam', 'Whole Foods beer team → Adam', 'WFM COLDBOX RD4 2026 Final Core List - FULL CIRCLE BREWING CO.', 'Spring 2026 (April) core list. Distributors had to add our keep/add items to their cost files by 2/17 or the items would be cut. No email shows it was confirmed.', 'Confirm distributors added our items by 2/17.', 'follow_up'),
  ('Gus''s Community Market', '2026-02-12', 'Adam', 'Adam ↔ Jeremy Vacheresse (Gus''s), cc Art, Chad', 'Speakeasy Promotion', 'Adam offered a Speakeasy ad with a post-off. Jeremy passed. Adam said he''d send an update on a new product in a few months. No later email found.', 'Send Jeremy the new product update.', 'behind'),
  ('Gus''s Community Market', '2025-06-20', 'Adam', 'Adam ↔ Jeremy Vacheresse (Gus''s)', 'Great to Meet You Today! Speakeasy Ales and Lagers', 'Big Daddy 6-pack 12oz went on sale at Gus''s for July 2025 at $12.99 with our post-off from 7/1; buyers ordered it with their Matagrano order. Jeremy confirmed the buyers would order it.', 'Nothing — done.', 'completed'),
  ('Gus''s Community Market', '2025-06-19', 'Adam', 'Adam ↔ Alex Steinmetz (Gus''s store buyer)', 'Speakeasy Ales & Lagers, would love to connect!', 'Alex said to drop by with samples. Adam asked if he''d tried them and shared the July ad. No reply found.', 'Alex''s feedback on the samples.', 'follow_up'),
  ('Mollie Stone''s', '2026-09-16', 'Ryan', 'Ryan → Kiley Van Zant (Mollie Stone''s)', 'Submission Calendar Request', 'Ryan asked for the submission calendar (9/9) and followed up asking when the next item submission round is (9/16). No reply found.', 'Kiley to reply.', 'follow_up'),
  ('Mollie Stone''s', '2026-08-25', 'Ryan', 'Adam → Kiley Van Zant', 'New Full Circle Contact - Ryan Morrison', 'Adam introduced Ryan as the new chain contact.', 'Nothing to do.', 'completed'),
  ('Mollie Stone''s', '2024-06-24', 'Adam', 'Adam ↔ Mike Bisda (Matagrano)', 'Speakeasy & Full Circle Brewing', 'Long thread that got our items set up at Mollie Stone''s through Matagrano; beer was delivered 6/24/2024. Delivered 6/24/2024.', 'Nothing — done.', 'completed'),
  ('New Leaf Market', '2026-09-09', 'Ryan', 'Ryan ↔ Brian Taylor (New Leaf)', 'Submission Calendar Request', 'Brian said they have no calendar, resets are done for the year, and they work with Donaghy on resets. He asked for promos/post-offs with as much notice as possible. Note: we are no longer with Donaghy.', 'Give New Leaf early notice of any promos.', 'follow_up'),
  ('New Leaf Market', '2026-08-25', 'Adam', 'Adam → Brian Taylor', 'New Full Circle Contact - Ryan Morrison', 'Adam introduced Ryan; Brian replied "nice to meet you".', 'Nothing to do.', 'completed'),
  ('New Leaf Market', '2025-08-12', 'Adam', 'Adam ↔ Brian Taylor and Evan Miller (Good Food Holdings)', 'Full Circle Brewing Co. Re-Introduction', 'Adam got us set up again as a New Leaf vendor (insurance certificate and vendor form sent); their data team was finishing our profile. Evan said everything looked good on their end.', 'Nothing — done.', 'completed'),
  ('Nugget Markets', '2026-09-16', 'Ryan', 'Ryan → Chris Luoma (Nugget)', 'Submission Calendar Request', 'Ryan asked for the submission calendar (9/9) and followed up asking about the next submission round (9/16). No reply found.', 'Chris to reply.', 'follow_up'),
  ('Nugget Markets', '2026-08-25', 'Adam', 'Adam → Chris Luoma', 'New Full Circle Contact - Ryan Morrison', 'Adam introduced Ryan as the new chain contact.', 'Nothing to do.', 'completed'),
  ('Nugget Markets', '2025-10-08', 'Adam', 'Adam ↔ Chris Luoma', 'Can we grab a beer soon?', 'Adam was asked by Art to focus on getting back into Nugget. Chris said he had time for a meeting; Adam asked twice to get it on the books. No email shows the meeting happened.', 'Meet with Chris.', 'behind'),
  ('Oliver''s Market', '2026-09-29', 'Ryan', 'Ryan → Joshua Kirchhoff (Oliver''s), cc Steve Bruce', 'Full Circle Brewing/Sonoma Cider Introduction', 'Ryan pointed out we sold about 500 CEs of Full Circle, 410 of Sonoma Cider and 250 of Speakeasy into Oliver''s from 2020–2023, said we can deliver through The Localist, and asked for a meeting. Followed up 9/29. No reply found. (The Localist isn''t active yet.)', 'Get a meeting with Joshua.', 'behind'),
  ('Oliver''s Market', '2024-09-13', 'Adam', 'Adam → Joshua Kirchhoff', 'Largest Black Owned Brewery in the Nation - Can we connect?', 'Adam asked for a call, mainly about Sonoma Cider. No reply found.', 'Get a call.', 'behind'),
  ('BevMo', '2026-10-14', 'Ryan', 'Jodi Messa and Randy Ornstein (Gopuff) ↔ Art, Ryan', 'Oobli x Gopuff National Low-Sugar NFL Campaign & Retail Partnership', 'About Oobli (non-alcoholic), not beer. Art met with Gopuff 10/14; Jodi sent her and Randy''s addresses for samples. No email shows they were sent.', 'Ship Oobli samples to Jodi and Randy.', 'follow_up'),
  ('BevMo', '2026-09-29', 'Ryan', 'Ryan ↔ Jon Harrop (BevMo/Gopuff beer buyer)', 'Oobli x Gopuff! National Low-Sugar NFL Campaign & Retail Partnership', 'Ryan pitched Oobli to Jon. Jon said non-alcoholic drinks go to Courtney Brandt, not him. Ryan emailed Courtney, which led to the 10/14 meeting.', 'Nothing — done.', 'completed'),
  ('BevMo', '2026-04-07', 'Adam', 'Adam ↔ Jon Harrop (BevMo/Gopuff)', 'Full Circle Peachy Vibes', 'Peachy Vibes was turned back on for the Saccani-area stores. Thomas Savage is no longer there. Last beer email with BevMo. Saccani has since closed — the stores need to move to Mussetter.', 'Nothing to do.', 'completed'),
  ('Grocery Outlet', '2026-09-01', 'Ryan', 'Ryan, Jason Mussetter ↔ Carol Yu (Grocery Outlet)', 'Grocery Outlet', 'Jason confirmed Mussetter will distribute Full Circle and Speakeasy to Grocery Outlet in the old Saccani area. Carol said only Captain Save a Hop and Peachy Vibes are approved. Mussetter is set up; 10 Grocery Outlets in the area are buying again.', 'Nothing — done.', 'completed'),
  ('Grocery Outlet', '2026-08-27', 'Ryan', 'Ryan ↔ Carol Yu', 'New Full Circle Contact - Ryan Morrison', 'Carol sent the list of our authorized items. Ryan asked to switch the Saccani stores to Mussetter; Carol asked Mussetter for their item numbers and costs. Handled in the 9/1 email.', 'Nothing — done.', 'completed'),
  ('Grocery Outlet', '2026-01-14', 'Adam', 'Adam ↔ Carol Yu', 'Special Discount Offering', '500 cases of Captain at $28 delivered, terms net 10/14.', 'Nothing to do.', 'completed'),
  ('Total Wine', '2026-10-15', 'Ryan', 'Ryan ↔ Patrick O''Meallie (Total Wine)', 'Full Circle Brewing New Items', 'Ryan asked how to submit Lime Thirty Lager and The Hatchet cider. Patrick said to submit on Total Wine''s website and let him know when approved so he can finish setup. No reply to Patrick found, and no Hatchet submission found.', 'Tell Patrick Lime Thirty was approved, and submit The Hatchet.', 'behind'),
  ('Total Wine', '2026-10-12', 'Ryan', 'Total Wine (website) → Ryan', 'Total Wine & More', 'Lime Thirty Lager was accepted by Total Wine (item code 2126289863), but no stores were listed yet. No follow-up found.', 'Work with Patrick to get stores on Lime Thirty.', 'behind'),
  ('Total Wine', '2026-04-07', 'Adam', 'Adam → Nader Tayeh and Patrick O''Meallie (Total Wine)', 'Full Circle Brewing Peachy Vibes', 'Peachy Vibes was showing as inactive for the Saccani-area Total Wine stores. No reply found.', 'Total Wine to turn Peachy back on.', 'follow_up')
)
insert into public.sales_chain_conversations (chain_id, email_date, mailbox, people, subject, what_happened, still_to_do, status, seed_key)
select c.id, v.d::date, v.mailbox, v.people, v.subject, v.what_happened, v.still_to_do, v.status,
       md5(lower(v.chain) || '|' || v.d || '|' || v.subject)
from v join public.sales_chain_class c on lower(c.chain) = lower(v.chain)
on conflict (seed_key) do nothing;

-- Check: conversations per status (should total 68)
select status, count(*) from public.sales_chain_conversations group by status order by status;
