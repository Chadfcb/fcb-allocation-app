import crypto from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";

// ---------------------------------------------------------------------------
// Claude connector sign-in (added 2026-12-15) — the small OAuth server that
// lets a person connect Claude (claude.ai, Claude in meetings) to FCB-Data
// with their own FCB-Data login. Tables: sql/claude_connector.sql.
//
// The flow Claude follows (standard MCP / OAuth 2.1 with PKCE):
//   1. Claude calls /api/mcp with no sign-in -> 401 pointing it at
//      /.well-known/oauth-protected-resource.
//   2. Claude reads /.well-known/oauth-authorization-server, registers itself
//      at /api/mcp/oauth/register.
//   3. Claude opens /connect-claude in the person's browser; they sign in to
//      FCB-Data if needed and click Allow (/api/mcp/oauth/approve).
//   4. Claude trades the one-time code for tokens at /api/mcp/oauth/token.
//   5. Every /api/mcp call carries the access token; we look up whose it is
//      and run the lookup AS that person.
//
// Only Claude's own callback addresses are accepted, so a sign-in can never
// be sent anywhere else. Secrets are stored hashed.
// ---------------------------------------------------------------------------

export const ACCESS_TOKEN_TTL_S = 60 * 60; // 1 hour
export const REFRESH_TOKEN_TTL_S = 60 * 60 * 24 * 60; // 60 days
export const CODE_TTL_S = 10 * 60; // 10 minutes
export const MCP_SCOPE = "fcb-data.read";

// Claude's callback addresses (support.claude.com: claude.ai today, may move
// to claude.com). Nothing else is allowed.
const ALLOWED_REDIRECT_URIS = new Set([
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
]);

export function isAllowedRedirectUri(uri: string): boolean {
  return ALLOWED_REDIRECT_URIS.has(uri);
}

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

/** This site's public address (e.g. https://fcb-data.com), from the request. */
export function siteOrigin(req: Request): string {
  const url = new URL(req.url);
  const host = (req.headers.get("x-forwarded-host") ?? url.host).split(",")[0].trim();
  const proto = (req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "")).split(",")[0].trim();
  return `${proto}://${host}`;
}

export function mcpResourceUrl(origin: string): string {
  return `${origin}/api/mcp`;
}

export function authServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/connect-claude`,
    token_endpoint: `${origin}/api/mcp/oauth/token`,
    registration_endpoint: `${origin}/api/mcp/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: [MCP_SCOPE],
  };
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: mcpResourceUrl(origin),
    authorization_servers: [origin],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "FCB-Data",
  };
}

export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!verifier || !challenge) return false;
  const computed = crypto.createHash("sha256").update(verifier).digest("base64url");
  const a = Buffer.from(computed);
  const b = Buffer.from(challenge);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export interface OAuthClient {
  client_id: string;
  client_secret_hash: string | null;
  client_name: string | null;
  redirect_uris: string[];
  token_endpoint_auth_method: string;
}

export async function getClient(clientId: string): Promise<OAuthClient | null> {
  if (!clientId) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("mcp_oauth_clients")
    .select("client_id, client_secret_hash, client_name, redirect_uris, token_endpoint_auth_method")
    .eq("client_id", clientId)
    .maybeSingle();
  return (data as OAuthClient | null) ?? null;
}

/** A new access + refresh token pair for this person, stored hashed. */
export async function issueTokens(clientId: string, userId: string, scope: string | null) {
  const admin = createAdminClient();
  const accessToken = randomToken();
  const refreshToken = randomToken();
  const now = Date.now();
  const { error } = await admin.from("mcp_oauth_tokens").insert([
    {
      token_hash: sha256(accessToken),
      kind: "access",
      client_id: clientId,
      user_id: userId,
      scope,
      expires_at: new Date(now + ACCESS_TOKEN_TTL_S * 1000).toISOString(),
    },
    {
      token_hash: sha256(refreshToken),
      kind: "refresh",
      client_id: clientId,
      user_id: userId,
      scope,
      expires_at: new Date(now + REFRESH_TOKEN_TTL_S * 1000).toISOString(),
    },
  ]);
  if (error) throw new Error(`Couldn't save the sign-in: ${error.message}`);
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_S,
    refresh_token: refreshToken,
    scope: scope ?? MCP_SCOPE,
  };
}

/** Whose access token this is, or null if it's unknown, expired or revoked. */
export async function userIdForAccessToken(token: string): Promise<string | null> {
  if (!token) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("mcp_oauth_tokens")
    .select("user_id, expires_at, revoked_at, last_used_at")
    .eq("token_hash", sha256(token))
    .eq("kind", "access")
    .maybeSingle();
  if (!data || data.revoked_at || new Date(data.expires_at).getTime() < Date.now()) return null;
  // Note when it was last used (at most once a minute).
  const last = data.last_used_at ? new Date(data.last_used_at).getTime() : 0;
  if (Date.now() - last > 60_000) {
    await admin
      .from("mcp_oauth_tokens")
      .update({ last_used_at: new Date().toISOString() })
      .eq("token_hash", sha256(token));
  }
  return data.user_id as string;
}

/** Clears out expired codes and tokens (cheap; run now and then). */
export async function cleanupExpired(): Promise<void> {
  const admin = createAdminClient();
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  await admin.from("mcp_oauth_codes").delete().lt("expires_at", cutoff);
  await admin.from("mcp_oauth_tokens").delete().lt("expires_at", cutoff);
}

export interface AuthorizeParams {
  response_type: string;
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method: string;
  state: string;
  scope: string;
  resource: string;
}

export function readAuthorizeParams(get: (key: string) => string | null | undefined): AuthorizeParams {
  const v = (k: string) => String(get(k) ?? "");
  return {
    response_type: v("response_type"),
    client_id: v("client_id"),
    redirect_uri: v("redirect_uri"),
    code_challenge: v("code_challenge"),
    code_challenge_method: v("code_challenge_method"),
    state: v("state"),
    scope: v("scope"),
    resource: v("resource"),
  };
}

/**
 * Checks an "Allow Claude" request. Returns the client, or a plain-English
 * problem. Never redirects to an address we haven't checked.
 */
export async function checkAuthorizeParams(
  p: AuthorizeParams,
): Promise<{ client: OAuthClient; problem?: undefined } | { client?: undefined; problem: string }> {
  const client = await getClient(p.client_id);
  if (!client) return { problem: "This Claude connection request isn't recognized. Start again from Claude's connector settings." };
  if (!p.redirect_uri || !client.redirect_uris.includes(p.redirect_uri) || !isAllowedRedirectUri(p.redirect_uri)) {
    return { problem: "This request didn't come from Claude, so it was stopped." };
  }
  if (p.response_type !== "code") return { problem: "This request is missing a required setting (response_type)." };
  if (!p.code_challenge || p.code_challenge_method !== "S256") {
    return { problem: "This request is missing a required security check (PKCE)." };
  }
  return { client };
}

/** Where to send the browser back to Claude, with these values added. */
export function backToClaude(redirectUri: string, values: Record<string, string>): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(values)) if (v) url.searchParams.set(k, v);
  return url.toString();
}

/** Standard OAuth error response. */
export function oauthError(error: string, description: string, status = 400) {
  return Response.json(
    { error, error_description: description },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}
