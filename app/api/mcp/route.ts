import crypto from "crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUserSections, type AnySectionKey } from "@/lib/permissions";
import type { Role } from "@/lib/types/db";
import { getErnieTools, runErnieTool } from "@/lib/ernie/tools";
import { buildErnieMaps } from "@/lib/ernie/dataMap";
import { createUserSession } from "@/lib/ernie/appSession";
import { closeBrowseSession } from "@/lib/ernie/browser";
import { siteOrigin, userIdForAccessToken } from "@/lib/mcp/oauth";

// ---------------------------------------------------------------------------
// Claude connector for FCB-Data (added 2026-12-15).
//
// Chad: "i need claude to have access to the fcb data app, so we can ask him
// questions in the meeting about things in the app." This is the address
// Claude (claude.ai, Claude in Google Meet meetings) calls to look things up.
//
// - Speaks MCP (Model Context Protocol) over plain HTTP + JSON, one request
//   at a time (no streaming, nothing kept between requests).
// - Every call carries a sign-in token from the "Allow Claude" page
//   (lib/mcp/oauth.ts). We look up whose token it is and run the lookup AS
//   that person — signed in through Supabase the same way Slack Ernie is
//   (lib/ernie/appSession.ts) — so the database applies their own access
//   (Admin -> Users). Nobody sees anything their account can't.
// - READ-ONLY. Only Ernie's look-up tools are offered (no tasks, calendar
//   changes, files, images or deletes), plus get_fcb_data_map. The same
//   per-section checks as Ernie apply (getErnieTools + runErnieTool's own
//   check).
// - Reuses Ernie's tools (lib/ernie/tools.ts) so answers match the app and
//   Ernie — nothing duplicated here.
// ---------------------------------------------------------------------------

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

// Ernie's look-up tools that Claude gets. Look-only, every one.
const MCP_TOOL_NAMES = new Set([
  "list_weeks",
  "get_inventory_and_allocations",
  "get_distributor_inventory",
  "get_build_orders",
  "get_distributors",
  "get_purchase_orders",
  "get_cashflow_dashboard",
  "get_events",
  "get_pricing_data",
  "get_pos_label_files",
  "get_users",
  "list_social_media_calendar_events",
  "list_chain_calendar_events",
  "get_tasks",
  "get_task_categories",
  "run_read_only_query",
  "open_app_page",
]);

const DATA_MAP_TOOL = {
  name: "get_fcb_data_map",
  description:
    "Start here. Lists every FCB-Data table, view and function this person can read (with a plain-English note on what each holds and which questions it answers), and every app page they can open. Use the exact names it gives with run_read_only_query and open_app_page.",
  inputSchema: { type: "object", properties: {} },
};

// Descriptions that need a Claude-specific wording (Ernie's mention his own
// browser steps and instructions, which don't exist here).
const DESCRIPTION_OVERRIDES: Record<string, string> = {
  open_app_page:
    "Open an FCB-Data page signed in as this person and read its text — exactly what they'd see, including numbers the page works out on screen (e.g. Inventory & Allocation's Packaging Inventory). Look-only. Takes a few seconds, so use it when the answer is on a page and no other tool returns it. Page paths come from get_fcb_data_map.",
};
const DESCRIPTION_NOTES: Record<string, string> = {
  run_read_only_query:
    "\n\nIn Claude: the live map of tables mentioned above comes from the get_fcb_data_map tool — call it first.",
};

const INSTRUCTIONS =
  "FCB-Data is Full Circle Brewing's internal company app: inventory & allocation, distributors and their inventory, build orders, purchase orders, tanks, sales & pricing, events, tasks and finance. " +
  "You are signed in as the person who connected this connector, and you see only what their FCB-Data account can see. Everything is look-only. " +
  "Call get_fcb_data_map first to see which tables and pages this person can use. Then use the specific tools, run_read_only_query for anything they don't cover, or open_app_page for numbers a page works out on screen. " +
  "If a lookup comes back empty, it often means this account doesn't have access — say so rather than saying it doesn't exist. Give exact figures from the results; never guess numbers.";

// ---- who's asking ---------------------------------------------------------

interface McpUser {
  userId: string;
  role: Role | undefined;
  isSuperAdmin: boolean;
  sections: AnySectionKey[];
  client: SupabaseClient;
}

const sessionCache = new Map<string, { accessToken: string; expiresAtMs: number }>();
const REUSE_MARGIN_MS = 5 * 60 * 1000;

async function userClient(userId: string): Promise<SupabaseClient> {
  let cached = sessionCache.get(userId);
  if (!cached || cached.expiresAtMs - REUSE_MARGIN_MS < Date.now()) {
    const fresh = await createUserSession(userId);
    cached = { accessToken: fresh.accessToken, expiresAtMs: fresh.expiresAtMs };
    sessionCache.set(userId, cached);
  }
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${cached.accessToken}` } },
  });
}

async function resolveUser(userId: string): Promise<McpUser | null> {
  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("id, role, is_super_admin")
    .eq("id", userId)
    .maybeSingle();
  if (!profile) return null;
  const isSuperAdmin = profile.is_super_admin === true;
  const sections = isSuperAdmin ? [] : await getUserSections(admin, profile.id);
  const client = await userClient(profile.id);
  return { userId: profile.id, role: profile.role as Role | undefined, isSuperAdmin, sections, client };
}

// ---- tools ----------------------------------------------------------------

function toolsFor(user: McpUser) {
  const ernie = getErnieTools(user.role, user.sections, user.isSuperAdmin)
    .filter((t) => MCP_TOOL_NAMES.has(t.name))
    .map((t) => ({
      name: t.name,
      description: DESCRIPTION_OVERRIDES[t.name] ?? `${t.description}${DESCRIPTION_NOTES[t.name] ?? ""}`,
      inputSchema: t.input_schema,
      annotations: { readOnlyHint: true },
    }));
  return [{ ...DATA_MAP_TOOL, annotations: { readOnlyHint: true } }, ...ernie];
}

const MAX_TEXT = 120_000;

function textContent(value: unknown) {
  let text = typeof value === "string" ? value : JSON.stringify(value, null, 1);
  if (text === undefined) text = "(no result)";
  if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}\n…(cut off — ask a narrower question for the rest)`;
  return { type: "text", text };
}

