"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { prettyAccountName } from "@/lib/email/mergeTags";
import NewBadge from "@/components/NewBadge";
import { useNewFeature } from "@/lib/newFeatures";
import { AccountDetailBody, useAccountDetail } from "@/components/DistributorPageClient";
import { ExportButton, exportSheets } from "@/components/SalesDashboardHome";

// Email Studio → Sent (added 2026-10-30, Phase 5; reworked the same day for
// ernie@ Gmail sending). Every email that went out, is going out, or is
// scheduled, with how it did. Sends go out a few at a time, 7am–6pm
// Pacific, up to 1,800 a day — "Waiting" is how many are still in line.
// Opens are approximate (Apple Mail and some others count every email as
// opened; some apps block images so opens never show). Bounces come back
// as bounce emails to the ernie@ inbox — add those addresses to
// do-not-email by hand on the Audience tab.
// Unsubscribed (2026-12-08, per Chad: "we need to be able to click on the
// unsubscribed count, and have it show who unsubscribed"): a count above 0 is
// a button that opens the list of who unsubscribed from that send, with each
// account's details right in that window (sales, contacts, last buy,
// check-ins — the same details as the account pop-up in the other sections).
// Recipients (2026-12-10, per Chad: "we need to click on the recipients number
// and see all the accounts it went to, and be able to export that list, it
// needs to be clickable like the unsubscribe number"): the Recipients number
// opens the list of everyone that send went to, with Export.

export type CampaignRow = {
  id: string;
  name: string;
  subject: string;
  status: "scheduled" | "sending" | "paused" | "cancelled" | "sent" | "partial" | "failed";
  scheduled_for: string | null;
  recipient_count: number;
  sent_count: number;
  failed_count: number;
  created_at: string;
  created_by_name: string | null;
  stats: {
    accepted: number;
    failed: number;
    opened: number;
    clicked: number;
    unsubscribed: number;
    waiting: number;
    skipped: number;
  } | null;
};

function fmt(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Los_Angeles",
  });
}

type UnsubRow = {
  id: string;
  email: string;
  name: string | null;
  business: string | null;
  outlet_id: string | null;
  unsubscribed_at: string;
};

/** Who unsubscribed from one send. */
function UnsubscribedWindow({ campaign, onClose }: { campaign: CampaignRow; onClose: () => void }) {
  const [supabase] = useState(() => createClient());
  const [rows, setRows] = useState<UnsubRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void supabase
      .from("email_sends")
      .select("id, email, name, business, outlet_id, unsubscribed_at")
      .eq("campaign_id", campaign.id)
      .not("unsubscribed_at", "is", null)
      .order("unsubscribed_at", { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) setErr(error.message);
        else setRows((data ?? []) as UnsubRow[]);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, campaign.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-950"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-neutral-800 px-4 py-3">
          <div>
            <h2 className="text-base font-semibold text-neutral-100">Unsubscribed</h2>
            <p className="text-xs text-neutral-500">
              {campaign.subject} · {campaign.name} · {fmt(campaign.created_at)}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-sm text-neutral-400 hover:text-neutral-100">
            Close
          </button>
        </div>
        <div className="overflow-y-auto">
          {err ? (
            <p className="px-4 py-6 text-sm text-red-300">Couldn&apos;t load the list: {err}</p>
          ) : !rows ? (
            <p className="px-4 py-6 text-sm text-neutral-500">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="px-4 py-6 text-sm text-neutral-500">Nobody unsubscribed from this email.</p>
          ) : (
            <div className="divide-y divide-neutral-800">
              {rows.map((r) => (
                <UnsubPerson key={r.id} row={r} supabase={supabase} />
              ))}
            </div>
          )}
        </div>
        <p className="border-t border-neutral-800 px-4 py-2 text-xs text-neutral-500">
          They&apos;re on Do Not Email now and won&apos;t get future emails.
        </p>
      </div>
    </div>
  );
}

type RecipientRow = {
  id: string;
  email: string;
  name: string | null;
  business: string | null;
  status: "queued" | "sending" | "accepted" | "failed" | "skipped";
  sent_at: string | null;
};

