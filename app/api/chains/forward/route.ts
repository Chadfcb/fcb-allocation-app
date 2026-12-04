import { NextResponse } from "next/server";
import { getProfile } from "@/lib/getProfile";
import { hasSection } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { findLatestChainEmail, forwardEmail } from "@/lib/email/chainMailboxes";

// Chains Dashboard → Chain Conversations → "Forward to me" (added 2026-12-03,
// per Mark/Chad: "if he clicks it, the latest email will be forwarded to him").
// Finds the newest email in that conversation in Adam's / Ryan's mailbox (live,
// read-only) and sends it from Ernie's mailbox to the person who clicked —
// never to the chain. Chains Dashboard access only.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const profile = await getProfile();
  if (!profile) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!hasSection(profile.role, profile.sections, "chains_dashboard", profile.is_super_admin)) {
    return NextResponse.json({ error: "You don't have access to the Chains Dashboard." }, { status: 403 });
  }
  if (!profile.email) return NextResponse.json({ error: "Your account has no email address." }, { status: 400 });
  const { id } = (await request.json().catch(() => ({}))) as { id?: string };
  if (!id) return NextResponse.json({ error: "Which conversation?" }, { status: 400 });

  const admin = createAdminClient();
  const { data: conv } = await admin
    .from("sales_chain_conversations")
    .select("id, subject, mailbox, new_email_subject, sales_chain_class(chain)")
    .eq("id", id)
    .maybeSingle();
  if (!conv) return NextResponse.json({ error: "That conversation wasn't found." }, { status: 404 });
  const chain = ((conv as { sales_chain_class?: { chain?: string } | null }).sales_chain_class?.chain as string) ?? "Chain";

  // The newest email's subject (if a new one came in) or the conversation's.
  const subject = (conv.new_email_subject as string | null) || (conv.subject as string);
  const { found, problems } = await findLatestChainEmail(subject, conv.mailbox as string);
  if (!found) {
    return NextResponse.json({ error: problems.length ? problems.join(" ") : "Couldn't find that email in Adam's or Ryan's mailbox." }, { status: 404 });
  }
  try {
    const sent = await forwardEmail({ source: found.source, to: profile.email, chain, mailbox: found.mailbox });
    return NextResponse.json({ ok: true, to: profile.email, subject: sent.subject, skipped: sent.skipped });
  } catch (e) {
    return NextResponse.json({ error: `Couldn't send: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 });
  }
}
