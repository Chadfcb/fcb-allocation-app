import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import type { SupabaseClient } from "@supabase/supabase-js";

// Chains Dashboard → Chain Conversations: live access to Adam's and Ryan's
// mailboxes (added 2026-12-03, per Chad/Mark: "a forward email button ... if he
// clicks it, the latest email will be forwarded to him" — Chad picked the live
// option "incase there are new emails"). Server-only.
//
// Read-only over IMAP with a Google App Password per mailbox (Vercel settings
// ADAM_GMAIL_APP_PASSWORD / RYAN_GMAIL_APP_PASSWORD). Nothing in those
// mailboxes is moved, deleted, sent from or marked read. Forwards are SENT
// from Ernie's mailbox (GMAIL_USER / GMAIL_APP_PASSWORD, same as Email Studio)
// to the person who clicked — never to the chain.

export const CHAIN_MAILBOXES = {
  Adam: { user: "adam@fullcirclebrewing.com", passEnv: "ADAM_GMAIL_APP_PASSWORD" },
  Ryan: { user: "ryanm@fullcirclebrewing.com", passEnv: "RYAN_GMAIL_APP_PASSWORD" },
} as const;
export type ChainMailbox = keyof typeof CHAIN_MAILBOXES;

export function mailboxConfigured(m: ChainMailbox): boolean {
  return !!process.env[CHAIN_MAILBOXES[m].passEnv]?.trim();
}

// Gmail's "All Mail" folder holds every email (inbox, sent, archived).
async function openAllMail(m: ChainMailbox) {
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: CHAIN_MAILBOXES[m].user, pass: process.env[CHAIN_MAILBOXES[m].passEnv]!.replace(/\s+/g, "") },
    logger: false,
  });
  await client.connect();
  const list = await client.list();
  const all = list.find((b) => b.specialUse === "\\All")?.path ?? "[Gmail]/All Mail";
  const lock = await client.getMailboxLock(all, { readOnly: true });
  return { client, lock };
}

// "Re: Fwd: RE: Subject" → "Subject"
export function baseSubject(s: string): string {
  return s.replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, "").trim();
}

type Found = { mailbox: ChainMailbox; date: Date; source: Buffer };