// Ernie's tools can hand back picture/document blocks; turn them into MCP's
// shapes (pictures kept, anything else described in words).
function toMcpContent(result: unknown) {
  const blocks = (result as { __contentBlocks?: unknown } | null)?.__contentBlocks;
  if (!Array.isArray(blocks)) return [textContent(result)];
  const out: unknown[] = [];
  for (const b of blocks as { type?: string; text?: string; source?: { data?: string; media_type?: string } }[]) {
    if (b?.type === "text") out.push({ type: "text", text: String(b.text ?? "") });
    else if (b?.type === "image" && b.source?.data) {
      out.push({ type: "image", data: b.source.data, mimeType: b.source.media_type ?? "image/jpeg" });
    } else out.push({ type: "text", text: "(a file was returned that can't be shown here)" });
  }
  return out.length ? out : [textContent(result)];
}

// open_app_page's result points at Ernie's browser follow-up steps, which
// Claude doesn't have — drop those bits.
function tidyPageResult(result: unknown): unknown {
  if (!result || typeof result !== "object") return result;
  const r = { ...(result as Record<string, unknown>) };
  delete r.elements;
  delete r.next_steps;
  if (r.page_text_note) r.page_text_note = "The page is long; only its first part is shown.";
  return r;
}

async function callTool(user: McpUser, name: string, args: Record<string, unknown>) {
  if (name === DATA_MAP_TOOL.name) {
    const map = await buildErnieMaps(user.client, user.role, user.sections, user.isSuperAdmin);
    return { content: [{ type: "text", text: map || "Nothing in FCB-Data is shared with this account yet." }] };
  }
  if (!MCP_TOOL_NAMES.has(name)) {
    return { content: [{ type: "text", text: `"${name}" isn't one of the FCB-Data tools.` }], isError: true };
  }

  const requestId = crypto.randomUUID();
  try {
    let result = await runErnieTool(
      user.client,
      name,
      args,
      user.role,
      user.sections,
      undefined,
      user.isSuperAdmin,
      user.userId,
      requestId,
    );
    if (name === "open_app_page") result = tidyPageResult(result);
    const isError = !!(result && typeof result === "object" && "error" in (result as object));
    return { content: toMcpContent(result), ...(isError ? { isError: true } : {}) };
  } catch (err) {
    return {
      content: [{ type: "text", text: err instanceof Error ? err.message : "That lookup failed." }],
      isError: true,
    };
  } finally {
    if (name === "open_app_page") await closeBrowseSession(requestId).catch(() => {});
  }
}

// ---- JSON-RPC -------------------------------------------------------------

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function rpcResult(id: RpcRequest["id"], result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}
function rpcError(id: RpcRequest["id"], code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

async function handle(msg: RpcRequest, user: McpUser): Promise<unknown | null> {
  const isNotification = msg.id === undefined || msg.id === null;
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return rpcResult(msg.id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "FCB-Data", title: "FCB-Data (Full Circle Brewing)", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(msg.id, {});
    case "tools/list":
      return rpcResult(msg.id, { tools: toolsFor(user) });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const args = (msg.params?.arguments as Record<string, unknown> | undefined) ?? {};
      return rpcResult(msg.id, await callTool(user, name, args));
    }
    case "resources/list":
      return rpcResult(msg.id, { resources: [] });
    case "prompts/list":
      return rpcResult(msg.id, { prompts: [] });
    default:
      if (isNotification) return null; // e.g. notifications/initialized
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

function unauthorized(req: Request, description: string) {
  const origin = siteOrigin(req);
  const metadata = `${origin}/.well-known/oauth-protected-resource/api/mcp`;
  return new Response(JSON.stringify({ error: "invalid_token", error_description: description }), {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      "WWW-Authenticate": `Bearer resource_metadata="${metadata}", error="invalid_token", error_description="${description}"`,
    },
  });
}

export async function POST(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const userId = token ? await userIdForAccessToken(token) : null;
  if (!userId) return unauthorized(req, token ? "Sign-in expired" : "Sign-in required");

  let user: McpUser | null;
  try {
    user = await resolveUser(userId);
  } catch (err) {
    console.error("[mcp] user-session", err instanceof Error ? err.message : String(err));
    return Response.json(rpcError(null, -32000, "Couldn't sign in to FCB-Data as this person right now."), {
      status: 500,
    });
  }
  if (!user) return unauthorized(req, "This FCB-Data account no longer exists");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json(rpcError(null, -32700, "Parse error"), { status: 400 });
  }

  const messages = (Array.isArray(body) ? body : [body]) as RpcRequest[];
  const replies = (await Promise.all(messages.map((m) => handle(m, user!)))).filter((r) => r !== null);

  // Only notifications: nothing to send back.
  if (!replies.length) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? replies : replies[0], {
    headers: { "Cache-Control": "no-store" },
  });
}

// No streaming channel — Claude only needs POST.
export async function GET() {
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}
export async function DELETE() {
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}
