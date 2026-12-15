-- Claude connector for FCB-Data (added 2026-12-15).
--
-- Lets Claude (claude.ai, including Claude in Google Meet meetings) look
-- things up in FCB-Data AS the person who connected it. Chad: "i need claude
-- to have access to the fcb data app, so we can ask him questions in the
-- meeting about things in the app."
--
-- How it works: each person adds FCB-Data as a connector in Claude and signs
-- in once with their own FCB-Data login (the "Allow Claude" page,
-- /connect-claude). These three tables remember that sign-in. Claude's
-- lookups then run as that person, so they see exactly what their FCB-Data
-- account can see (Admin -> Users) and nothing more. Read-only.
--
-- Only the server touches these tables (service role). No signed-in user
-- can read or change them directly: RLS is on with no policies, and only
-- service_role gets grants. Secrets are stored as SHA-256 hashes, never as
-- the real values.
--
-- Safe to run more than once.

create table if not exists public.mcp_oauth_clients (
  client_id text primary key,
  client_secret_hash text,
  client_name text,
  redirect_uris text[] not null,
  token_endpoint_auth_method text not null default 'none',
  created_at timestamptz not null default now()
);

create table if not exists public.mcp_oauth_codes (
  code_hash text primary key,
  client_id text not null references public.mcp_oauth_clients (client_id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  redirect_uri text not null,
  code_challenge text not null,
  scope text,
  resource text,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.mcp_oauth_tokens (
  token_hash text primary key,
  kind text not null check (kind in ('access', 'refresh')),
  client_id text not null references public.mcp_oauth_clients (client_id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  scope text,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists mcp_oauth_tokens_user_idx on public.mcp_oauth_tokens (user_id);
create index if not exists mcp_oauth_codes_expires_idx on public.mcp_oauth_codes (expires_at);

alter table public.mcp_oauth_clients enable row level security;
alter table public.mcp_oauth_codes enable row level security;
alter table public.mcp_oauth_tokens enable row level security;

-- Server only. No authenticated / anon grants on purpose.
revoke all on public.mcp_oauth_clients from anon, authenticated;
revoke all on public.mcp_oauth_codes from anon, authenticated;
revoke all on public.mcp_oauth_tokens from anon, authenticated;
grant select, insert, update, delete on public.mcp_oauth_clients to service_role;
grant select, insert, update, delete on public.mcp_oauth_codes to service_role;
grant select, insert, update, delete on public.mcp_oauth_tokens to service_role;

comment on table public.mcp_oauth_clients is '[hidden] Claude connector plumbing: the Claude apps registered to sign in to FCB-Data.';
comment on table public.mcp_oauth_codes is '[hidden] Claude connector plumbing: one-time sign-in codes (expire in 10 minutes).';
comment on table public.mcp_oauth_tokens is '[hidden] Claude connector plumbing: sign-in tokens (stored hashed) for people who connected Claude to FCB-Data.';