// The newest email in a conversation's Gmail thread, looked up in one mailbox.
async function latestIn(m: ChainMailbox, subject: string): Promise<Found | null> {
  const { client, lock } = await openAllMail(m);
  try {
    const q = baseSubject(subject).replace(/"/g, "");
    const hits = ((await client.search({ gmraw: `subject:"${q}"` }, { uid: true })) || []) as number[];
    if (!hits.length) return null;
    // Every thread those emails belong to → all of their emails.
    const threads = new Set<string>();
    for await (const msg of client.fetch(hits.slice(-20), { uid: true, threadId: true }, { uid: true })) {
      if (msg.threadId) threads.add(String(msg.threadId));
    }
    const uids = new Set<number>(hits);
    for (const t of threads) {
      for (const u of (((await client.search({ threadId: t }, { uid: true })) || []) as number[])) uids.add(u);
    }
    let best: { uid: number; date: Date } | null = null;
    for await (const msg of client.fetch([...uids], { uid: true, internalDate: true }, { uid: true })) {
      const d = msg.internalDate ? new Date(msg.internalDate) : new Date(0);
      if (!best || d > best.date) best = { uid: msg.uid, date: d };
    }
    if (!best) return null;
    const one = await client.fetchOne(String(best.uid), { source: true }, { uid: true });
    if (!one || !one.source) return null;
    return { mailbox: m, date: best.date, source: one.source };
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
}

// The newest email in the conversation, from Adam's and Ryan's mailboxes
// (whichever has the newer one — a chain may have answered either of them).
export async function findLatestChainEmail(subject: string, preferred: string): Promise<{ found: Found | null; problems: string[] }> {
  const order = (Object.keys(CHAIN_MAILBOXES) as ChainMailbox[]).sort((a) => (a === preferred ? -1 : 1));
  const problems: string[] = [];
  let found: Found | null = null;
  for (const m of order) {
    if (!mailboxConfigured(m)) {
      problems.push(`${m}'s mailbox isn't connected yet (${CHAIN_MAILBOXES[m].passEnv} in Vercel).`);
      continue;
    }
    try {
      const f = await latestIn(m, subject);
      if (f && (!found || f.date > found.date)) found = f;
    } catch (e) {
      problems.push(`Couldn't open ${m}'s mailbox: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { found, problems };
}

function addrText(a: AddressObject | AddressObject[] | undefined): string {
  const list = Array.isArray(a) ? a : a ? [a] : [];
  return list.map((x) => x.text).filter(Boolean).join(", ");
}
// Names only (falls back to the address when there's no name).
function namesText(a: AddressObject | AddressObject[] | undefined): string {
  const list = Array.isArray(a) ? a : a ? [a] : [];
  return list.flatMap((x) => x.value ?? []).map((v) => v.name?.trim() || v.address || "").filter(Boolean).join(", ");
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const MAX_ATTACH_BYTES = 20 * 1024 * 1024; // Gmail's limit is 25 MB per email

// Forward one email (its full original source) to `to`, sent from Ernie's mailbox.
export async function forwardEmail(opts: { source: Buffer; to: string; chain: string; mailbox: string }): Promise<{ subject: string; skipped: string[] }> {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) throw new Error("Ernie's email isn't set up (GMAIL_USER / GMAIL_APP_PASSWORD) — can't send.");
  const p: ParsedMail = await simpleParser(opts.source);
  const subject = `Fwd: ${baseSubject(p.subject ?? "(no subject)")}`;
  const when = p.date ? p.date.toLocaleString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "short" }) : "";
  const head = [
    `From: ${addrText(p.from)}`,
    `Date: ${when}`,
    `Subject: ${p.subject ?? ""}`,
    `To: ${addrText(p.to)}`,
    ...(p.cc ? [`Cc: ${addrText(p.cc)}`] : []),
  ];
  const intro = `Forwarded from the Chains Dashboard — ${opts.chain}, the latest email in ${opts.mailbox}'s mailbox.`;
  const skipped: string[] = [];
  let size = 0;
  const attachments = (p.attachments ?? [])
    .filter((a) => {
      size += a.size ?? a.content.length;
      if (size > MAX_ATTACH_BYTES) {
        skipped.push(a.filename ?? "attachment");
        return false;
      }
      return true;
    })
    .map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType, cid: a.cid, contentDisposition: a.contentDisposition as "attachment" | "inline" | undefined }));
  const note = skipped.length ? `\n\n(Too big to forward — open it in the mailbox: ${skipped.join(", ")})` : "";
  const t = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });
  await t.sendMail({
    from: { name: "FCB Data — Chains Dashboard", address: user },
    to: opts.to,
    subject,
    text: `${intro}${note}\n\n---------- Forwarded message ---------\n${head.join("\n")}\n\n${p.text ?? ""}`,
    html: `<p>${esc(intro)}${note ? `<br>${esc(note.trim())}` : ""}</p><div>---------- Forwarded message ---------<br>${head
      .map(esc)
      .join("<br>")}</div><br>${p.html || `<pre style="white-space:pre-wrap;font-family:inherit">${esc(p.text ?? "")}</pre>`}`,
    attachments,
  });
  return { subject, skipped };
}

// ---------------------------------------------------------------------------
// New-email alerts (Chad, 2026-12-03: "we also need a notification if there is
// a new email to the chains thread"). Once an hour (from the 5-minute email
// worker), each mailbox is read for emails since the last check. An email
// to/from a chain's email domain is tied to that chain's conversation with the
// same subject — or, if it's a new subject, becomes a new conversation under
// Needs follow-up. The conversation gets new_email_at; the card shows
// "New email" and the sidebar a red number until each person has seen it.
// ---------------------------------------------------------------------------

