import { createAdminClient } from "@/lib/supabase/admin";
import { isAllowedRedirectUri, oauthError, randomToken, sha256 } from "@/lib/mcp/oauth";

// Claude connector (2026-12-15): Claude registers itself here before the
// first sign-in (OAuth dynamic client registration). Only Claude's own
// callback addresses are accepted. See lib/mcp/oauth.ts.
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return oauthError("invalid_client_metadata", "The request body must be JSON.");
  }

  const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!redirectUris.length) {
    return oauthError("invalid_redirect_uri", "redirect_uris is required.");
  }
  const bad = redirectUris.filter((u) => !isAllowedRedirectUri(u));
  if (bad.length) {
    return oauthError("invalid_redirect_uri", `Only Claude can connect to FCB-Data. Not allowed: ${bad.join(", ")}`);
  }

  const requested = typeof body.token_endpoint_auth_method === "string" ? body.token_endpoint_auth_method : "none";
  const authMethod = ["client_secret_post", "client_secret_basic"].includes(requested) ? requested : "none";
  const clientId = `claude_${randomToken(16)}`;
  const clientSecret = authMethod === "none" ? null : randomToken(32);
  const clientName = typeof body.client_name === "string" ? body.client_name.slice(0, 200) : "Claude";

  const admin = createAdminClient();
  const { error } = await admin.from("mcp_oauth_clients").insert({
    client_id: clientId,
    client_secret_hash: clientSecret ? sha256(clientSecret) : null,
    client_name: clientName,
    redirect_uris: redirectUris,
    token_endpoint_auth_method: authMethod,
  });
  if (error) return oauthError("server_error", `Couldn't register: ${error.message}`, 500);

  return Response.json(
    {
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: authMethod,
    },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
