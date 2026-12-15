import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  CODE_TTL_S,
  MCP_SCOPE,
  backToClaude,
  checkAuthorizeParams,
  randomToken,
  readAuthorizeParams,
  sha256,
  siteOrigin,
} from "@/lib/mcp/oauth";

// Claude connector (2026-12-15): the Allow / Cancel buttons on
// /connect-claude post here. Allow = a one-time code for the signed-in
// FCB-Data person, sent back to Claude. See lib/mcp/oauth.ts.
export async function POST(req: Request) {
  const origin = siteOrigin(req);
  // Only our own Allow page can post here.
  const from = req.headers.get("origin");
  if (from && from !== origin) {
    return new Response("This request didn't come from FCB-Data.", { status: 403 });
  }

  const form = await req.formData();
  const p = readAuthorizeParams((k) => form.get(k)?.toString());
  const checked = await checkAuthorizeParams(p);
  if (!checked.client) return new Response(checked.problem, { status: 400 });

  if (form.get("decision") !== "allow") {
    return Response.redirect(backToClaude(p.redirect_uri, { error: "access_denied", state: p.state }), 303);
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return new Response("You're not signed in to FCB-Data. Go back and try again.", { status: 401 });
  }

  const code = randomToken();
  const admin = createAdminClient();
  const { error } = await admin.from("mcp_oauth_codes").insert({
    code_hash: sha256(code),
    client_id: checked.client.client_id,
    user_id: user.id,
    redirect_uri: p.redirect_uri,
    code_challenge: p.code_challenge,
    scope: MCP_SCOPE,
    resource: p.resource || null,
    expires_at: new Date(Date.now() + CODE_TTL_S * 1000).toISOString(),
  });
  if (error) return new Response(`Couldn't finish connecting: ${error.message}`, { status: 500 });

  return Response.redirect(backToClaude(p.redirect_uri, { code, state: p.state }), 303);
}
