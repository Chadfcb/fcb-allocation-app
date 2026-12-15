import { authServerMetadata, siteOrigin } from "@/lib/mcp/oauth";

// Claude connector (2026-12-15): the sign-in addresses Claude uses
// (register, Allow page, token). See lib/mcp/oauth.ts.
export async function GET(req: Request) {
  return Response.json(authServerMetadata(siteOrigin(req)), {
    headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" },
  });
}