const SEND_STATUS: Record<RecipientRow["status"], string> = {
  queued: "Waiting",
  sending: "Sending",
  accepted: "Sent",
  failed: "Failed",
  skipped: "Skipped",
};

/** Everyone one send went to, with Export. */
function RecipientsWindow({ campaign, onClose }: { campaign: CampaignRow; onClose: () => void }) {
  const [supabase] = useState(() => createClient());
  const [rows, setRows] = useState<RecipientRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void supabase
      .from("email_sends")
      .select("id, email, name, business, status, sent_at")
      .eq("campaign_id", campaign.id)
      .order("business", { ascending: true, nullsFirst: false })
      .range(0, 9999)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) setErr(error.message);
        else setRows((data ?? []) as RecipientRow[]);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, campaign.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const doExport = () =>
    void exportSheets(`${campaign.name || campaign.subject} - Recipients.xlsx`.replace(/[\\/:*?"<>|]/g, "-"), [
      {
        name: "Recipients",
        title: `${campaign.subject} · ${campaign.name} · ${fmt(campaign.created_at)}`,
        cols: [
          { key: "account", header: "Account", width: 32 },
          { key: "contact", header: "Contact", width: 22 },
          { key: "email", header: "Email address", width: 32 },
          { key: "status", header: "Status", width: 10 },
          { key: "sent", header: "Sent", width: 20 },
        ],
        rows: (rows ?? []).map((r) => ({
          account: prettyAccountName(r.business) || "",
          contact: r.name ?? "",
          email: r.email,
          status: SEND_STATUS[r.status] ?? r.status,
          sent: r.sent_at ? fmt(r.sent_at) : "",
        })),
      },
    ]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-950"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-neutral-800 px-4 py-3">
          <div>
            <h2 className="text-base font-semibold text-neutral-100">
              Recipients{rows ? ` (${rows.length.toLocaleString()})` : ""}
            </h2>
            <p className="text-xs text-neutral-500">
              {campaign.subject} · {campaign.name} · {fmt(campaign.created_at)}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {rows && rows.length > 0 && <ExportButton onClick={doExport} />}
            <button type="button" onClick={onClose} className="text-sm text-neutral-400 hover:text-neutral-100">
              Close
            </button>
          </div>
        </div>
        <div className="overflow-y-auto">
          {err ? (
            <p className="px-4 py-6 text-sm text-red-300">Couldn&apos;t load the list: {err}</p>
          ) : !rows ? (
            <p className="px-4 py-6 text-sm text-neutral-500">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="px-4 py-6 text-sm text-neutral-500">No recipients on this email.</p>
          ) : (
            <table className="min-w-full text-sm">
              <thead className="sticky top-0 bg-neutral-900 text-xs uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="px-3 py-2 text-left">Account</th>
                  <th className="px-3 py-2 text-left">Contact</th>
                  <th className="px-3 py-2 text-left">Email</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-3 py-2 text-left">Sent</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-900">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2 text-neutral-200">{prettyAccountName(r.business) || "—"}</td>
                    <td className="px-3 py-2 text-neutral-300">{r.name || "—"}</td>
                    <td className="px-3 py-2 text-neutral-300">{r.email}</td>
                    <td className="px-3 py-2 text-neutral-300">{SEND_STATUS[r.status] ?? r.status}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-neutral-400">{r.sent_at ? fmt(r.sent_at) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

/** One person who unsubscribed: who, when, and their account's details. */
function UnsubPerson({ row, supabase }: { row: UnsubRow; supabase: ReturnType<typeof createClient> }) {
  return (
    <div className="px-4 py-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div>
          <p className="text-base font-semibold text-neutral-100">{prettyAccountName(row.business) || "—"}</p>
          <p className="text-sm text-neutral-300">
            {row.name || "—"} · {row.email}
          </p>
        </div>
        <p className="text-xs text-neutral-400">Unsubscribed {fmt(row.unsubscribed_at)}</p>
      </div>
      {row.outlet_id ? (
        <UnsubAccount outletId={row.outlet_id} supabase={supabase} />
      ) : (
        <p className="text-sm text-neutral-500">Not linked to an account in the app (a typed-in address or a pasted list).</p>
      )}
    </div>
  );
}

function UnsubAccount({ outletId, supabase }: { outletId: string; supabase: ReturnType<typeof createClient> }) {
  const { d, err } = useAccountDetail(supabase, outletId);
  const a = d?.account;
  return (
    <div className="rounded-xl border border-neutral-800 p-3">
      {a && <p className="mb-3 text-xs text-neutral-500">{[a.address, a.city, a.zip].filter(Boolean).join(", ")}</p>}
      <AccountDetailBody supabase={supabase} outletId={outletId} d={d} err={err} showRemove={false} />
    </div>
  );
}

const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : "—");

const STATUS: Record<CampaignRow["status"], { label: string; cls: string }> = {
  scheduled: { label: "Scheduled", cls: "bg-violet-500/15 text-violet-300" },
  sending: { label: "Sending", cls: "bg-sky-500/15 text-sky-300" },
  paused: { label: "Paused", cls: "bg-amber-500/15 text-amber-300" },
  cancelled: { label: "Cancelled", cls: "bg-neutral-500/15 text-neutral-300" },
  sent: { label: "Sent", cls: "bg-green-500/15 text-green-300" },
  partial: { label: "Partly sent", cls: "bg-amber-500/15 text-amber-300" },
  failed: { label: "Failed", cls: "bg-red-500/15 text-red-300" },
};

export default function EmailSentTab({
  campaigns,
  sentToday,
  dailyCap,
}: {
  campaigns: CampaignRow[];
  sentToday: number;
  dailyCap: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [unsubFor, setUnsubFor] = useState<CampaignRow | null>(null);
  const unsubNew = useNewFeature("feature:email-studio-unsub-list");
  const [recipFor, setRecipFor] = useState<CampaignRow | null>(null);
  const recipNew = useNewFeature("feature:email-studio-recipients-list");

  async function act(campaignId: string, action: "pause" | "resume" | "cancel") {
    setBusy(campaignId);
    setErr(null);
    try {
      const r = await fetch("/api/email-studio/campaign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaignId, action }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setErr(j.error ?? "Couldn't update that send.");
      setConfirmCancel(null);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  const header = (
    <p className="mb-3 text-xs text-neutral-500">
      Sent today: <span className="text-neutral-300">{sentToday.toLocaleString()}</span> of {dailyCap.toLocaleString()} · emails go out a few
      at a time, 7am–6pm Pacific. Bounced addresses come back to the ernie@ inbox — add them to Do Not Email on the Audience tab.
    </p>
  );

  if (campaigns.length === 0) {
    return (
      <>
        {header}
        <p className="rounded-2xl border border-neutral-800 px-4 py-10 text-center text-sm text-neutral-500">
          Nothing sent yet. Open an email and click &ldquo;Send…&rdquo;.
        </p>
      </>
    );
  }
  const btn = "rounded-full border border-neutral-700 px-2.5 py-0.5 text-xs text-neutral-200 hover:border-neutral-500 disabled:opacity-50";
  return (
    <>
      {header}
      {err && <p className="mb-2 text-sm text-red-300">{err}</p>}
      <div className="overflow-x-auto rounded-lg border border-neutral-800">
        <table className="min-w-full text-sm">
          <thead className="bg-neutral-900 text-xs uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="px-3 py-2 text-left">Email</th>
              <th className="px-3 py-2 text-left">Status</th>
              <th className="px-3 py-2 text-right">Recipients</th>
              <th className="px-3 py-2 text-right">Sent</th>
              <th className="px-3 py-2 text-right">Waiting</th>
              <th className="px-3 py-2 text-right">Opened</th>
              <th className="px-3 py-2 text-right">Clicked</th>
              <th className="px-3 py-2 text-right">Unsubscribed</th>
              <th className="px-3 py-2 text-right" />
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-900">
            {campaigns.map((c) => {
              const s = c.stats;
              const sent = s?.accepted ?? c.sent_count;
              const waiting = s?.waiting ?? 0;
              const open = c.status === "scheduled" || c.status === "sending" || c.status === "paused";
              return (
                <tr key={c.id}>
                  <td className="px-3 py-2">
                    <p className="font-semibold text-neutral-200">{c.subject}</p>
                    <p className="text-xs text-neutral-500">
                      {c.name} · {c.status === "scheduled" && c.scheduled_for ? `for ${fmt(c.scheduled_for)}` : fmt(c.created_at)}
                      {c.created_by_name ? ` · by ${c.created_by_name}` : ""}
                    </p>
                  </td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[c.status].cls}`}>{STATUS[c.status].label}</span>
                    {(s?.failed ?? c.failed_count) > 0 && <p className="mt-0.5 text-xs text-red-300">{s?.failed ?? c.failed_count} failed</p>}
                    {(s?.skipped ?? 0) > 0 && <p className="mt-0.5 text-xs text-neutral-500">{s?.skipped} skipped</p>}
                  </td>
                  <td className="px-3 py-2 text-right text-neutral-200">
                    {c.recipient_count > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          recipNew.dismiss();
                          setRecipFor(c);
                        }}
                        className="rounded-full px-2 py-0.5 font-semibold text-neutral-100 underline decoration-dotted underline-offset-2 hover:bg-neutral-800"
                        title="See every account this email went to"
                      >
                        {c.recipient_count.toLocaleString()}
                        {recipNew.isNew && <NewBadge inline />}
                      </button>
                    ) : (
                      "0"
                    )}
                  </td>
                  <td className="px-3 py-2 text-right text-neutral-300">{sent.toLocaleString()}</td>
                  <td className="px-3 py-2 text-right text-neutral-300">{waiting.toLocaleString()}</td>
                  <td className="px-3 py-2 text-right text-neutral-300">
                    {(s?.opened ?? 0).toLocaleString()} <span className="text-xs text-neutral-500">{pct(s?.opened ?? 0, sent)}</span>
                  </td>
                  <td className="px-3 py-2 text-right text-neutral-300">
                    {(s?.clicked ?? 0).toLocaleString()} <span className="text-xs text-neutral-500">{pct(s?.clicked ?? 0, sent)}</span>
                  </td>
                  <td className="px-3 py-2 text-right text-neutral-300">
                    {(s?.unsubscribed ?? 0) > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          unsubNew.dismiss();
                          setUnsubFor(c);
                        }}
                        className="rounded-full px-2 py-0.5 font-semibold text-amber-300 underline decoration-dotted underline-offset-2 hover:bg-neutral-800"
                        title="See who unsubscribed"
                      >
                        {(s?.unsubscribed ?? 0).toLocaleString()}
                        {unsubNew.isNew && <NewBadge inline />}
                      </button>
                    ) : (
                      "0"
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {open && (
                      <div className="flex justify-end gap-1.5">
                        {c.status === "paused" ? (
                          <button type="button" className={btn} disabled={busy === c.id} onClick={() => void act(c.id, "resume")}>
                            Resume
                          </button>
                        ) : (
                          <button type="button" className={btn} disabled={busy === c.id} onClick={() => void act(c.id, "pause")}>
                            Pause
                          </button>
                        )}
                        {confirmCancel === c.id ? (
                          <button
                            type="button"
                            className="rounded-full border border-red-700 px-2.5 py-0.5 text-xs text-red-300 disabled:opacity-50"
                            disabled={busy === c.id}
                            onClick={() => void act(c.id, "cancel")}
                          >
                            Yes, cancel the rest
                          </button>
                        ) : (
                          <button type="button" className={btn} onClick={() => setConfirmCancel(c.id)}>
                            Cancel
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="px-3 py-2 text-xs text-neutral-500">
          Opens are approximate — some email apps count every email as opened, and some block images so opens never show. Clicks are
          the better signal.
        </p>
      </div>
      {unsubFor && <UnsubscribedWindow campaign={unsubFor} onClose={() => setUnsubFor(null)} />}
      {recipFor && <RecipientsWindow campaign={recipFor} onClose={() => setRecipFor(null)} />}
    </>
  );
}
