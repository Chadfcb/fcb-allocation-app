"use client";

// Chains Dashboard (added 2026-12-03, per Chad) — a simple page just for the
// sales manager (Mark): "a special dashboard just for him, that only has the
// things he needs on it ... call it Chains Dashboard, and all it has in it is
// chain information." Layout and every detail approved through previews —
// claude/chains-dashboard-plan.md. RULE for this page (Chad): nothing shows that
// he didn't ask for; every list stays closed until its button is clicked.
//
// Top to bottom:
//   Chains Drop Box     — the box looks like a hole in the page (ChainsDropHole);
//                         drag files in, click to see / preview / download them.
//                         Every "Download Spreadsheet" can also "Add to Drop Box".
//   Chain Mandates / Chain Authorizations buttons (2026-12-08, per Chad) — click
//                         → pop-up of every chain store (all current
//                         distributors) with items on that list: buying /
//                         listed, what's missing, Export.
//   Chains search bar (2026-12-08, per Chad) — type 2+ letters of a chain, pick
//                         it → that chain's page.
//   Chain Conversations — buttons with counts: Behind · Needs follow-up · In
//                         progress · Completed · All. Click one → those
//                         conversations (from Adam's and Ryan's emails). Each
//                         card: what happened, Still to do, Notes (saves on
//                         click away; each saved note is listed above the box
//                         as "Chad - 12/3/26 - …"), Done? (moves it to Completed).
//                         Each open block has Close ▲ in its corner.
//   Chain Summary       — buttons: All distributors (set apart) + each
//                         distributor. Click one → every chain with Stores,
//                         Buying, Authorized items, Buying now (last 60 days),
//                         CEs last 12 months, CEs all time. Sortable. Click a
//                         chain → its page.
// Chain page: 1 Who to call · 2 Conversations · 3 How we're doing · 4 Stores
// missing items · 5 Notes.
//
// Data: sales_chain_summary (sql/sales_chain_summary.sql), sales_dash_overview
// (chains + Chain Authorizations / Mandates lists), Gap Report rules
// (lib/salesDashboard.ts), Chain Classification (tiers, contacts, notes),
// sales_chain_conversations (sql/chains_dashboard_conversations.sql).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import DistributorFilesBox, { FILES_ADD_EVENT } from "@/components/DistributorFilesBox";
import { HOWTO } from "@/components/ChainsDropHole";
import { downloadWorkbook, fdate } from "@/components/SalesDashboardClient";
import { CARD, ExportButton, MUTED, Modal, exportSheets } from "@/components/SalesDashboardHome";
import NewBadge from "@/components/NewBadge";
import { AccountPopup } from "@/components/DistributorPageClient";
import { useNewFeature } from "@/lib/newFeatures";
import { isFormerDistributor } from "@/lib/salesAccounts";
import { loadGapStores } from "@/lib/salesGapMany";
import { CARRIED_DAYS, buildStoreReports, guessChain, resolveLists, splitKey, statusFor, type DashOverview, type GapStore } from "@/lib/salesDashboard";

type Supa = ReturnType<typeof createClient>;

const DROP_SLUG = "chains-dashboard";
const DROP_NAME = "Chains Dashboard";
const ALL = "All distributors";

interface SummaryRow {
  distributor: string;
  chain: string;
  stores: number;
  buying: number;
  buying60: number;
  ce12: number;
  ce_all: number;
}
interface ClassChain {
  id: string;
  chain: string;
  tier: string;
  notes: string | null;
}
interface ClassContact {
  id: string;
  chain_id: string;
  name: string | null;
  title: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  sort: number;
}
type ConvStatus = "behind" | "follow_up" | "in_progress" | "completed";
interface Conversation {
  id: string;
  chain_id: string;
  email_date: string;
  mailbox: string;
  people: string | null;
  subject: string;
  what_happened: string;
  still_to_do: string;
  status: ConvStatus;
  notes: string | null;
  completed_at: string | null;
  completed_by_name: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  new_email_at: string | null;
  new_email_from: string | null;
  new_email_subject: string | null;
}
interface ConvNote {
  id: string;
  conversation_id: string;
  note: string;
  author_name: string | null;
  created_at: string;
}
interface Line {
  chain: string;
  stores: number;
  buying: number;
  auth: number | null | undefined; // undefined = still loading
  buying60: number;
  ce12: number;
  ce_all: number;
}
type SortKey = "chain" | "stores" | "buying" | "auth" | "buying60" | "ce12" | "ce_all";

const COLS: { key: SortKey; label: string; hover: string }[] = [
  { key: "chain", label: "Chain", hover: "Click a chain to open its page." },
  { key: "stores", label: "Stores", hover: "How many of the chain's stores this distributor services." },
  { key: "buying", label: "Buying", hover: "Stores that bought any of our items in the last 90 days." },
  { key: "auth", label: "Authorized items", hover: "Items on the chain's Chain Authorizations and Chain Mandates lists." },
  { key: "buying60", label: "Buying now (last 60 days)", hover: "Stores that bought any of our items in the last 60 days." },
  { key: "ce12", label: "CEs last 12 months", hover: "Cases (CEs) these stores bought from us in the last 12 months." },
  { key: "ce_all", label: "CEs all time", hover: "Cases (CEs) these stores bought from us in all the sales history we have." },
];

// Conversation statuses: label + color (red / amber / blue / green).
const STATUS: { key: ConvStatus; label: string; rgb: string; text: string }[] = [
  { key: "behind", label: "Behind", rgb: "239,68,68", text: "#ffab9c" },
  { key: "follow_up", label: "Needs follow-up", rgb: "245,158,11", text: "#fcd34d" },
  { key: "in_progress", label: "In progress", rgb: "56,189,248", text: "#7dd3fc" },
  { key: "completed", label: "Completed", rgb: "106,188,70", text: "#9edc7f" },
];
const STATUS_OF = Object.fromEntries(STATUS.map((x) => [x.key, x])) as Record<ConvStatus, (typeof STATUS)[number]>;
const ORDER: Record<ConvStatus, number> = { behind: 0, follow_up: 1, in_progress: 2, completed: 3 };

const whole = (n: number) => Math.round(Number(n) || 0).toLocaleString("en-US");
// A picked button — the app's soft green highlight (never solid bright green).
const GREEN_BTN =
  "inline-flex min-h-10 items-center gap-2 rounded-full border border-[#6abc46]/45 bg-gradient-to-r from-[#6abc46]/25 to-[#6abc46]/5 px-4 text-sm font-semibold text-neutral-50 disabled:opacity-50";
const SOFT_BTN =
  "inline-flex min-h-10 items-center gap-2 rounded-full border border-neutral-700 px-4 text-sm font-semibold text-neutral-200 hover:border-[#6abc46]/50 hover:text-neutral-50";
const PILL = "inline-flex min-h-11 items-center gap-2 rounded-full border px-[18px] text-[15px] font-semibold transition";

function DownloadIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </svg>
  );
}