const CHECK_EVERY_MIN = 60;
const MAX_PER_RUN = 300;
// Not chain domains: our own, free mail, and distributors (their staff email us all day).
const NOT_CHAIN = /^(fullcirclebrewing\.com|fcbbrands\.com|choosecmc\.com|gmail\.com|yahoo\.com|hotmail\.com|outlook\.com|icloud\.com|aol\.com|matagrano\.com|markstein1919\.com|markstein\.com|valleywidebeverage\.com|mussetterdistributing\.com|saccanidist\.com|call4bud\.com|superiorbeverage\.com)$/i;
const AUTO = /^(automatic reply|auto(matic)?[- ]?(reply|response)|out of (the )?office|delivery status notification|undeliverable|mail delivery (failed|subsystem)|accepted:|declined:|tentative:|invitation:|updated invitation)/i;

export type ChainMailCheck = { mailbox: string; ran: boolean; found: number; note?: string };

function domainOf(email: string | null | undefined): string | null {
  const m = /@([a-z0-9.-]+\.[a-z]{2,})/i.exec(email ?? "");
  return m ? m[1].toLowerCase() : null;
}
// Strip the quoted older emails and keep the first few lines of what's new.
function firstLines(text: string): string {
  const out: string[] = [];
  for (const l of text.split(/\r?\n/)) {
    const t = l.trim();
    if (/^On .{4,200}(wrote:?)$/i.test(t) || /^-{2,}\s*(Original Message|Forwarded message)/i.test(t) || (/^From:\s/i.test(t) && out.length)) break;
    if (t.startsWith(">")) continue;
    if (t) out.push(t);
    if (out.join(" ").length > 400) break;
  }
  return out.join(" ").slice(0, 400);
}

