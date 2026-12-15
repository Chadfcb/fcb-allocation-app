import { protectedResourceMetadata, siteOrigin } from "@/lib/mcp/oauth";

// Claude connector (2026-12-15): tells Claude where to sign in for /api/mcp.
// Covers /.well-known/oauth-protected-resource and
// /.well-known/oauth-protected-resource/api/mcp. See lib/mcp/oauth.ts.
export async function GET(req: Request) {
  return Response.json(protectedResourceMetadata(siteOrigin(req)), {
    headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" },
  });
}