// A spreadsheet: one sheet, header row in bold, plain rows (no frozen panes,
// no borders, no notes — Chad's spreadsheet rules).
type Sheet = { name: string; cols: { header: string; width: number }[]; rows: (string | number)[][]; total?: (string | number)[] };
async function buildFile(sheets: Sheet[], fileName: string): Promise<File> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.replace(/[[\]:*?/\\]/g, " ").slice(0, 31) || "Sheet");
    ws.addRow(s.cols.map((c) => c.header)).font = { bold: true };
    for (const r of s.rows) ws.addRow(r);
    if (s.total) ws.addRow(s.total).font = { bold: true };
    s.cols.forEach((c, i) => (ws.getColumn(i + 1).width = c.width));
  }
  const buf = await wb.xlsx.writeBuffer();
  return new File([buf as BlobPart], fileName.replace(/[\\/:*?"<>|]/g, "-"), {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

// "Download Spreadsheet" → two choices: Download, or Add to Drop Box (Chad, 2026-12-03).
function DownloadMenu({ id, make }: { id: string; make: () => Promise<File | null> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const go = async (where: "download" | "drop") => {
    setOpen(false);
    setBusy(true);
    try {
      const file = await make();
      if (!file) return;
      if (where === "download") downloadWorkbook(new Uint8Array(await file.arrayBuffer()), file.name);
      else window.dispatchEvent(new CustomEvent(FILES_ADD_EVENT, { detail: { slug: DROP_SLUG, files: [file] } }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span ref={ref} className="relative inline-block">
      <button id={id} type="button" disabled={busy} aria-expanded={open} onClick={() => setOpen((o) => !o)} className={GREEN_BTN}>
        <DownloadIcon />
        {busy ? "Making spreadsheet…" : "Download Spreadsheet"}
        <span className="text-[11px]">▾</span>
      </button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-1.5 w-56 rounded-xl border border-neutral-700 bg-neutral-950 p-1.5 shadow-2xl">
          <button type="button" onClick={() => go("download")} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-neutral-100 hover:bg-neutral-800">
            <DownloadIcon />
            Download
          </button>
          <button type="button" onClick={() => go("drop")} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-neutral-100 hover:bg-neutral-800">
            <span aria-hidden="true">📁</span>
            Add to Drop Box
          </button>
        </div>
      )}
    </span>
  );
}

function TierTag({ tier }: { tier: string }) {
  return <span className="rounded-full border border-[#6abc46]/45 bg-[#6abc46]/15 px-2.5 py-0.5 text-xs font-bold text-[#9edc7f]">{tier}</span>;
}

// Numbered section title on a chain's page (1 Who to call … 5 Notes).
function H({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <h2 className="mb-3 flex items-center gap-2.5 text-xl font-bold text-neutral-100">
      <span className="flex h-7 w-7 items-center justify-center rounded-full border border-[#6abc46]/45 bg-[#6abc46]/15 text-sm font-bold text-[#9edc7f]">{n}</span>
      {children}
    </h2>
  );
}

// ---------------------------------------------------------------------------
// One conversation card: what happened, Still to do, Notes, a Done button
// ---------------------------------------------------------------------------
export function ConversationCard({
  supabase,
  c,
  chainName,
  viewerName,
  savedNotes,
  phoneOnFile,
  isNew,
  onSeen,
  onSaved,
  onNoteAdded,
}: {
  supabase: Supa;
  c: Conversation;
  chainName: string;
  viewerName: string | null;
  savedNotes: ConvNote[];
  phoneOnFile: string | null; // from Chain Classification "Who to call", when the email had none
  isNew: boolean; // a new email came in that this person hasn't seen
  onSeen: (id: string) => void;
  onSaved: (patch: Partial<Conversation> & { id: string }) => void;
  onNoteAdded: (n: ConvNote) => void;
}) {
  const st = STATUS_OF[c.status];
  const [draft, setDraft] = useState("");
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const firstName = viewerName?.trim().split(/\s+/)[0] || null;
  // "New email" stays on while the card is on screen; seeing it clears it for
  // this person next time (and the sidebar's red number).
  const [showNew] = useState(isNew);
  useEffect(() => {
    if (!isNew) return;
    void (async () => {
      const { error } = await supabase
        .from("sales_chain_conversation_seen")
        .upsert({ conversation_id: c.id, seen_at: new Date().toISOString() }, { onConflict: "user_id,conversation_id" });
      if (!error) {
        window.dispatchEvent(new Event("fcb-chains-seen"));
        onSeen(c.id);
      }
    })();
  }, [isNew, supabase, c.id, onSeen]);
  // "Forward to me": the newest email in this conversation, from Adam's/Ryan's mailbox, to my inbox.
  const [fwd, setFwd] = useState<"idle" | "busy">("idle");
  const forward = async () => {
    setFwd("busy");
    setMsg(null);
    try {
      const res = await fetch("/api/chains/forward", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: c.id }) });
      const j = (await res.json().catch(() => ({}))) as { error?: string; to?: string; skipped?: string[] };
      if (!res.ok) setMsg({ text: j.error ?? "Couldn't forward it.", bad: true });
      else setMsg({ text: `Forwarded to ${j.to}${j.skipped?.length ? ` (too big to attach: ${j.skipped.join(", ")})` : ""}`, bad: false });
    } catch {
      setMsg({ text: "Couldn't forward it.", bad: true });
    }
    setFwd("idle");
  };
  // A saved note becomes its own line under "Saved Notes:" (Chad, 2026-12-03) and the box clears.
  const saveNote = async () => {
    const note = draft.trim();
    if (!note) return;
    const { data, error } = await supabase
      .from("sales_chain_conversation_notes")
      .insert({ conversation_id: c.id, note, author_name: firstName })
      .select("id, conversation_id, note, author_name, created_at")
      .single();
    if (error) {
      setMsg({ text: `Couldn't save: ${error.message}`, bad: true });
      return;
    }
    setDraft("");
    setMsg({ text: "Saved", bad: false });
    onNoteAdded(data as ConvNote);
  };
  const complete = async () => {
    setBusy(true);
    if (draft.trim()) await saveNote();
    const { data: u } = await supabase.auth.getUser();
    const patch: Partial<Conversation> = { status: "completed", completed_at: new Date().toISOString(), completed_by_name: viewerName };
    const { error } = await supabase
      .from("sales_chain_conversations")
      .update({ ...patch, completed_by: u.user?.id ?? null, updated_at: new Date().toISOString(), updated_by: u.user?.id ?? null })
      .eq("id", c.id);
    setBusy(false);
    if (error) setMsg({ text: `Couldn't save: ${error.message}`, bad: true });
    else onSaved({ id: c.id, ...patch });
  };
  const who = c.contact_name || "Their";
  const phone = c.contact_phone || phoneOnFile;
  const LABEL = "font-semibold text-neutral-400";
  return (
    <div className="rounded-xl border border-neutral-800 border-l-[5px] bg-black/25 px-4 py-3.5" style={{ borderLeftColor: `rgb(${st.rgb})` }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-2xl font-extrabold text-neutral-50">{chainName}</div>
        <div className="flex items-center gap-2">
          {showNew && (
            <span className="whitespace-nowrap rounded-full border border-red-400/60 bg-red-500/15 px-3 py-0.5 text-sm font-bold text-red-200">New email</span>
          )}
          <span className="whitespace-nowrap rounded-full border px-3 py-0.5 text-sm font-bold" style={{ color: st.text, borderColor: `rgba(${st.rgb},.45)` }}>
            {st.label}
          </span>
        </div>
      </div>
      {showNew && c.new_email_at && (
        <div className="mt-1 text-[17px] font-semibold text-red-200">
          New email {shortDate(c.new_email_at)}
          {c.new_email_from ? ` from ${namesOnly(c.new_email_from)}` : ""}
          {c.new_email_subject ? ` — ${c.new_email_subject}` : ""}
        </div>
      )}
      {/* In Chad's order (2026-12-03): who · their email · their phone · whose email · date ·
          what it was about · what's next · saved notes · notes box. Email/phone are plain text. */}
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-2 text-[17px] leading-snug sm:grid-cols-[250px_1fr]">
        <dt className={LABEL}>Who was in the email</dt>
        <dd className="text-neutral-100">{namesOnly(c.people) || "—"}</dd>
        {c.contact_email && (
          <>
            <dt className={LABEL}>{who}&apos;s email</dt>
            <dd className="break-all text-neutral-100 select-all">{c.contact_email}</dd>
          </>
        )}
        {phone && (
          <>
            <dt className={LABEL}>{who}&apos;s phone</dt>
            <dd className="text-neutral-100">{phone}</dd>
          </>
        )}
        <dt className={LABEL}>Whose email was it in</dt>
        <dd className="text-neutral-100">{c.mailbox}&apos;s email</dd>
        <dt className={LABEL}>Date of last email</dt>
        <dd className="text-neutral-100">{fdate(c.email_date)}</dd>
        <dt className={LABEL}>What the email was about</dt>
        <dd className="text-neutral-100">{c.what_happened}</dd>
        <dt className={LABEL}>What&apos;s next to do</dt>
        <dd className="rounded-lg bg-white/[0.04] px-2.5 py-1 font-semibold text-neutral-50">{c.still_to_do}</dd>
        {savedNotes.length > 0 && (
          <>
            <dt className={LABEL}>Saved Notes:</dt>
            <dd className="flex flex-col gap-1 text-neutral-100">
              {savedNotes.map((n) => (
                <div key={n.id}>
                  {n.author_name || "Note"} - {shortDate(n.created_at)} - {n.note}
                </div>
              ))}
            </dd>
          </>
        )}
        <dt className={`pt-2 ${LABEL}`}>Notes</dt>
        <dd>
          <textarea
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setMsg(null);
            }}
            onBlur={saveNote}
            rows={2}
            placeholder="Type a note here — it saves when you click away"
            aria-label={`Notes for ${chainName} — ${c.subject}`}
            className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-[17px] text-neutral-100 placeholder:text-neutral-500 focus:border-[#6abc46] focus:outline-none"
          />
        </dd>
      </dl>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className={`text-base ${msg?.bad ? "text-red-300" : "text-[#9edc7f]"}`}>{msg?.text ?? ""}</span>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={fwd === "busy"} onClick={forward} className={SOFT_BTN.replace("min-h-10", "min-h-11").replace("text-sm", "text-base")}>
            ✉ {fwd === "busy" ? "Forwarding…" : "Forward to me"}
          </button>
        {c.status === "completed" ? (
          <span className={`text-base ${MUTED}`}>
            Completed{c.completed_at ? ` ${fdate(c.completed_at)}` : ""}
            {c.completed_by_name ? ` by ${c.completed_by_name}` : ""}
          </span>
        ) : (
          <button type="button" disabled={busy} onClick={complete} className={GREEN_BTN.replace("min-h-10", "min-h-11").replace("text-sm", "text-base")}>
            ✓ {busy ? "Saving…" : "Done?"}
          </button>
        )}
        </div>
      </div>
    </div>
  );
}

// '"Patricia Wilson" <patricia.wilson@albertsons.com>' → 'Patricia Wilson' (names only).
function namesOnly(s: string | null): string | null {
  if (!s) return s;
  return s.replace(/"?([^"<>,]+?)"?\s*<[^<>]+>/g, "$1").replace(/\s{2,}/g, " ").trim();
}

// 12/3/26 — the date on a saved note.
function shortDate(iso: string) {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}/${String(d.getFullYear()).slice(-2)}`;
}

// The small "Close ▲" button in a block's top-right corner (Chad, 2026-12-03:
// "something here in the corner, that allows us to collapse each block").
function CloseButton({ id, onClick }: { id: string; onClick: () => void }) {
  return (
    <button id={id} type="button" onClick={onClick} className={SOFT_BTN}>
      Close ▲
    </button>
  );
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------
export default function ChainsDashboardClient({ viewerName }: { viewerName: string | null }) {
  const supabase = useMemo(() => createClient(), []);
  const [ov, setOv] = useState<DashOverview | null>(null);
  const [rows, setRows] = useState<SummaryRow[] | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [classChains, setClassChains] = useState<ClassChain[]>([]);
  const [contacts, setContacts] = useState<ClassContact[]>([]);
  const [convs, setConvs] = useState<Conversation[] | null>(null);
  const [convNotes, setConvNotes] = useState<ConvNote[]>([]);
  const [seen, setSeen] = useState<Map<string, string>>(new Map()); // when I last saw each conversation (New email tag)
  const [err, setErr] = useState<string | null>(null);
  const [convErr, setConvErr] = useState<string | null>(null);
  const [pick, setPick] = useState<ConvStatus | "all" | null>(null); // Chain Conversations: closed until a button is clicked
  const [dist, setDist] = useState<string | null>(null); // Chain Summary: closed until a distributor is clicked
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "ce_all", desc: true });
  const [open, setOpen] = useState<string | null>(null); // chain page
  const [chainList, setChainList] = useState<"mandate" | "flex" | null>(null); // Chain Mandates / Authorizations pop-up
  const mandatesNew = useNewFeature("feature:chains-dashboard-mandates");
  const authsNew = useNewFeature("feature:chains-dashboard-authorizations");

  // Each block shows as soon as its own data is in (Chad 15:55: "it took a very
  // long time to show the chain summary section") — nothing waits on the slowest.
  const load = useCallback(async () => {
    const summary = supabase.rpc("sales_chain_summary", { p_distributors: null }).then((s) => {
      if (s.error) setErr(s.error.message);
      if (s.data) {
        const d = s.data as { as_of: string; rows: SummaryRow[] };
        setRows(d.rows);
        setAsOf(d.as_of);
      }
    });
    const overview = supabase.rpc("sales_dash_overview").then((o) => {
      if (o.error) setErr(o.error.message);
      if (o.data) setOv(o.data as DashOverview);
    });
    const conversations = Promise.all([
      supabase.from("sales_chain_class").select("id, chain, tier, notes").order("chain"),
      supabase.from("sales_chain_class_contacts").select("id, chain_id, name, title, email, phone, notes, sort").order("sort"),
      supabase
        .from("sales_chain_conversations")
        .select("id, chain_id, email_date, mailbox, people, subject, what_happened, still_to_do, status, notes, completed_at, completed_by_name, contact_name, contact_email, contact_phone, new_email_at, new_email_from, new_email_subject")
        .order("email_date", { ascending: false }),
      supabase.from("sales_chain_conversation_notes").select("id, conversation_id, note, author_name, created_at").order("created_at"),
      supabase.from("sales_chain_conversation_seen").select("conversation_id, seen_at"),
    ]).then(([cc, ct, cv, cn, sn]) => {
      setClassChains((cc.data as ClassChain[]) ?? []);
      setContacts((ct.data as ClassContact[]) ?? []);
      setConvErr(cv.error ? cv.error.message : null);
      setConvNotes((cn.data as ConvNote[]) ?? []);
      setSeen(new Map(((sn.data as { conversation_id: string; seen_at: string }[]) ?? []).map((x) => [x.conversation_id, x.seen_at])));
      setConvs(cv.error ? [] : ((cv.data as Conversation[]) ?? []));
    });
    await Promise.all([summary, overview, conversations]);
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load]);

  // A chain from the address (?chain=…) opens its page.
  useEffect(() => {
    try {
      const c = new URLSearchParams(window.location.search).get("chain");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read the address once after load
      if (c) setOpen(c);
    } catch {
      // ignore
    }
  }, []);
  const openChain = (c: string | null) => {
    setOpen(c);
    try {
      const u = new URL(window.location.href);
      if (c) u.searchParams.set("chain", c);
      else u.searchParams.delete("chain");
      window.history.replaceState(null, "", u.toString());
    } catch {
      // ignore
    }
    window.scrollTo({ top: 0 });
  };

  const resolved = useMemo(() => (ov ? resolveLists(ov) : null), [ov]);

  // Current distributors, biggest first (same list as the Gap Report's "Current").
  // Current distributors, biggest first — taken from the Chain Summary numbers
  // themselves, so the buttons don't wait for the big sales overview.
  const dists = useMemo(() => {
    const tot = new Map<string, number>();
    for (const r of rows ?? []) {
      if (r.distributor === "(none)" || isFormerDistributor(r.distributor)) continue;
      tot.set(r.distributor, (tot.get(r.distributor) ?? 0) + Number(r.ce_all));
    }
    return [...tot.entries()].sort((a, b) => b[1] - a[1]).map(([d]) => d);
  }, [rows]);

  // Authorized items per chain: lines on its Chain Authorizations + Chain Mandates lists.
  const authCount = useMemo(() => {
    const m = new Map<string, number>();
    if (!ov || !resolved) return m;
    const add = (type: "mandate" | "auth", chainId: string) => {
      const c = resolved.chainOf.get(`${type}:${chainId}`)?.chain;
      if (c) m.set(c, (m.get(c) ?? 0) + 1);
    };
    for (const it of ov.mandate_items) add("mandate", it.chain_id);
    for (const it of ov.auth_items) add("auth", it.chain_id);
    return m;
  }, [ov, resolved]);

  // Chain Classification chain ↔ our chain name (e.g. "Raley's" ↔ RALEYS).
  const classFor = useMemo(() => {
    const m = new Map<string, ClassChain>();
    if (!ov) return m;
    for (const c of classChains) {
      const ours = guessChain(c.chain, ov.chains);
      if (ours && !m.has(ours)) m.set(ours, c);
    }
    return m;
  }, [ov, classChains]);
  const classById = useMemo(() => new Map(classChains.map((c) => [c.id, c])), [classChains]);

  // Chain Summary lines for the picked distributor (All = every current distributor added together).
  const lines = useMemo<Line[]>(() => {
    if (!rows || !dist) return [];
    const use = rows.filter((r) => (dist === ALL ? dists.includes(r.distributor) : r.distributor === dist));
    const by = new Map<string, Line>();
    for (const r of use) {
      const l = by.get(r.chain) ?? { chain: r.chain, stores: 0, buying: 0, auth: ov ? (authCount.get(r.chain) ?? null) : undefined, buying60: 0, ce12: 0, ce_all: 0 };
      l.stores += Number(r.stores);
      l.buying += Number(r.buying);
      l.buying60 += Number(r.buying60);
      l.ce12 += Number(r.ce12);
      l.ce_all += Number(r.ce_all);
      by.set(r.chain, l);
    }
    const out = [...by.values()];
    const val = (l: Line) => (sort.key === "chain" ? l.chain : sort.key === "auth" ? (l.auth ?? -1) : l[sort.key]);
    out.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const c = typeof x === "string" ? x.localeCompare(String(y)) : (x as number) - (y as number);
      return (sort.desc ? -c : c) || a.chain.localeCompare(b.chain);
    });
    return out;
  }, [rows, dist, dists, authCount, sort, ov]);
  const total = useMemo(
    () => lines.reduce((t, l) => ({ stores: t.stores + l.stores, buying: t.buying + l.buying, buying60: t.buying60 + l.buying60, ce12: t.ce12 + l.ce12, ce_all: t.ce_all + l.ce_all }), { stores: 0, buying: 0, buying60: 0, ce12: 0, ce_all: 0 }),
    [lines],
  );

  const counts = useMemo(() => {
    const c: Record<ConvStatus, number> = { behind: 0, follow_up: 0, in_progress: 0, completed: 0 };
    for (const x of convs ?? []) c[x.status]++;
    return c;
  }, [convs]);
  const shownConvs = useMemo(
    () =>
      !pick || !convs
        ? []
        : convs
            .filter((c) => pick === "all" || c.status === pick)
            .sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.email_date.localeCompare(a.email_date)),
    [convs, pick],
  );
  const notesOf = useMemo(() => {
    const m = new Map<string, ConvNote[]>();
    for (const n of convNotes) m.set(n.conversation_id, [...(m.get(n.conversation_id) ?? []), n]);
    return m;
  }, [convNotes]);
  const addNote = (n: ConvNote) => setConvNotes((ns) => [...ns, n]);
  const isNew = useCallback((c: Conversation) => !!c.new_email_at && (!seen.get(c.id) || seen.get(c.id)! < c.new_email_at), [seen]);
  const markSeen = useCallback((id: string) => setSeen((m) => new Map(m).set(id, new Date().toISOString())), []);
  // Unseen new emails per button (red number on the button — Chad 15:52: "i cant
  // tell if its in behind, needs follow up, in progress, or completed").
  const newCounts = useMemo(() => {
    const c: Record<ConvStatus | "all", number> = { behind: 0, follow_up: 0, in_progress: 0, completed: 0, all: 0 };
    for (const x of convs ?? [])
      if (isNew(x)) {
        c[x.status]++;
        c.all++;
      }
    return c;
  }, [convs, isNew]);
  // Phone from Chain Classification "Who to call" when the email signature had none.
  const phoneFor = useCallback(
    (c: Conversation) => {
      const em = c.contact_email?.split(" ")[0].toLowerCase();
      const nm = c.contact_name?.toLowerCase();
      const k = contacts.find((x) => x.phone && ((em && x.email?.toLowerCase() === em) || (nm && x.name?.trim().toLowerCase() === nm)));
      return k?.phone ?? null;
    },
    [contacts],
  );
  const updateConv = (patch: Partial<Conversation> & { id: string }) => setConvs((cs) => (cs ?? []).map((c) => (c.id === patch.id ? { ...c, ...patch } : c)));

  const makeSummaryFile = async () =>
    dist
      ? buildFile(
          [
            {
              name: dist,
              cols: [
                { header: "Chain", width: 36 },
                { header: "Stores", width: 12 },
                { header: "Buying", width: 12 },
                { header: "Authorized items", width: 19 },
                { header: "Buying now (last 60 days)", width: 27 },
                { header: "CEs last 12 months", width: 21 },
                { header: "CEs all time", width: 16 },
              ],
              rows: lines.map((l) => [l.chain, l.stores, l.buying, l.auth ?? "", l.buying60, Math.round(l.ce12), Math.round(l.ce_all)]),
              total: ["Total", total.stores, total.buying, "", total.buying60, Math.round(total.ce12), Math.round(total.ce_all)],
            },
          ],
          `Chain Summary - ${dist} - ${asOf ? fdate(asOf).replace(/\//g, "-") : "today"}.xlsx`,
        )
      : Promise.resolve(null);

  const hour = new Date().getHours();
  const hello = `${hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}${viewerName ? `, ${viewerName.split(" ")[0]}` : ""}`;

  return (
    <div className="flex flex-col gap-5 p-6">
      {/* Title + greeting, with the Drop Box — half its old height, a third of the
          width (2026-12-04, per Chad's screenshot). */}
      {/* Drop Box centered across the page (Chad 2026-12-04: "didnt i put it in
          the middle of my picture"); stacks under the title on narrow screens. */}
      <div className="flex flex-col gap-4 lg:grid lg:items-center lg:gap-6" style={{ gridTemplateColumns: "1fr minmax(340px, 33.333%) 1fr" }}>
        <div>
          <h1 className="text-3xl font-bold text-neutral-100">Chains Dashboard</h1>
          <span className={`${HOWTO} mt-2`}>
            {hello}
            {asOf ? ` · sales through ${fdate(asOf)}` : ""}
          </span>
        </div>
        <div className="w-full">
          <DistributorFilesBox dist={DROP_NAME} slug={DROP_SLUG} viewerName={viewerName} look="hole" compact title="Chains Drop Box" featureId="feature:chains-dashboard-drop-box" />
        </div>
      </div>

      {err && <p className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</p>}

      {open && ov ? (
        <ChainPage
          key={open}
          supabase={supabase}
          chain={open}
          ov={ov}
          resolved={resolved}
          rows={rows ?? []}
          dists={dists}
          cls={classFor.get(open) ?? null}
          contacts={contacts}
          convs={convs ?? []}
          viewerName={viewerName}
          asOf={asOf}
          onBack={() => openChain(null)}
          onConvSaved={updateConv}
          notesOf={notesOf}
          phoneFor={phoneFor}
          isNew={isNew}
          onSeen={markSeen}
          onNoteAdded={addNote}
          onNotesSaved={load}
        />
      ) : (
        <>
          {/* Chain Mandates / Chain Authorizations buttons, then the chains search
              bar — both right above Chain Conversations (2026-12-08, per Chad). */}
          <div className="flex flex-wrap items-center gap-3">
            {(
              [
                { k: "mandate" as const, label: "Chain Mandates", nf: mandatesNew },
                { k: "flex" as const, label: "Chain Authorizations", nf: authsNew },
              ]
            ).map(({ k, label, nf }) => (
              <button
                key={k}
                id={`chains-list-${k}`}
                type="button"
                onClick={() => {
                  setChainList(k);
                  nf.dismiss();
                }}
                className={GREEN_BTN}
              >
                {label}
                {nf.isNew && <NewBadge inline />}
              </button>
            ))}
          </div>
          <ChainStoreSearch supabase={supabase} />

          {/* Chain Conversations — closed until a button is clicked */}
          <section className={`${CARD} flex flex-col gap-3`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-bold text-neutral-100">Chain Conversations</h2>
              {pick && <CloseButton id="chains-conv-close" onClick={() => setPick(null)} />}
            </div>
            <span className={HOWTO}>Click a button to see those conversations. They come from our emails with the chains.</span>
            {convErr ? (
              <p className="text-sm text-red-300">Couldn&apos;t load the conversations: {convErr}</p>
            ) : (
              <div className="flex flex-wrap gap-3">
                {[...STATUS, { key: "all" as const, label: "All", rgb: "255,255,255", text: "#f2f6f4" }].map((b) => {
                  const on = pick === b.key;
                  const n = b.key === "all" ? (convs?.length ?? 0) : counts[b.key];
                  return (
                    <button
                      key={b.key}
                      id={`chains-conv-${b.key}`}
                      type="button"
                      onClick={() => setPick(on ? null : b.key)}
                      className={`${PILL} ${on ? "fcb-selected bg-gradient-to-r" : ""}`}
                      style={{
                        color: b.text,
                        borderColor: b.key === "all" ? undefined : `rgba(${b.rgb},.5)`,
                        ...(on
                          ? {
                              backgroundImage: `linear-gradient(90deg, rgba(${b.rgb},.28), rgba(${b.rgb},.06))`,
                              boxShadow: `inset 0 1px 0 rgba(255,255,255,.24), inset 0 -3px 0 rgba(0,0,0,.35), 0 4px 0 -1px rgba(0,0,0,.9), 0 0 26px rgba(${b.rgb},.25)`,
                            }
                          : {}),
                      }}
                    >
                      {b.label}
                      <span className="rounded-full bg-white/10 px-2 py-px text-[13px]">{convs ? n : "…"}</span>
                      {newCounts[b.key] > 0 && (
                        <span
                          className="inline-flex min-w-[1.4rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[12px] font-bold leading-5 text-white"
                          title={`${newCounts[b.key]} new email${newCounts[b.key] === 1 ? "" : "s"}`}
                        >
                          {newCounts[b.key]}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            {pick && convs && (
              <div className="mt-1 flex flex-col gap-3">
                {!shownConvs.length ? (
                  <p className={`text-sm ${MUTED}`}>Nothing here.</p>
                ) : (
                  shownConvs.map((c) => (
                    <ConversationCard
                      key={`${c.id}-${c.status}`}
                      supabase={supabase}
                      c={c}
                      chainName={classById.get(c.chain_id)?.chain ?? "Chain"}
                      viewerName={viewerName}
                      savedNotes={notesOf.get(c.id) ?? []}
                      phoneOnFile={phoneFor(c)}
                      isNew={isNew(c)}
                      onSeen={markSeen}
                      onSaved={updateConv}
                      onNoteAdded={addNote}
                    />
                  ))
                )}
              </div>
            )}
          </section>

          {/* Chain Summary — closed until a distributor is clicked */}
          <section className={`${CARD} flex flex-col gap-3`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-bold text-neutral-100">Chain Summary</h2>
              {dist && (
                <div className="flex flex-wrap items-center gap-2">
                  {lines.length > 0 && <DownloadMenu id="chains-summary-download" make={makeSummaryFile} />}
                  <CloseButton id="chains-summary-close" onClick={() => setDist(null)} />
                </div>
              )}
            </div>
            <span className={HOWTO}>Pick a distributor to see its chains.</span>
            <div className="flex flex-wrap items-stretch gap-3">
              <button
                id="chains-dist-all"
                type="button"
                onClick={() => setDist(dist === ALL ? null : ALL)}
                className={`${PILL} ${dist === ALL ? "border-[#6abc46]/45 fcb-selected bg-gradient-to-r from-[#6abc46]/25 to-[#6abc46]/5 text-neutral-50" : "border-[#56615b] bg-[#26302b] font-extrabold text-neutral-50"}`}
              >
                {ALL}
              </button>
              <span className="mx-1 w-px self-stretch bg-neutral-700" aria-hidden="true" />
              {dists.map((d) => (
                <button
                  key={d}
                  id={`chains-dist-${d}`}
                  type="button"
                  onClick={() => setDist(dist === d ? null : d)}
                  className={`${PILL} ${dist === d ? "border-[#6abc46]/45 fcb-selected bg-gradient-to-r from-[#6abc46]/25 to-[#6abc46]/5 text-neutral-50" : "border-neutral-700 text-neutral-200"}`}
                >
                  {d}
                </button>
              ))}
            </div>
            {dist &&
              (!rows ? (
                <p className={`text-sm ${MUTED}`}>Loading…</p>
              ) : !lines.length ? (
                <p className={`text-sm ${MUTED}`}>No chain stores for {dist}.</p>
              ) : (
                <>
                  {dist === ALL && <p className={`text-sm ${MUTED}`}>Every distributor added together — each chain shows once.</p>}
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-[15px]">
                      <thead>
                        <tr className="border-b border-neutral-700 text-neutral-400">
                          {COLS.map((c, i) => {
                            const on = sort.key === c.key;
                            return (
                              <th key={c.key} title={c.hover} className={`px-2 py-2 font-semibold ${i === 0 ? "text-left" : "text-right"}`}>
                                <button
                                  type="button"
                                  onClick={() => setSort((s) => (s.key === c.key ? { key: c.key, desc: !s.desc } : { key: c.key, desc: c.key !== "chain" }))}
                                  className={`inline-flex items-center gap-1 hover:text-neutral-100 ${on ? "text-[#9edc7f]" : ""}`}
                                >
                                  {c.label}
                                  <span className={on ? "" : "text-neutral-600"}>{on ? (sort.desc ? "▼" : "▲") : "↕"}</span>
                                </button>
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l) => (
                          <tr key={l.chain} className="border-b border-neutral-800/70 hover:bg-neutral-900">
                            <td className="px-2 py-2">
                              <button type="button" onClick={() => openChain(l.chain)} className="text-left font-semibold text-[#9edc7f] hover:underline">
                                {l.chain}
                              </button>
                            </td>
                            {([l.stores, l.buying, l.auth, l.buying60, l.ce12, l.ce_all] as (number | null | undefined)[]).map((v, i) => (
                              <td key={i} className={`px-2 py-2 text-right tabular-nums ${v == null || Number(v) === 0 ? "text-neutral-600" : "text-neutral-100"}`}>
                                {v === undefined ? "…" : v === null ? "—" : whole(v)}
                              </td>
                            ))}
                          </tr>
                        ))}
                        <tr className="font-bold text-neutral-100">
                          <td className="px-2 py-2.5">Total</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{whole(total.stores)}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{whole(total.buying)}</td>
                          <td />
                          <td className="px-2 py-2.5 text-right tabular-nums">{whole(total.buying60)}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{whole(total.ce12)}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{whole(total.ce_all)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <span className={HOWTO}>Click a column name to sort by it. Click a green chain to open its page.</span>
                </>
              ))}
          </section>
        </>
      )}

      {chainList && <ChainListPopup supabase={supabase} kind={chainList} ov={ov} resolved={resolved} dists={dists} onClose={() => setChainList(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chains search bar → chain STORES (2026-12-08, per Chad: "i dont want it to
// search conversations, i want it to search actual stores like it does in the
// distributor sections, so we can see which are buying, last buy date" … "we
// will only be typing in the store name, like bevmo" … "we also want to click
// on any of those stores, and have it show their data").
// Type a chain name (2+ letters) → every store of that chain at our current
// distributors: store, city, distributor, Buying / Not buying (bought in the
// last 90 days — Chain Summary rule) and last buy. Buying stores first. Click
// a store → the same account pop-up as the distributor pages.
// SQL: sql/chains_store_search.sql (chains_store_search; the pop-up's
// sales_territory_account also opens chain stores for Chains Dashboard).
// ---------------------------------------------------------------------------
interface ChainStoreRow {
  outlet_id: string;
  chain: string;
  name: string | null;
  city: string | null;
  address: string | null;
  premise: string | null;
  distributor: string;
  last_buy: string | null;
  buying: boolean;
}

function ChainStoreSearch({ supabase }: { supabase: ReturnType<typeof createClient> }) {
  const isNew = useNewFeature("feature:chains-dashboard-store-search");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<ChainStoreRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [hi, setHi] = useState(0);
  const [show, setShow] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const term = q.trim();

  useEffect(() => {
    if (term.length < 2) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc("chains_store_search", { p_q: term });
      if (cancelled) return;
      if (error) {
        setErr(error.message);
        setRows([]);
      } else {
        setErr(null);
        // Current distributors only (same as the Chain Summary); Buying stores first.
        const list = (((data as { rows: ChainStoreRow[] } | null)?.rows ?? []) as ChainStoreRow[]).filter(
          (r) => r.distributor !== "(none)" && !isFormerDistributor(r.distributor),
        );
        list.sort((a, b) => Number(b.buying) - Number(a.buying) || (a.name ?? "").localeCompare(b.name ?? "", undefined, { numeric: true }));
        setRows(list);
        setHi(0);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [supabase, term]);

  const pick = (r: ChainStoreRow) => {
    isNew.dismiss();
    setShow(false);
    setOpenId(r.outlet_id);
  };
  const found = term.length >= 2 ? rows : null;

  return (
    <div className="relative w-full max-w-[760px]">
      {/* Same search bar look as the distributor pages (Chad's pick, 2026-12-04). */}
      <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-4 top-[25px] h-5 w-5 -translate-y-1/2 text-[#cfd8d2]" fill="none" stroke="currentColor" strokeWidth="2.3" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        id="chains-search"
        type="search"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setShow(true);
        }}
        onFocus={() => {
          setShow(true);
          // New! goes away as soon as the bar is clicked into (Chad 2026-12-08:
          // "it needs to go away as soon as i click in that search bar").
          isNew.dismiss();
        }}
        onBlur={() => setTimeout(() => setShow(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "Escape") return setShow(false);
          if (!found?.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setHi((h) => Math.min(h + 1, found.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHi((h) => Math.max(h - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (found[hi]) pick(found[hi]);
          }
        }}
        placeholder="Search chains — type a chain name, like BevMo"
        aria-label="Search chain stores"
        autoComplete="off"
        style={{ background: "#1a211d" }}
        className={`h-[50px] w-full rounded-xl border border-white/35 pl-12 text-[15px] font-medium text-neutral-50 placeholder:text-[#aab4ae] focus:!border-[#6abc46] focus:outline-none ${isNew.isNew ? "pr-[190px]" : "pr-[120px]"}`}
      />
      {isNew.isNew && (
        <span className="pointer-events-none absolute right-[112px] top-[25px] -translate-y-1/2">
          <NewBadge inline />
        </span>
      )}
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setShow(true);
          isNew.dismiss();
        }}
        className="absolute right-[5px] top-[5px] h-[40px] rounded-[9px] border border-[#6abc46]/45 bg-gradient-to-r from-[#6abc46]/30 to-[#6abc46]/10 px-5 text-sm font-semibold text-neutral-50"
        style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,.22), inset 0 -3px 0 rgba(0,0,0,.35), 0 3px 0 -1px rgba(0,0,0,.8)" }}
      >
        Search
      </button>
      {show && term.length >= 2 && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-[420px] overflow-y-auto rounded-xl border border-neutral-800 bg-neutral-950 shadow-2xl">
          {err ? (
            <p className="px-4 py-3 text-sm text-red-300">{err}</p>
          ) : !found ? (
            <p className={`px-4 py-3 text-sm ${MUTED}`}>Searching…</p>
          ) : !found.length ? (
            <p className={`px-4 py-3 text-sm ${MUTED}`}>No chain stores match &ldquo;{term}&rdquo;.</p>
          ) : (
            found.map((r, i) => (
              <button
                key={r.outlet_id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHi(i)}
                onClick={() => pick(r)}
                className={`flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-neutral-800/60 px-4 py-2.5 text-left first:border-t-0 ${i === hi ? "bg-[#6abc46]/10" : ""}`}
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[15px] font-semibold text-neutral-100">{r.name ?? "(no name)"}</span>
                  <span className={`text-[13px] ${MUTED}`}>{[r.city, r.distributor].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="flex items-center gap-3">
                  <span
                    className="rounded-full border px-2.5 py-0.5 text-[12px] font-semibold"
                    style={
                      r.buying
                        ? { color: "#9edc7f", borderColor: "rgba(106,188,70,.45)", background: "rgba(106,188,70,.12)" }
                        : { color: "#f0a63c", borderColor: "rgba(240,166,60,.45)", background: "rgba(240,166,60,.10)" }
                    }
                  >
                    {r.buying ? "Buying" : "Not buying"}
                  </span>
                  <span className={`whitespace-nowrap text-[13px] ${MUTED}`}>{r.last_buy ? `Last buy ${fdate(r.last_buy)}` : "No buys on record"}</span>
                </span>
              </button>
            ))
          )}
        </div>
      )}
      {openId && <AccountPopup supabase={supabase} outletId={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chain Mandates / Chain Authorizations pop-up (2026-12-08, per Chad) — the
// distributor pages' All Chain Mandates / Chain Authorizations lists, but for
// every current distributor at once. Every chain store with items of that kind
// (Mandate = Chain Mandates must-carry, Flex = Chain Authorizations; a
// store-number mandate counts as Flex for the other stores — Gap Report rule),
// how many it's buying (bought in the last 90 days) and what's missing. One
// database call for all chains (lib/salesGapMany.ts).
// ---------------------------------------------------------------------------
interface ListLine {
  product: string;
  size: string;
  buying: boolean;
  lastBuy: string | null;
  ce90: number;
  ce12: number;
}
interface ListRow {
  chain: string;
  store: GapStore;
  lines: ListLine[];
  buying: number;
}

function ChainListPopup({
  supabase,
  kind,
  ov,
  resolved,
  dists,
  onClose,
}: {
  supabase: ReturnType<typeof createClient>;
  kind: "mandate" | "flex";
  ov: DashOverview | null;
  resolved: ReturnType<typeof resolveLists> | null;
  dists: string[];
  onClose: () => void;
}) {
  const title = kind === "mandate" ? "Chain Mandates" : "Chain Authorizations";
  const what = kind === "mandate" ? "must-carry (Chain Mandates)" : "authorized (Chain Authorizations)";
  const [rows, setRows] = useState<ListRow[] | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!ov || !resolved || !dists.length) return;
    let cancelled = false;
    (async () => {
      const ours = new Set(ov.chains.map((c) => c.chain));
      const chains = [...resolved.rules.keys()].filter((c) => ours.has(c)).sort();
      const all = chains.length ? await loadGapStores(supabase, chains, null) : {};
      if (cancelled) return;
      const out: ListRow[] = [];
      let as: string | null = null;
      for (const chain of chains) {
        const { data, error } = all[chain] ?? { data: null, error: null };
        if (error) {
          setErr(error);
          setRows([]);
          return;
        }
        if (!data) continue;
        as = data.as_of;
        const rules = resolved.rules.get(chain);
        if (!rules) continue;
        const keys = new Set<string>([...rules.mandate.keys(), ...rules.flex, ...rules.picked.keys()]);
        for (const r of buildStoreReports(data, rules)) {
          if (!dists.includes(r.store.distributor)) continue; // current distributors only
          const byKey = new Map([...r.carried, ...r.gaps].map((l) => [l.key, l]));
          const lines: ListLine[] = [];
          for (const k of keys) {
            if (statusFor(rules, k, r.store.store_no) !== kind) continue;
            const l = byKey.get(k);
            const { product, size } = splitKey(k);
            lines.push({ product, size, buying: !!l?.carried, lastBuy: l?.lastBuy ?? null, ce90: l?.ce90 ?? 0, ce12: l?.ce12 ?? 0 });
          }
          if (!lines.length) continue;
          lines.sort((a, b) => Number(a.buying) - Number(b.buying) || a.product.localeCompare(b.product));
          out.push({ chain, store: r.store, lines, buying: lines.filter((l) => l.buying).length });
        }
      }
      out.sort((a, b) => b.lines.length - b.buying - (a.lines.length - a.buying) || a.store.name.localeCompare(b.store.name));
      setErr(null);
      setAsOf(as);
      setRows(out);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, kind, ov, resolved, dists]);

  const prem = (s: GapStore) => {
    const p = (s.premise ?? "").toLowerCase();
    return p.startsWith("on") ? "On-premise" : p.startsWith("off") ? "Off-premise" : "";
  };
  const totalItems = (rows ?? []).reduce((t, r) => t + r.lines.length, 0);
  const totalBuying = (rows ?? []).reduce((t, r) => t + r.buying, 0);

  const doExport = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      await exportSheets(`${title} - all distributors - ${asOf ?? ""}.xlsx`, [
        {
          name: title,
          title: `${title} — all distributors (buying = bought in the last ${CARRIED_DAYS} days${asOf ? `, sales through ${asOf}` : ""})`,
          cols: [
            { header: "Chain", key: "chain", width: 18 },
            { header: "Store", key: "store", width: 32 },
            { header: "City", key: "city", width: 18 },
            { header: "Distributor", key: "dist", width: 16 },
            { header: "Premise", key: "premise", width: 12 },
            { header: "Item", key: "item", width: 34 },
            { header: "Status", key: "status", width: 10 },
            { header: "Last buy", key: "last_buy", width: 12 },
            { header: "CEs last 90 days", key: "ce90" },
            { header: "CEs last 12 months", key: "ce12" },
          ],
          rows: rows.flatMap((r) =>
            r.lines.map((l) => ({
              chain: r.chain,
              store: r.store.name,
              city: r.store.city ?? "",
              dist: r.store.distributor,
              premise: prem(r.store),
              item: `${l.product} ${l.size}`.trim(),
              status: l.buying ? "Buying" : "Missing",
              last_buy: l.lastBuy ?? "",
              ce90: l.ce90,
              ce12: l.ce12,
            })),
          ),
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`${title} · All distributors`}
      sub={`Chain stores with ${what} items, every distributor — buying = bought in the last ${CARRIED_DAYS} days. Stores missing the most items are at the top.`}
      onClose={onClose}
      actions={rows && rows.length > 0 ? <ExportButton onClick={doExport} busy={busy} /> : undefined}
    >
      {err ? (
        <p className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</p>
      ) : !rows ? (
        <p className={`py-4 text-sm ${MUTED}`}>Checking chain stores…</p>
      ) : rows.length === 0 ? (
        <p className={`py-4 text-sm ${MUTED}`}>No chain stores have {what} items.</p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-[13px] text-neutral-300">
            {rows.length} {rows.length === 1 ? "store" : "stores"} · buying {totalBuying} of {totalItems} listed items · missing {totalItems - totalBuying}
          </p>
          <div className="flex max-h-[60vh] flex-col divide-y divide-neutral-900 overflow-y-auto rounded-lg border border-neutral-800">
            {rows.map((r) => {
              const missing = r.lines.filter((l) => !l.buying);
              return (
                <div key={`${r.chain}|${r.store.outlet_id}`} className="flex w-full items-start justify-between gap-3 px-3 py-2.5">
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm text-neutral-100">
                      {r.store.name}
                      {r.store.city ? <span className={MUTED}> · {r.store.city}</span> : null}
                    </span>
                    <span className={`text-[12px] ${MUTED}`}>
                      {[r.chain, r.store.distributor, prem(r.store)].filter(Boolean).join(" · ")}
                      {missing.length ? (
                        <>
                          {" · "}
                          <span className="text-[#ffab9c]">Missing: {missing.map((l) => `${l.product} ${l.size}`.trim()).join(", ")}</span>
                        </>
                      ) : (
                        <span className="text-[#9edc7f]"> · Buying everything listed</span>
                      )}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end">
                    <span className={`text-sm font-semibold ${missing.length ? "text-[#ffab9c]" : "text-[#9edc7f]"}`}>
                      {r.buying} / {r.lines.length}
                    </span>
                    <span className={`text-[11px] ${MUTED}`}>buying</span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// One chain's page
// ---------------------------------------------------------------------------
function ChainPage({
  supabase,
  chain,
  ov,
  resolved,
  rows,
  dists,
  cls,
  contacts,
  convs,
  viewerName,
  asOf,
  onBack,
  onConvSaved,
  onNotesSaved,
  notesOf,
  phoneFor,
  isNew,
  onSeen,
  onNoteAdded,
}: {
  supabase: Supa;
  chain: string;
  ov: DashOverview;
  resolved: ReturnType<typeof resolveLists> | null;
  rows: SummaryRow[];
  dists: string[];
  cls: ClassChain | null;
  contacts: ClassContact[];
  convs: Conversation[];
  viewerName: string | null;
  asOf: string | null;
  onBack: () => void;
  onConvSaved: (patch: Partial<Conversation> & { id: string }) => void;
  notesOf: Map<string, ConvNote[]>;
  phoneFor: (c: Conversation) => string | null;
  isNew: (c: Conversation) => boolean;
  onSeen: (id: string) => void;
  onNoteAdded: (n: ConvNote) => void;
  onNotesSaved: () => void;
}) {
  const known = ov.chains.some((c) => c.chain === chain);
  const people = cls ? contacts.filter((k) => k.chain_id === cls.id) : [];
  const mine = cls ? convs.filter((c) => c.chain_id === cls.id).sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.email_date.localeCompare(a.email_date)) : [];
  const byDist = rows.filter((r) => r.chain === chain && dists.includes(r.distributor)).sort((a, b) => Number(b.ce_all) - Number(a.ce_all));
  const tot = byDist.reduce((t, r) => ({ stores: t.stores + Number(r.stores), buying: t.buying + Number(r.buying), buying60: t.buying60 + Number(r.buying60), ce12: t.ce12 + Number(r.ce12) }), { stores: 0, buying: 0, buying60: 0, ce12: 0 });

  // Stores missing items — the Gap Report's rules (must-carry, or other stores with the same distributor buying it).
  const [missing, setMissing] = useState<{ name: string; city: string; dist: string; items: string; must: number; gaps: number; last: string | null }[] | null>(null);
  const [missErr, setMissErr] = useState<string | null>(null);
  useEffect(() => {
    if (!known || !resolved) return;
    let cancelled = false;
    (async () => {
      const got = await loadGapStores(supabase, [chain], null);
      if (cancelled) return;
      const one = got[chain];
      if (!one?.data) {
        setMissErr(one?.error ?? "Couldn't load the stores.");
        return;
      }
      setMissErr(null);
      const reports = buildStoreReports(one.data, resolved.rules.get(chain)).filter((r) => r.gaps.length && dists.includes(r.store.distributor));
      setMissing(
        reports
          .map((r) => ({
            name: r.store.name,
            city: r.store.city ?? "",
            dist: r.store.distributor,
            items: r.gaps.map((g) => `${g.product} ${g.size}${g.status === "mandate" ? " (must carry)" : ""}`).join(", "),
            must: r.mandateGaps,
            gaps: r.gaps.length,
            last: r.store.last_buy_date,
          }))
          .sort((a, b) => b.must - a.must || b.gaps - a.gaps || a.name.localeCompare(b.name)),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, chain, known, resolved, dists]);

  const [notes, setNotes] = useState(cls?.notes ?? "");
  const [noteMsg, setNoteMsg] = useState<string | null>(null);
  const saveNotes = async () => {
    if (!cls || notes === (cls.notes ?? "")) return;
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase
      .from("sales_chain_class")
      .update({ notes: notes.trim() || null, updated_at: new Date().toISOString(), updated_by: u.user?.id ?? null })
      .eq("id", cls.id);
    setNoteMsg(error ? `Couldn't save: ${error.message}` : "Saved");
    if (!error) onNotesSaved();
  };

  const makeMissingFile = async () =>
    missing
      ? buildFile(
          [
            {
              name: chain,
              cols: [
                { header: "Store", width: 34 },
                { header: "City", width: 16 },
                { header: "Distributor", width: 16 },
                { header: "Missing items", width: 70 },
                { header: "Last bought anything", width: 22 },
              ],
              rows: missing.map((m) => [m.name, m.city, m.dist, m.items, m.last ? fdate(m.last) : "Never"]),
            },
          ],
          `${chain} - Stores missing items - ${asOf ? fdate(asOf).replace(/\//g, "-") : "today"}.xlsx`,
        )
      : null;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <button type="button" onClick={onBack} className={SOFT_BTN}>
          ← Back to the Chains Dashboard
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-3xl font-bold text-neutral-100">{chain}</h2>
        {cls && <TierTag tier={cls.tier} />}
      </div>
      {!known && <p className={`text-sm ${MUTED}`}>We don&apos;t have a chain called &quot;{chain}&quot;.</p>}

      <section className={CARD}>
        <H n={1}>Who to call</H>
        {!people.length ? (
          <p className={`text-sm ${MUTED}`}>No contact on file for this chain yet.</p>
        ) : (
          <div className="flex flex-col gap-4">
            {people.map((k) => (
              <div key={k.id}>
                <div className="text-base font-bold text-neutral-100">{k.name || "(no name)"}</div>
                {k.title && <div className={`text-sm ${MUTED}`}>{k.title}</div>}
                {k.notes && <div className={`text-sm ${MUTED}`}>{k.notes}</div>}
                <div className="mt-2 flex flex-wrap gap-2">
                  {k.email && (
                    <a href={`mailto:${k.email}`} className={GREEN_BTN}>
                      ✉ Email {k.email}
                    </a>
                  )}
                  {k.phone && (
                    <a href={`tel:${k.phone.replace(/[^\d+]/g, "")}`} className={SOFT_BTN}>
                      ☎ {k.phone}
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={CARD}>
        <H n={2}>Conversations</H>
        {!mine.length ? (
          <p className={`text-sm ${MUTED}`}>No conversations on file for this chain.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {mine.map((c) => (
              <ConversationCard
                key={`${c.id}-${c.status}`}
                supabase={supabase}
                c={c}
                chainName={cls?.chain ?? chain}
                viewerName={viewerName}
                savedNotes={notesOf.get(c.id) ?? []}
                phoneOnFile={phoneFor(c)}
                isNew={isNew(c)}
                onSeen={onSeen}
                onSaved={onConvSaved}
                onNoteAdded={onNoteAdded}
              />
            ))}
          </div>
        )}
      </section>

      <section className={CARD}>
        <H n={3}>How we&apos;re doing</H>
        {!byDist.length ? (
          <p className={`text-sm ${MUTED}`}>No stores for this chain at our current distributors.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-[15px]">
              <thead>
                <tr className="border-b border-neutral-700 text-neutral-400">
                  <th className="px-2 py-2 text-left font-semibold">Distributor</th>
                  <th className="px-2 py-2 text-right font-semibold">Stores</th>
                  <th className="px-2 py-2 text-right font-semibold">Buying</th>
                  <th className="px-2 py-2 text-right font-semibold">Buying now (last 60 days)</th>
                  <th className="px-2 py-2 text-right font-semibold">CEs last 12 months</th>
                </tr>
              </thead>
              <tbody>
                {byDist.map((r) => (
                  <tr key={r.distributor} className="border-b border-neutral-800/70">
                    <td className="px-2 py-2 text-neutral-100">{r.distributor}</td>
                    {[r.stores, r.buying, r.buying60, r.ce12].map((v, i) => (
                      <td key={i} className={`px-2 py-2 text-right tabular-nums ${Number(v) === 0 ? "text-neutral-600" : "text-neutral-100"}`}>
                        {whole(v)}
                      </td>
                    ))}
                  </tr>
                ))}
                {byDist.length > 1 && (
                  <tr className="font-bold text-neutral-100">
                    <td className="px-2 py-2.5">Total</td>
                    {[tot.stores, tot.buying, tot.buying60, tot.ce12].map((v, i) => (
                      <td key={i} className="px-2 py-2.5 text-right tabular-nums">
                        {whole(v)}
                      </td>
                    ))}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={CARD}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <H n={4}>Stores missing items</H>
          {missing && missing.length > 0 && <DownloadMenu id="chains-missing-download" make={makeMissingFile} />}
        </div>
        {missErr ? (
          <p className="text-sm text-red-300">{missErr}</p>
        ) : !missing ? (
          <p className={`text-sm ${MUTED}`}>Loading…</p>
        ) : !missing.length ? (
          <p className={`text-sm ${MUTED}`}>Every store is buying what it should.</p>
        ) : (
          <>
            <span className={`${HOWTO} mb-3`}>Items a store isn&apos;t buying that the chain requires (must carry), or that other stores in the chain with the same distributor are buying.</span>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-[15px]">
                <thead>
                  <tr className="border-b border-neutral-700 text-neutral-400">
                    <th className="px-2 py-2 text-left font-semibold">Store</th>
                    <th className="px-2 py-2 text-left font-semibold">Distributor</th>
                    <th className="px-2 py-2 text-left font-semibold">Missing</th>
                    <th className="px-2 py-2 text-right font-semibold">Last bought anything</th>
                  </tr>
                </thead>
                <tbody>
                  {missing.map((m) => (
                    <tr key={`${m.name}-${m.dist}`} className="border-b border-neutral-800/70 align-top">
                      <td className="px-2 py-2 text-neutral-100">
                        {m.name}
                        {m.city && <span className={`block text-sm ${MUTED}`}>{m.city}</span>}
                      </td>
                      <td className="px-2 py-2 text-neutral-200">{m.dist}</td>
                      <td className="px-2 py-2 text-neutral-200">{m.items}</td>
                      <td className={`px-2 py-2 text-right tabular-nums ${m.last ? "text-neutral-200" : "text-[#ffab9c]"}`}>{m.last ? fdate(m.last) : "Never"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className={CARD}>
        <H n={5}>Notes</H>
        {!cls ? (
          <p className={`text-sm ${MUTED}`}>Notes show here once this chain is added on Chain Classification.</p>
        ) : (
          <>
            <textarea
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
                setNoteMsg(null);
              }}
              onBlur={saveNotes}
              rows={4}
              placeholder="Type notes here — they save when you click away."
              aria-label="Notes"
              className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-[15px] text-neutral-100 placeholder:text-neutral-500 focus:border-[#6abc46] focus:outline-none"
            />
            {noteMsg && <p className={`mt-1 text-sm ${noteMsg === "Saved" ? "text-[#9edc7f]" : "text-red-300"}`}>{noteMsg}</p>}
          </>
        )}
      </section>
    </div>
  );
}
