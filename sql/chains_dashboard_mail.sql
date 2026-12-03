-- Chains Dashboard → Chain Conversations: live mailboxes (added 2026-12-03, per Chad).
--   "Forward email" button: "if he clicks it, the latest email will be
--   forwarded to him" (live, "incase there are new emails") — needs no table.
--   New-email alerts: "we also need a notification if there is a new email to
--   the chains thread" — once an hour the site reads Adam's and Ryan's mailboxes
--   (read-only) for new emails to/from each chain; the conversation gets a
--   "New email" tag and the Chains Dashboard sidebar link a red number, per
--   person, until that person has seen the card.
-- Code: lib/email/chainMailboxes.ts (run from the 5-minute email worker,
-- opens the mailboxes once an hour). Needs ADAM_GMAIL_APP_PASSWORD and
-- RYAN_GMAIL_APP_PASSWORD in Vercel.
-- Run in Supabase SQL Editor BEFORE pushing the code. Safe to run more than once.

-- Newest email that came in after the 12/2 pull.
alter table public.sales_chain_conversations add column if not exists new_email_at timestamptz;
alter table public.sales_chain_conversations add column if not exists new_email_from text;
alter table public.sales_chain_conversations add column if not exists new_email_subject text;

-- Every new chain email the check found (so nothing is counted twice).
create table if not exists public.sales_chain_conversation_emails (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.sales_chain_conversations(id) on delete cascade,
  mailbox text not null,
  message_id text not null unique,
  email_date timestamptz not null,
  from_text text,
  subject text,
  snippet text,
  created_at timestamptz not null default now()
);
create index if not exists sales_chain_conversation_emails_conv_idx on public.sales_chain_conversation_emails (conversation_id, email_date desc);
alter table public.sales_chain_conversation_emails enable row level security;
drop policy if exists sales_chain_conversation_emails_read on public.sales_chain_conversation_emails;
create policy sales_chain_conversation_emails_read on public.sales_chain_conversation_emails
  for select using (public.has_section(auth.uid(), 'sales_dashboard'));
revoke all on public.sales_chain_conversation_emails from anon, authenticated;
grant select on public.sales_chain_conversation_emails to authenticated;
grant select, insert, update, delete on public.sales_chain_conversation_emails to service_role;
comment on table public.sales_chain_conversation_emails is
  'New emails to/from a classified chain found in Adam''s or Ryan''s mailbox after 2026-12-02 (hourly check), each tied to a Chain Conversation: date, from, subject, first lines. Use for "did Kroger email us back", "any new emails from the chains".';

-- When each mailbox was last checked (one row per mailbox).
create table if not exists public.sales_chain_mail_state (
  mailbox text primary key,
  last_checked_at timestamptz,
  last_error text
);
alter table public.sales_chain_mail_state enable row level security;
revoke all on public.sales_chain_mail_state from anon, authenticated;
grant select, insert, update, delete on public.sales_chain_mail_state to service_role;
-- First check looks back to the 12/2 pull, so nothing since then is missed.
insert into public.sales_chain_mail_state (mailbox, last_checked_at) values ('Adam', '2026-12-02'), ('Ryan', '2026-12-02')
on conflict (mailbox) do nothing;
comment on table public.sales_chain_mail_state is '[hidden] When the Chains Dashboard last read Adam''s / Ryan''s mailbox.';

-- Who has seen which conversation's new email (the tag/red number clear per person).
create table if not exists public.sales_chain_conversation_seen (
  user_id uuid not null default auth.uid(),
  conversation_id uuid not null references public.sales_chain_conversations(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (user_id, conversation_id)
);
alter table public.sales_chain_conversation_seen enable row level security;
drop policy if exists sales_chain_conversation_seen_own on public.sales_chain_conversation_seen;
create policy sales_chain_conversation_seen_own on public.sales_chain_conversation_seen
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.sales_chain_conversation_seen from anon, authenticated;
grant select, insert, update on public.sales_chain_conversation_seen to authenticated;
grant select, insert, update, delete on public.sales_chain_conversation_seen to service_role;
comment on table public.sales_chain_conversation_seen is '[hidden] When each person last saw a Chain Conversation (clears its New email tag for them).';

-- Red number on the Chains Dashboard sidebar link: conversations with a new
-- email this person hasn't seen yet.
create or replace function public.chains_new_email_count()
returns integer
language sql
stable
security invoker
set search_path = public
as $$
  select count(*)::int
  from public.sales_chain_conversations c
  left join public.sales_chain_conversation_seen s on s.conversation_id = c.id and s.user_id = auth.uid()
  where c.new_email_at is not null
    and (s.seen_at is null or s.seen_at < c.new_email_at)
    and public.has_section(auth.uid(), 'sales_dashboard');
$$;
grant execute on function public.chains_new_email_count() to authenticated;
comment on function public.chains_new_email_count() is '[needs:sales_dashboard] How many Chain Conversations have a new email the signed-in person has not seen.';

-- Check: both mailboxes listed
select mailbox, last_checked_at from public.sales_chain_mail_state order by mailbox;
