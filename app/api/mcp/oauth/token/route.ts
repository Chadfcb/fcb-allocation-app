import { createAdminClient } from "@/lib/supabase/admin";
import {
  cleanupExpired,
  getClient,
  issueTokens,
  oauthError,
  sha256,
  verifyPkce,
  type OAuthClient,
} from "@/lib/mcp/oauth";

// Claude connector (2026-12-15): Claude trades the one-time sign-in code
// for tokens here, and later trades its refresh token for fresh ones.
// See lib/mcp/oauth.ts.

// Reads the form (or JSON) body Claude sends.
async function readParams(req: Request): Promise<Record<string, string>> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const json = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(json).map(([k, v]) => [k, String(v ?? "")]));
  }
  const text = await req.text();
  return Object.fromEntries(new URLSearchParams(text));
}

// Who's asking: client id + secret from the body or a Basic header.
function clientCredentials(req: Request, p: Record<string, string>) {
  const auth = req.headers.get("authorization") ?? "";
  if (auth.toLowerCase().startsWith("basic ")) {
    const decoded = Buffer.from(auth.slice(6).trim(), "base64").toString("utf8");
    const i = decoded.indexOf(":");
    if (i > 0) {
      return {
        clientId: decodeURIComponent(decoded.slice(0, i)),
        clientSecret: decodeURIComponent(decoded.slice(i + 1)),
      };
    }
  }
  return { clientId: p.client_id ?? "", clientSecret: p.client_secret ?? "" };
}

function secretOk(client: OAuthClient, secret: string): boolean {
  // A client registered with a secret must send it; a public client (PKCE
  // only) needs none.
  if (!client.client_secret_hash) return true;
  return !!secret && sha256(secret) === client.client_secret_hash;
}

export async function POST(req: Request) {
  const p = await readParams(req);
  const { clientId, clientSecret } = clientCredentials(req, p);
  const client = await getClient(clientId);
  if (!client) return oauthError("invalid_client", "Unknown client.", 401);
  if (!secretOk(client, clientSecret)) return oauthError("invalid_client", "Client secret didn't match.", 401);

  const admin = createAdminClient();
  cleanupExpired().catch(() => {});

  if (p.grant_type === "authorization_code") {
    const code = p.code ?? "";
    const { data: row } = await admin
      .from("mcp_oauth_codes")
      .select("code_hash, client_id, user_id, redirect_uri, code_challenge, scope, expires_at, used_at")
      .eq("code_hash", sha256(code))
      .maybeSingle();
    if (!row || row.client_id !== client.client_id) return oauthError("invalid_grant", "That sign-in code isn't valid.");
    if (row.used_at) return oauthError("invalid_grant", "That sign-in code was already used.");
    if (new Date(row.expires_at).getTime() < Date.now()) return oauthError("invalid_grant", "That sign-in code expired.");
    if (p.redirect_uri && p.redirect_uri !== row.redirect_uri) return oauthError("invalid_grant", "redirect_uri didn't match.");
    if (!verifyPkce(p.code_verifier ?? "", row.code_challenge)) return oauthError("invalid_grant", "PKCE check failed.");

    // Use the code exactly once (only succeeds if nobody else just used it).
    const { data: claimed } = await admin
      .from("mcp_oauth_codes")
      .update({ used_at: new Date().toISOString() })
      .eq("code_hash", row.code_hash)
      .is("used_at", null)
      .select("code_hash");
    if (!claimed?.length) return oauthError("invalid_grant", "That sign-in code was already used.");

    try {
      const tokens = await issueTokens(client.client_id, row.user_id, row.scope);
      return Response.json(tokens, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return oauthError("server_error", err instanceof Error ? err.message : "Couldn't sign in.", 500);
    }
  }

  if (p.grant_type === "refresh_token") {
    const hash = sha256(p.refresh_token ?? "");
    const { data: row } = await admin
      .from("mcp_oauth_tokens")
      .select("token_hash, client_id, user_id, scope, expires_at, revoked_at")
      .eq("token_hash", hash)
      .eq("kind", "refresh")
      .maybeSingle();
    if (!row || row.client_id !== client.client_id || row.revoked_at || new Date(row.expires_at).getTime() < Date.now()) {
      return oauthError("invalid_grant", "That sign-in has expired — reconnect FCB-Data in Claude.");
    }
    // Still a real FCB-Data person?
    const { data: profile } = await admin.from("profiles").select("id").eq("id", row.user_id).maybeSingle();
    if (!profile) return oauthError("invalid_grant", "This FCB-Data account no longer exists.");

    // Swap the old refresh token for a new pair.
    const { data: revoked } = await admin
      .from("mcp_oauth_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("token_hash", hash)
      .is("revoked_at", null)
      .select("token_hash");
    if (!revoked?.length) return oauthError("invalid_grant", "That sign-in was already refreshed.");

    try {
      const tokens = await issueTokens(client.client_id, row.user_id, row.scope);
      return Response.json(tokens, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return oauthError("server_error", err instanceof Error ? err.message : "Couldn't refresh.", 500);
    }
  }

  return oauthError("unsupported_grant_type", "Only authorization_code and refresh_token are supported.");
}