export async function checkChainMailIfDue(admin: SupabaseClient, opts: { force?: boolean } = {}): Promise<ChainMailCheck[]> {
  const results: ChainMailCheck[] = [];
  const { data: states, error: stErr } = await admin.from("sales_chain_mail_state").select("mailbox, last_checked_at");
  if (stErr) return [{ mailbox: "all", ran: false, found: 0, note: `Not set up yet (run sql/chains_dashboard_mail.sql): ${stErr.message}` }];
  const { data: convs } = await admin.from("sales_chain_conversations").select("id, chain_id, subject, contact_email");
  const list = (convs ?? []) as { id: string; chain_id: string; subject: string; contact_email: string | null }[];
  // Chain email domains, from the chain contacts on the conversations.
  const chainOfDomain = new Map<string, string>();
  for (const c of list) {
    const d = domainOf(c.contact_email);
    if (d && !NOT_CHAIN.test(d) && !chainOfDomain.has(d)) chainOfDomain.set(d, c.chain_id);
  }

  for (const m of Object.keys(CHAIN_MAILBOXES) as ChainMailbox[]) {
    const r: ChainMailCheck = { mailbox: m, ran: false, found: 0 };
    results.push(r);
    if (!mailboxConfigured(m)) {
      r.note = `${CHAIN_MAILBOXES[m].passEnv} isn't set in Vercel yet.`;
      continue;
    }
    const st = (states ?? []).find((s) => s.mailbox === m);
    const last = st?.last_checked_at ? new Date(st.last_checked_at as string) : new Date("2026-12-02");
    const now = new Date();
    if (!opts.force && now.getTime() - last.getTime() < (CHECK_EVERY_MIN - 2) * 60000) {
      r.note = "Checked less than an hour ago.";
      continue;
    }
    r.ran = true;
    let error: string | null = null;
    try {
      const { client, lock } = await openAllMail(m);
      try {
        const since = new Date(last.getTime() - 24 * 3600000);
        const uids = (((await client.search({ since }, { uid: true })) || []) as number[]).slice(-MAX_PER_RUN);
        const wanted: { uid: number; chain: string; date: Date }[] = [];
        if (uids.length) {
          for await (const msg of client.fetch(uids, { uid: true, envelope: true, internalDate: true }, { uid: true })) {
            const env = msg.envelope;
            if (!env || AUTO.test(env.subject ?? "")) continue;
            const addrs = [...(env.from ?? []), ...(env.to ?? []), ...(env.cc ?? [])].map((a) => a.address ?? "");
            let chain: string | undefined;
            for (const a of addrs) {
              const d = domainOf(a);
              if (d && chainOfDomain.has(d)) {
                chain = chainOfDomain.get(d);
                break;
              }
            }
            if (!chain) continue;
            wanted.push({ uid: msg.uid, chain, date: msg.internalDate ? new Date(msg.internalDate) : now });
          }
        }
        for (const w of wanted) {
          const one = await client.fetchOne(String(w.uid), { source: true }, { uid: true });
          if (!one || !one.source) continue;
          const p = await simpleParser(one.source);
          const messageId = (p.messageId ?? `${m}:${w.uid}`).slice(0, 500);
          const { data: dup } = await admin.from("sales_chain_conversation_emails").select("id").eq("message_id", messageId).maybeSingle();
          if (dup) continue;
          const subject = p.subject ?? "(no subject)";
          const fromText = namesText(p.from);
          const snippet = firstLines(p.text ?? "");
          const sender = (Array.isArray(p.from) ? p.from[0] : p.from)?.value?.[0];
          // Same subject → that conversation; otherwise a new one (Needs follow-up).
          let conv = list.find((c) => c.chain_id === w.chain && baseSubject(c.subject).toLowerCase() === baseSubject(subject).toLowerCase());
          if (!conv) {
            const fromUs = domainOf(sender?.address) === "fullcirclebrewing.com";
            const { data: ins, error: insErr } = await admin
              .from("sales_chain_conversations")
              .insert({
                chain_id: w.chain,
                email_date: w.date.toISOString().slice(0, 10),
                mailbox: m,
                people: fromText,
                subject: baseSubject(subject),
                what_happened: `New email${snippet ? `: ${snippet}` : "."}`,
                still_to_do: "Read the new email and decide the next step.",
                status: "follow_up",
                contact_name: fromUs ? null : sender?.name || null,
                contact_email: fromUs ? null : sender?.address?.toLowerCase() || null,
                seed_key: `mail:${messageId}`.slice(0, 500),
                source: `mailbox-check-${m}`,
              })
              .select("id, chain_id, subject, contact_email")
              .single();
            if (insErr || !ins) continue;
            conv = ins as (typeof list)[number];
            list.push(conv);
          }
          const { error: eErr } = await admin.from("sales_chain_conversation_emails").insert({
            conversation_id: conv.id,
            mailbox: m,
            message_id: messageId,
            email_date: w.date.toISOString(),
            from_text: fromText,
            subject,
            snippet,
          });
          if (eErr) continue;
          // Newest wins (Adam's and Ryan's copies of the same thread may differ).
          const { data: cur } = await admin.from("sales_chain_conversations").select("new_email_at, email_date").eq("id", conv.id).single();
          if (!cur?.new_email_at || new Date(cur.new_email_at as string) < w.date) {
            await admin
              .from("sales_chain_conversations")
              .update({
                new_email_at: w.date.toISOString(),
                new_email_from: fromText,
                new_email_subject: subject,
                ...(String(cur?.email_date ?? "") < w.date.toISOString().slice(0, 10) ? { email_date: w.date.toISOString().slice(0, 10) } : {}),
              })
              .eq("id", conv.id);
          }
          r.found++;
        }
      } finally {
        lock.release();
        await client.logout().catch(() => {});
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      r.note = `Couldn't open ${m}'s mailbox: ${error}`;
    }
    await admin.from("sales_chain_mail_state").upsert({ mailbox: m, last_checked_at: error ? last.toISOString() : now.toISOString(), last_error: error });
  }
  return results;
}
