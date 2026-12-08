import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { apiHasAccess } from "@/lib/access";
import { getErnieTools, buildErnieSystemPrompt, runErnieTool } from "@/lib/ernie/tools";
import { buildErnieMaps } from "@/lib/ernie/dataMap";
import { hasSection, getUserSections, ERNIE_SECTION } from "@/lib/permissions";
import { buildFileContentBlocks, captureCodeExecutionFile, logErnieToolExecution, type ErnieFileRow } from "@/lib/ernie/files";
import { closeBrowseSession, logBrowseStep } from "@/lib/ernie/browser";
import {
  withHistoryCacheBreakpoint,
  addWrapUpNote,
  isReplyOutOfTime,
  danglingServerToolUseIds,
  withoutDanglingServerToolUse,
  claimsFileDelivered,
  FILE_CLAIM_CORRECTION,
  FILE_CLAIM_FALLBACK_NOTE,
  fileCaptureFailedNote,
  sandboxOutputFiles,
  isSandboxServerToolName,
  sandboxCallSummary,
  limitHitNote,
} from "@/lib/ernie/replyBudget";
import { firstNameFor } from "@/lib/displayName";

// The live, shared chat room for one Ernie Project (see
// sql/ernie_project_chat.sql) — replaces the old setup where each person got
// their own private conversation with Ernie inside a Project. Everyone with
// access to the Project posts into, and reads from, the exact same
// ernie_project_messages thread; the client picks up new rows live via
// Supabase Realtime (see ErnieChatClient.tsx), not by polling this route.
//
// General (non-Project) Ernie chat is untouched — this route only ever
// touches ernie_project_messages, never ernie_conversations/ernie_messages.
//
// GET  ?projectId=<id>  — the room's message history (RLS already scopes
//                          this to Projects the caller actually has access
//                          to; a stale/foreign id just comes back empty).
// POST { projectId, message, fileIds? } — posts the caller's message, then
//                          runs a cheap, tool-free "should I reply?" check
//                          before doing anything else. Only if that comes
//                          back yes does this go on to run the full
//                          tool-use loop and post Ernie's reply.
//
//                          Streamed as Server-Sent Events specifically so
//                          the room can show "Ernie is thinking…" only once
//                          it's actually true — per Chad (2026-09-11): "lets
//                          have that not show there, unless he is asked
//                          something, or he is going to respond." A
//                          "will_reply" event fires the moment the decide
//                          step comes back yes (before the slower tool loop
//                          even starts); if the decide step says no, only a
//                          "done" event (ernieReplied: false) ever fires, so
//                          the room never shows a thinking indicator for
//                          ordinary back-and-forth Ernie has no reason to
//                          join. Ernie's own reply (if any) still shows up
//                          for everyone via the Realtime subscription on
//                          ernie_project_messages, same as before — this
//                          stream is purely a live status signal for
//                          whoever's tab sent the triggering message.

// Vercel kills a serverless function after its max duration — with no
// maxDuration set, that default is only 10 seconds on this app's Hobby
// plan. Reading a real PDF's full content (base64, now that it's actually
// sent to Anthropic instead of a placeholder — see the PDF-reread fix,
// 2026-09-11) can easily take longer than that on its own, before the
// tool-use loop even finishes, which is what a Gateway Timeout here means:
// Vercel killed the function mid-request, so anything that hadn't already
// been written to the database yet (specifically Ernie's own reply row —
// the one thing this route inserts only at the very end) was lost, even
// though the user's own message row (inserted immediately, at the top of
// this handler) was already saved and is not affected. 60s is the max
// Hobby allows; a heavier read (a large PDF plus several tool rounds) can
// still exceed even that — if it keeps happening, the real fix is
// upgrading past Hobby for a longer cap, or trimming MAX_TOOL_ROUNDS.
//
// Raised to 300s / 50 rounds on 2026-09-23, same as
// app/api/ernie/chat/route.ts (see the comments there): Vercel's Hobby
// limit with Fluid compute is 5 minutes, and Ernie's real limit is now
// time (lib/ernie/replyBudget.ts), with 50 rounds only as a runaway guard.
export const maxDuration = 300;

const ANTHROPIC_MODEL = "claude-sonnet-5";
const MAX_TOOL_ROUNDS = 50;
const MAX_HISTORY_MESSAGES = 40;

const WEB_SEARCH_TOOL = { type: "web_search_20250305", name: "web_search", max_uses: 5 };
const WEB_FETCH_TOOL = {
  type: "web_fetch_20260318",
  name: "web_fetch",
  max_uses: 8,
  citations: { enabled: true },
  max_content_tokens: 50000,
};
const CODE_EXECUTION_TOOL = { type: "code_execution_20260120", name: "code_execution" };

export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  // Ernie AI access required to read any Ernie data (2026-10-22, access lockdown).
  if (!(await apiHasAccess([ERNIE_SECTION]))) {
    return NextResponse.json(
      { error: "Ernie isn't available on your account — ask an admin to grant Ernie AI access from Users." },
      { status: 403 },
    );
  }

  const projectId = req.nextUrl.searchParams.get("projectId");
  if (!projectId) return NextResponse.json({ error: "projectId is required" }, { status: 400 });

  // RLS on ernie_project_messages already limits this to Projects the caller
  // has an access grant for (or is an admin) — a Project they can't see just
  // comes back with an empty list rather than an error.
  const { data, error } = await supabase
    .from("ernie_project_messages")
    .select("id, sender_id, sender_name, role, content, file_ids, created_at")
    .eq("project_id", projectId)
    .order("created_at", { ascending: true })
    .limit(500);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ messages: data ?? [] });
}

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_super_admin, full_name, email")
    .eq("id", user.id)
    .single();

  const role = profile?.role;
  const isSuperAdmin = profile?.is_super_admin === true;
  const sections = isSuperAdmin ? [] : await getUserSections(supabase, user.id);

  if (!hasSection(role, sections, ERNIE_SECTION)) {
    return NextResponse.json(
      { error: "Ernie isn't available on your account — ask an admin to grant Ernie AI access from Users." },
      { status: 403 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    projectId?: string;
    message?: string;
    fileIds?: string[];
  };
  const projectId = body.projectId;
  const messageText = body.message?.trim() ?? "";
  const fileIds = Array.isArray(body.fileIds)
    ? body.fileIds.filter((id): id is string => typeof id === "string" && id.length > 0)
    : [];

  if (!projectId) return NextResponse.json({ error: "projectId is required" }, { status: 400 });
  if (!messageText && fileIds.length === 0) {
    return NextResponse.json({ error: "No message provided" }, { status: 400 });
  }

  // Re-verify the Project itself (RLS-gated — never trust the client's say-so
  // alone) rather than just letting the insert policy silently reject it, so
  // a stale/foreign projectId gets a clear error instead of a mystery no-op.
  const { data: project } = await supabase
    .from("ernie_projects")
    .select("id, name, description")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) {
    return NextResponse.json(
      { error: "That Project isn't available on your account — ask an admin for access." },
      { status: 403 },
    );
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "Server is missing ANTHROPIC_API_KEY — add it in Vercel's Environment Variables and redeploy." },
      { status: 500 },
    );
  }

  // Never fall back to the bare email address — per Chad ("i didnt ask for
  // my email, i asked for our names"). This is the exact same fallback the
  // rest of the app already uses for a name (see lib/displayName.ts and its
  // matching use in TasksPageClient.tsx): a real full_name (set during
  // account setup) wins outright; an account that predates that flow, or
  // never had one filled in, falls back to a guessed first name from their
  // email instead of the address itself.
  const senderName =
    profile?.full_name?.trim() || firstNameFor({ full_name: profile?.full_name ?? null, email: profile?.email ?? "" });

  // Post the person's own message first — this is what makes it show up
  // live for everyone the instant it's inserted, before Ernie's turn (below)
  // even starts running.
  const { error: insertUserErr } = await supabase.from("ernie_project_messages").insert({
    project_id: projectId,
    sender_id: user.id,
    sender_name: senderName,
    role: "user",
    content: messageText,
    file_ids: fileIds,
  });
  if (insertUserErr) return NextResponse.json({ error: insertUserErr.message }, { status: 500 });

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      function send(event: Record<string, unknown>) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      }

      // One id for this entire HTTP request / tool-use loop — see the
      // matching comment in app/api/ernie/chat/route.ts for why this is
      // required for the propose-then-confirm write tools to work safely.
      const requestId = crypto.randomUUID();
      const replyStartedAt = Date.now();
      // Ernie's live data map + page map for this person (2026-10-16 —
      // lib/ernie/dataMap.ts). Built once per reply, before the tool loop.
      const ernieMaps = await buildErnieMaps(supabase, role, sections, isSuperAdmin).catch(() => null);

      try {
        // Recent room history for Ernie's context — capped so a long-running
        // Project's room doesn't grow this call unbounded. Each line is
        // labeled with the real sender's name so Ernie can actually follow
        // who said what, the way a person reading the room would.
        const { data: historyRows, error: historyErr } = await supabase
          .from("ernie_project_messages")
          .select("sender_name, role, content, file_ids, created_at")
          .eq("project_id", projectId)
          .order("created_at", { ascending: false })
          .limit(MAX_HISTORY_MESSAGES);
        if (historyErr) throw historyErr;

        const orderedHistory = [...(historyRows ?? [])].reverse();
        const transcript = orderedHistory
          .map((m) => {
            const fileCount = Array.isArray(m.file_ids) ? m.file_ids.length : 0;
            // Tag Ernie's own past replies with whether a file really came
            // with them (2026-10-02). Without this, a past fake "here's the
            // Word doc" sat in the transcript looking like a success, and
            // Ernie copied it on the next request instead of building one.
            const fileTag =
              m.role === "ernie"
                ? fileCount > 0
                  ? ` [${fileCount} file${fileCount === 1 ? "" : "s"} attached]`
                  : claimsFileDelivered(m.content ?? "")
                    ? " [NOTE: no file was actually attached to this message]"
                    : ""
                : fileCount > 0
                  ? ` [attached ${fileCount} file${fileCount === 1 ? "" : "s"}]`
                  : "";
            return `${m.role === "ernie" ? "Ernie" : m.sender_name}: ${m.content || "(no text — attached a file)"}${fileTag}`;
          })
          .join("\n");

        const roomContext = `You're reading a live, shared team chat room inside the Ernie Project "${project.name}"${
          project.description ? ` — ${project.description}` : ""
        }. Multiple people can post here, each message labeled with their real name; you (Ernie) are effectively one more participant in the room, not a 1:1 assistant.

Here is the recent conversation, oldest first:
${transcript}

The message that was just posted, from ${senderName}${
          messageText ? `: "${messageText}"` : " — no text, just attached file(s)"
        }.`;

        // --- Phase 1: decide, cheaply and without tools, whether Ernie ----
        // should say anything at all. This is what lets the room stay quiet
        // (no "Ernie is thinking…" shown to anyone) for the ordinary
        // back-and-forth most messages are — the client only ever sees a
        // "will_reply" event, below, once this comes back yes.
        const decisionRes = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": process.env.ANTHROPIC_API_KEY!,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: ANTHROPIC_MODEL,
            max_tokens: 5,
            system: `${roomContext}\n\nDecide only whether YOU (Ernie) should reply to the message that was just posted, the way a team member reading this channel would — most ordinary back-and-forth between people doesn't need your input, and jumping in on everything would be annoying. Reply only when you have something genuinely useful to add, are clearly being asked something you can help with, or are directly addressed by name. Answer with exactly one word and nothing else: YES or NO.`,
            messages: [{ role: "user", content: "YES or NO?" }],
          }),
        });
        if (!decisionRes.ok) {
          const detail = await decisionRes.text();
          throw new Error(`Ernie's backend returned an error (${decisionRes.status}): ${detail}`);
        }
        const decisionData = await decisionRes.json();
        const decisionText = (decisionData.content ?? [])
          // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Anthropic content block shape
          .filter((b: any) => b.type === "text")
          // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Anthropic content block shape
          .map((b: any) => b.text)
          .join("")
          .trim()
          .toUpperCase();
        const willReply = decisionText.startsWith("YES");

        if (!willReply) {
          send({ type: "done", ernieReplied: false });
          return;
        }

        // Client starts showing "Ernie is thinking…" from here on — only
        // now that it's actually true.
        send({ type: "will_reply" });

        // --- Phase 2: the real reply, with tools, same loop the general --
        // chat route uses.
        let fileRows: ErnieFileRow[] = [];
        if (fileIds.length > 0) {
          const { data: filesData } = await supabase
            .from("ernie_files")
            .select("id, file_name, mime_type, size_bytes, storage_path")
            .in("id", fileIds);
          fileRows = filesData ?? [];
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Anthropic content block shape varies (text/image/document)
        const triggeringMessageBlocks: any[] = [];
        for (const file of fileRows) {
          triggeringMessageBlocks.push(...(await buildFileContentBlocks(supabase, file)));
        }
        triggeringMessageBlocks.push({
          type: "text",
          text: "Write your reply now, using tools as needed — it'll be posted into the room under your name, so don't prefix it with \"Ernie:\" or add an unnecessary greeting.",
        });

        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Anthropic message content shape varies across the tool-use loop
        const anthropicMessages: any[] = [{ role: "user", content: triggeringMessageBlocks }];

        // Project files addendum — not needed for the cheap decide step
        // above, only once Ernie is actually going to look things up.
        const projectFilesPrompt = ` It has its own file library, separate from anyone's directly-uploaded files: query ernie_project_files (id, project_id, file_name, storage_path, description, mime_type, size_bytes, added_by, created_at) via run_read_only_query, filtered to project_id = '${project.id}', to see what's in it — read the whole table for this project rather than guessing a filter, since it's small. Use read_library_file (bucket "ernie-project-files") to read one of those files without attaching it, and get_file_for_download only when someone wants the file itself handed over as a download.`;

        let finalText = "";
        const outputFileIds: string[] = [];
        // See claimsFileDelivered in lib/ernie/replyBudget.ts (2026-10-02).
        let fileClaimCorrected = false;
        // Set for exactly the one round after a fake file claim is caught:
        // that round MUST call a tool (tool_choice "any") — telling him
        // wasn't enough on 2026-10-02, he answered in text again.
        let forceToolNextRound = false;
        let fileCaptureFailures = 0;
        const capturedAnthropicFileIds = new Set<string>();
        // See the matching comment in app/api/ernie/chat/route.ts —
        // animate_image only starts a render; this is how the client learns
        // which job(s) to poll app/api/ernie/video-jobs/[id] for right away.
        const videoJobIds: string[] = [];
        // A dummy id — runErnieTool's currentConversationId param only ever
        // uses this to exclude "the conversation this came from" from a
        // cross-conversation search tool; there's no ernie_conversations row
        // for a Project room message, so there's nothing to exclude.
        const noConversationId = undefined;

        // Set when this reply was cut off by its time or step limit.
        let limitHit: "time" | "steps" | null = null;
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          // Last round = hit the runaway guard, or out of time for this
          // reply (lib/ernie/replyBudget.ts) — forced plain-text wrap-up.
          const outOfTime = isReplyOutOfTime(replyStartedAt);
          const isLastRound = round === MAX_TOOL_ROUNDS - 1 || outOfTime;
          // Any forced last round (time or step cap) gets the wrap-up note,
          // and the reply gets limitHitNote at the end (2026-12-08).
          if (isLastRound) {
            addWrapUpNote(anthropicMessages);
            limitHit = outOfTime ? "time" : "steps";
          }

          const res = await fetch("https://api.anthropic.com/v1/messages", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-api-key": process.env.ANTHROPIC_API_KEY!,
              "anthropic-version": "2023-06-01",
            },
            body: JSON.stringify({
              model: ANTHROPIC_MODEL,
              max_tokens: 2048,
              // Prompt caching (2026-09-23), same three breakpoints as
              // app/api/ernie/chat/route.ts: system prompt, tool list, and
              // the conversation so far. System + tools use the 1-hour
              // cache (see the comment there); history uses 5 minutes.
              system: [
                {
                  type: "text",
                  text: buildErnieSystemPrompt(role, sections, isSuperAdmin, null, ernieMaps) + `\n\n${roomContext}${projectFilesPrompt}`,
                  cache_control: { type: "ephemeral", ttl: "1h" },
                },
              ],
              tools: [
                ...getErnieTools(role, sections, isSuperAdmin),
                WEB_SEARCH_TOOL,
                WEB_FETCH_TOOL,
                { ...CODE_EXECUTION_TOOL, cache_control: { type: "ephemeral", ttl: "1h" } },
              ],
              ...(isLastRound
                ? { tool_choice: { type: "none" } }
                : forceToolNextRound
                  ? { tool_choice: { type: "any" } }
                  : {}),
              messages: withHistoryCacheBreakpoint(anthropicMessages),
            }),
          });

          if (!res.ok) {
            const detail = await res.text();
            throw new Error(`Ernie's backend returned an error (${res.status}): ${detail}`);
          }

          const data = await res.json();
          forceToolNextRound = false;
          const content = data.content ?? [];

          for (const block of content) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Anthropic content block shape varies
            const b = block as any;
            if (b.type === "server_tool_use" && b.name === "web_fetch") {
              // No ernie_conversations row exists for a Project room message
              // — logErnieToolExecution's conversation_id column references
              // that table, so this is left null rather than passing
              // projectId (which would just fail that foreign key and get
              // silently swallowed).
              await logErnieToolExecution(supabase, user.id, undefined, "web_fetch", { url: b.input?.url });
            }
            // Any sandbox sub-tool (bash, text editor, Python
            // "code_execution", …) — see isSandboxServerToolName (2026-10-02).
            if (b.type === "server_tool_use" && isSandboxServerToolName(b.name)) {
              await logErnieToolExecution(supabase, user.id, undefined, String(b.name), sandboxCallSummary(b.input)).catch(() => {});
            }
            // Files the sandbox created — read only from its two official
            // "output files" result formats (see sandboxOutputFiles in
            // lib/ernie/replyBudget.ts, 2026-10-02).
            const sandboxCheck = sandboxOutputFiles(b);
            if (sandboxCheck.isSandboxResult) {
              const fileIdsInBlock = sandboxCheck.fileIds;
              if (sandboxCheck.unknownFormat) {
                await logErnieToolExecution(supabase, user.id, undefined, "sandbox_result_unknown_format", {
                  format: sandboxCheck.unknownFormat,
                }).catch(() => {});
              }
              await logErnieToolExecution(supabase, user.id, undefined, "sandbox_result", {
                result_type: b.type,
                inner_type: b.content?.type ?? null,
                file_ids: fileIdsInBlock,
              }).catch(() => {});
              for (const fileId of fileIdsInBlock) {
                if (capturedAnthropicFileIds.has(fileId)) continue;
                capturedAnthropicFileIds.add(fileId);
                const f = { file_id: fileId };
                try {
                  const captured = await captureCodeExecutionFile(supabase, user.id, f.file_id);
                  outputFileIds.push(captured.id);
                  await logErnieToolExecution(supabase, user.id, undefined, "code_execution_file_created", {
                    anthropic_file_id: f.file_id,
                    file_name: captured.file_name,
                    project_id: projectId,
                  }).catch(() => {});
                } catch (captureErr) {
                  // Used to be silent — now counted so the reply says the
                  // file didn't attach (2026-10-02), and logged.
                  fileCaptureFailures++;
                  await logErnieToolExecution(supabase, user.id, undefined, "code_execution_file_capture_failed", {
                    anthropic_file_id: f.file_id,
                    error: captureErr instanceof Error ? captureErr.message : String(captureErr),
                  }).catch(() => {});
                }
              }
            }
          }

          // Anthropic paused a long-running server tool (usually the code
          // sandbox building a file) — hand its content back unchanged so it
          // resumes. See lib/ernie/replyBudget.ts. Never add a user message
          // here: that's exactly what caused the "tool use ... without a
          // corresponding tool_result" crash.
          if (data.stop_reason === "pause_turn" && !isLastRound) {
            anthropicMessages.push({ role: "assistant", content });
            continue;
          }
          // Cut off by length in the middle of a server tool call: drop the
          // half-finished call and ask for the step again, rather than
          // sending back something Anthropic will reject.
          if (data.stop_reason === "max_tokens" && danglingServerToolUseIds(content).length > 0 && !isLastRound) {
            const kept = withoutDanglingServerToolUse(content);
            anthropicMessages.push({
              role: "assistant",
              content: kept.length ? kept : [{ type: "text", text: "(My last step was cut off.)" }],
            });
            anthropicMessages.push({
              role: "user",
              content: "Your last step was cut off before that tool finished. Please try that step again.",
            });
            continue;
          }

          if (data.stop_reason === "tool_use") {
            anthropicMessages.push({ role: "assistant", content });

            // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Anthropic tool_result content shape
            const toolResults: any[] = [];
            // A tool result can carry real Anthropic content blocks (e.g. a
            // PDF "document" block from read_uploaded_file — see
            // lib/ernie/files.ts and lib/ernie/tools.ts) via a special
            // __contentBlocks key. A "document" block specifically is not
            // valid nested inside a tool_result block on Claude's Messages
            // API, so any such blocks are pulled out here and appended as
            // sibling blocks in the same user-role turn instead, alongside
            // the tool_results themselves.
            // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Anthropic content block shape
            const extraSiblingBlocks: any[] = [];
            for (const block of content) {
              if (block.type !== "tool_use") continue;
              let result: unknown;
              try {
                result = isReplyOutOfTime(replyStartedAt)
                  ? { error: "Out of time for this reply — stop here and answer with what you've found so far." }
                  : await runErnieTool(supabase, block.name, block.input ?? {}, role, sections, noConversationId, isSuperAdmin, user.id, requestId, projectId);
              } catch (toolErr) {
                result = { error: toolErr instanceof Error ? toolErr.message : "Tool lookup failed" };
              }
              if (block.name === "browse_website") {
                await logBrowseStep(supabase, user.id, noConversationId, block.input, result);
              }
              if (
                (block.name === "edit_spreadsheet" ||
                  block.name === "get_file_for_download" ||
                  block.name === "export_pricing_data_as_spreadsheet" ||
                  block.name === "fetch_url_as_file" ||
                  block.name === "generate_image" ||
                  block.name === "edit_image") &&
                result &&
                typeof result === "object" &&
                "id" in result &&
                typeof (result as { id: unknown }).id === "string"
              ) {
                outputFileIds.push((result as { id: string }).id);
              }
              if (block.name === "animate_image") {
                const videoJob = result as { pending?: unknown; job_id?: unknown } | null;
                if (videoJob?.pending === true && typeof videoJob.job_id === "string") {
                  videoJobIds.push(videoJob.job_id);
                }
              }
              if (result && typeof result === "object" && "__contentBlocks" in result) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Anthropic content block shape
                const blocks = (result as { __contentBlocks: any[] }).__contentBlocks ?? [];
                const documentBlocks = blocks.filter((b) => b?.type === "document");
                const otherBlocks = blocks.filter((b) => b?.type !== "document");
                extraSiblingBlocks.push(...documentBlocks);
                toolResults.push({
                  type: "tool_result",
                  tool_use_id: block.id,
                  content: otherBlocks.length > 0 ? otherBlocks : "File contents attached below.",
                });
              } else {
                toolResults.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(result) });
              }
            }
            anthropicMessages.push({ role: "user", content: [...toolResults, ...extraSiblingBlocks] });
            continue;
          }

          finalText = content
            // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Anthropic content block shape
            .filter((b: any) => b.type === "text")
            // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Anthropic content block shape
            .map((b: any) => b.text)
            .join("\n")
            .trim();

          // No words and no tool call this round: one more round with a plain
          // nudge instead of falling through to "I wasn't able to put
          // together a reply" (added 2026-10-03 — the Ernie page has had this
          // since 2026-09-17, and Slack got it 2026-10-03 after it failed live
          // there; Project chats were the last of the three without it).
          if (!finalText && !isLastRound) {
            const kept = withoutDanglingServerToolUse(content);
            anthropicMessages.push({
              role: "assistant",
              content: kept.length ? kept : [{ type: "text", text: "(No reply that round.)" }],
            });
            anthropicMessages.push({
              role: "user",
              content:
                "That round didn't produce a text reply or a tool call. Either call the right tool or give a plain-text answer now, using what you've already looked up.",
            });
            continue;
          }

          // Said "here's your Word doc / ready to download" but nothing was
          // actually made this reply — the exact bug seen live here on
          // 2026-10-02 ("Prohibition Recipe 10/2/26"). One more round to
          // really build it or say he can't; see claimsFileDelivered.
          if (claimsFileDelivered(finalText) && outputFileIds.length === 0 && fileCaptureFailures === 0) {
            if (!fileClaimCorrected && !isLastRound) {
              fileClaimCorrected = true;
              await logErnieToolExecution(supabase, user.id, undefined, "file_claim_without_file", {
                reply_start: finalText.slice(0, 200),
              }).catch(() => {});
              anthropicMessages.push({ role: "assistant", content: finalText });
              anthropicMessages.push({ role: "user", content: FILE_CLAIM_CORRECTION });
              forceToolNextRound = true;
              finalText = "";
              continue;
            }
            finalText += FILE_CLAIM_FALLBACK_NOTE;
          }
          break;
        }

        // Phase 1 already decided Ernie should reply — an empty result here
        // would just be the model failing to produce text despite that
        // (e.g. burning every round on tool calls). Falls back to a plain
        // message rather than silently posting nothing after the room was
        // already told to expect a reply.
        if (!finalText) {
          finalText = "I wasn't able to put together a reply for that — try asking again.";
        }
        if (fileCaptureFailures > 0) finalText += fileCaptureFailedNote(fileCaptureFailures);
        if (limitHit) finalText += limitHitNote(limitHit, MAX_TOOL_ROUNDS);

        const { error: insertErnieErr } = await supabase.from("ernie_project_messages").insert({
          project_id: projectId,
          sender_id: null,
          sender_name: "Ernie",
          role: "ernie",
          content: finalText,
          file_ids: outputFileIds,
        });
        if (insertErnieErr) throw insertErnieErr;

        send({ type: "done", ernieReplied: true, videoJobIds });
      } catch (err) {
        send({ type: "error", error: err instanceof Error ? err.message : "Unexpected server error talking to Ernie" });
      } finally {
        // Ernie's browser only ever lives for one reply.
        await closeBrowseSession(requestId);
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
