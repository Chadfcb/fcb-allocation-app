"use client";

// Sales Dashboard (Main → Sales Dashboard), added 2026-10-08, per Chad.
// Opens on the dashboard home (added 2026-10-21, components/SalesDashboardHome.tsx):
// the at-a-glance page. Quick links sit under the title (2026-10-28:
// Distributor Inventory, Chain Gap Report, UPC's, POS, Account Finder —
// components/SalesQuickLinks.tsx; Chain Summary added 2026-12-03 —
// components/SalesChainSummary.tsx); the other tools sit in a Tools row at its bottom;
// opening one shows the tool tabs with Dashboard first. The home reloads on
// its own when a LilyPad sync finishes (sales_data_meta in the live feed).
// Tools:
//   Action Items — opens first (added 2026-10-20): every store not buying a
//                 Mandate item, across all chains/distributors
//                 (components/SalesActionItems.tsx).
//   Gap Report  — pick a chain + distributor. By store: each store's carried
//                 items (CE in the last 90 days, last sold) and gaps. By item:
//                 each item's store count across every chain for a distributor.
//                 Items are color coded Mandate (red) / Flex (amber) / Not set.
//                 Excel export of either view.
//   Chain setup — fix the automatic chain groupings, match the Chain Mandates /
//                 Chain Authorizations lists to our chains and products
//                 (components/SalesDashboardSetup.tsx).
//   Turned off  — turn any account off (it disappears here and from Sales →
//                 Accounts) or back on.
// Every change goes to the Audit Log and shows up for everyone right away.
// Rules and gap math: lib/salesDashboard.ts. SQL: sql/sales_dashboard.sql.

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import SalesDashboardSetup from "@/components/SalesDashboardSetup";
import SalesActionItems, { useActionItems, type ActionRow } from "@/components/SalesActionItems";
import SalesDashboardHome from "@/components/SalesDashboardHome";
import SalesQuickLinks from "@/components/SalesQuickLinks";
import SalesDistInventory from "@/components/SalesDistInventory";
import SalesAccountFinder from "@/components/SalesAccountFinder";
import SalesChainClass from "@/components/SalesChainClass";
import SalesChainSummary from "@/components/SalesChainSummary";
import DistributorFilesBox from "@/components/DistributorFilesBox";
import NewBadge from "@/components/NewBadge";
import { useNewFeature } from "@/lib/newFeatures";
import { isFormerDistributor } from "@/lib/salesAccounts";
import {
  CARRIED_DAYS,
  STATUS_HELP,
  STATUS_INFO,
  buildStoreReports,
  itemKey,
  itemLabel,
  resolveLists,
  splitKey,
  statusFor,
  statusSource,
  type ChainRules,
  type DashOverview,
  type GapByItemResult,
  type GapByStoreResult,
  type ItemStatus,
  type StoreLine,
  type StoreReport,
} from "@/lib/salesDashboard";
import { screenWipe } from "@/lib/screenWipe";

export type Supa = ReturnType<typeof createClient>;

// Gap Report block a store falls in: Mandate / Chain Authorizations / Nothing set.
type StoreCat = "mandate" | "flex" | "none";

// Action Items → "open this store in the Gap Report".
interface GapJump {
  chain: string;
  dist: string;
  q: string;
  outlet: string;
  n: number;
}

export const SEL = "rounded-md border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-sm text-neutral-100";
const BTN = "rounded-md border border-neutral-700 px-3 py-1.5 text-sm text-neutral-200 hover:bg-neutral-800 disabled:opacity-50";
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });
export const fdate = (s: string | null | undefined) => {
  if (!s) return "—";
  const [y, m, d] = s.slice(0, 10).split("-");
  return `${+m}/${+d}/${y}`;
};
const DIST_KEY = "fcb-sales-dash-dist";
const CHAIN_KEY = "fcb-sales-dash-chain";

// One audit row (record_id must be the changed row's uuid).
export async function audit(supabase: Supa, userId: string | null, table: string, id: string, field: string, oldV: string | null, newV: string | null) {
  if (!userId || (oldV ?? "") === (newV ?? "")) return;
  await supabase.from("audit_log").insert({
    week_id: null,
    table_name: table,
    record_id: id,
    field_name: field,
    old_value: oldV,
    new_value: newV,
    changed_by: userId,
  });
}

export function StatusPill({ status, small }: { status: ItemStatus; small?: boolean }) {
  const c = STATUS_INFO[status].color;
  return (
    <span
      title={`${STATUS_INFO[status].label} = ${STATUS_HELP[status].plain}. ${STATUS_HELP[status].text}`}
      className={`inline-flex cursor-help items-center gap-1 whitespace-nowrap rounded font-semibold text-neutral-100 ${small ? "px-1.5 py-px text-[10px]" : "px-2 py-0.5 text-xs"}`}
      style={{ background: `${c}2e`, border: `1px solid ${c}80` }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: c }} />
      {STATUS_INFO[status].label}
    </span>
  );
}

// The three labels side by side (hover each for what it means).
function StatusLegend() {
  return (
    <span className="flex items-center gap-2 text-xs text-neutral-500">
      Labels:
      {(["mandate", "flex", "none"] as const).map((s) => (
        <StatusPill key={s} status={s} small />
      ))}
      <span className="text-neutral-600">(hover for meaning)</span>
    </span>
  );
}

// "? How to read this" button (added 2026-10-20, per Chad — so anyone can
// read the page without help). Opens a pop-up over the page (close with ✕,
// Esc or a click outside) so it never takes up room on screen. Used by the
// Gap Report and Action Items.
export function HelpButton({ id, title, featureId, children }: { id: string; title: string; featureId?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const helpNew = useNewFeature(featureId ?? "");
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      <button
        id={id}
        type="button"
        onClick={() => {
          if (featureId) helpNew.dismiss();
          setOpen(true);
        }}
        className="fcb-tinted inline-flex items-center gap-1.5 rounded-md border border-sky-500/50 px-3 py-1.5 text-sm text-sky-200"
        style={{ "--btn": "#38bdf8" } as React.CSSProperties}
      >
        <span className="flex h-4 w-4 items-center justify-center rounded-full border border-sky-400 text-[10px] font-bold">?</span>
        How to read this
        {featureId && helpNew.isNew && <NewBadge inline />}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 pt-16" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="w-full max-w-3xl rounded-lg border border-neutral-700 bg-neutral-900 p-4 text-sm text-neutral-300 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center gap-2">
              <h2 className="text-base font-semibold text-neutral-100">{title}</h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="ml-auto rounded px-2 text-lg leading-none text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100">
                ✕
              </button>
            </div>
            {children}
          </div>
        </div>
      )}
    </>
  );
}

// The Gap Report's help pop-up.
function HowToRead({ view, chain, dist, asOf }: { view: "store" | "item"; chain: string; dist: string; asOf: string | null }) {
  const ch = chain || "the chain";
  const sameDist = dist ? ` (${dist})` : "";
  const since = asOf ? ` (the ${CARRIED_DAYS} days up to ${fdate(asOf)}, the newest sales data we have)` : "";
  return (
    <HelpButton id="gap-help" title="How to read the Gap Report" featureId="feature:gap-report-help">
            <div className="grid gap-4 md:grid-cols-2">
          {view === "store" ? (
            <ul className="list-disc space-y-1 pl-5">
              <li>
                Pick a <b>Distributor</b> and a <b>Chain</b>. You&apos;ll see every store in that chain that distributor services, one row per store.
              </li>
              <li>
                The <b>blocks at the top</b> count stores: <b>Mandate</b> = stores with at least one must-carry item, <b>Chain Authorizations</b> = stores with no must-carry
                item but with approved (Flex) items, <b>Nothing set</b> = stores with nothing on either list. Click a block to list only those stores.
              </li>
              <li>
                <b>Carries</b> = how many of our items that store bought in the last {CARRIED_DAYS} days{since}.
              </li>
              <li>
                <b>Gaps</b> = items that store is <i>not</i> buying but should be: anything the chain says it must carry (Mandate), or anything other {ch} stores
                {sameDist} are buying.
              </li>
              <li>
                Example: <b>Carries 0 · Gaps 4</b> means the store bought nothing from us in {CARRIED_DAYS} days, and there are 4 items other {ch} stores are buying. If any of the
                4 were must-carry, you&apos;d also see <span className="font-semibold text-red-400">(1 Mandate)</span> in red.
              </li>
              <li>
                <b>Click a store</b> to see exactly which items it buys and which it&apos;s missing. Sorted by <b>Most gaps first</b>, the stores missing must-carry items are at the top.
              </li>
            </ul>
          ) : (
            <ul className="list-disc space-y-1 pl-5">
              <li>
                Each <b>row</b> is one of our items. Each <b>column</b> is a chain{dist ? ` (only stores ${dist} services)` : ""}.
              </li>
              <li>
                A cell like <b>3/12 25%</b> means 3 of that chain&apos;s 12 stores bought the item in the last {CARRIED_DAYS} days{since}.
              </li>
              <li>
                A <span className="font-semibold text-red-300">red 0</span> means the chain has the item on its list (Mandate or Flex) but none of its stores are buying it.
              </li>
              <li>A colored cell means the item is on that chain&apos;s list; no color means it isn&apos;t.</li>
            </ul>
          )}
          <div className="space-y-1.5">
            <div className="text-xs font-semibold uppercase tracking-wide text-neutral-500">What the labels mean</div>
            {(["mandate", "flex", "none"] as const).map((s) => (
              <div key={s} className="flex items-start gap-2">
                <span className="mt-0.5 shrink-0">
                  <StatusPill status={s} small />
                </span>
                <span>
                  <b>{STATUS_HELP[s].plain}.</b> {STATUS_HELP[s].text}
                </span>
              </div>
            ))}
            <p className="text-xs text-neutral-500">
              When Chain Mandates lists specific store numbers for an item, it&apos;s Mandate for those stores only and Flex for the rest of the chain.
            </p>
          </div>
            </div>
    </HelpButton>
  );
}

export default function SalesDashboardClient({ canUpcs = false, canPos = false, viewerName = null }: { canUpcs?: boolean; canPos?: boolean; viewerName?: string | null }) {
  const supabase = useMemo(() => createClient(), []);
  const [ov, setOv] = useState<DashOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [tab, setTabNow] = useState<"home" | "actions" | "gap" | "setup" | "off" | "inv" | "class" | "sum">("home");
  // Every change of tab goes through the screen wipe.
  const setTab = (t: typeof tab) => screenWipe(() => setTabNow(t), t === tab);
  // Account Finder pop-up (quick links, 2026-10-28).
  const [finder, setFinder] = useState(false);
  // Clicking a store on Action Items opens it in the Gap Report.
  const [jump, setJump] = useState<GapJump | null>(null);
  const actionsNew = useNewFeature("feature:sales-action-items");
  const [setupStart, setSetupStart] = useState<"chains" | "items">("chains");
  const [version, setVersion] = useState(0); // bumps when anything changes → reports reload

  const loadOverview = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("sales_dash_overview");
    if (e) {
      setError(e.message);
      return;
    }
    setError(null);
    setOv(data as DashOverview);
    setVersion((v) => v + 1);
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load from the database
    loadOverview();
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null));
  }, [supabase, loadOverview]);

  // Live: any change by anyone reloads (short pause so a bulk change reloads once).
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => loadOverview(), 600);
    };
    let ch = supabase.channel("sales-dashboard");
    // sales_data_meta: stamped when a LilyPad sync finishes → the dashboard home reloads.
    for (const table of ["sales_account_off", "sales_chain_names", "sales_chain_store", "sales_chain_list_link", "sales_chain_item_link", "sales_chain_item_status", "sales_data_meta"]) {
      ch = ch.on("postgres_changes", { event: "*", schema: "public", table }, bump);
    }
    ch.subscribe();
    return () => {
      if (t) clearTimeout(t);
      supabase.removeChannel(ch);
    };
  }, [supabase, loadOverview]);

  const resolved = useMemo(() => (ov ? resolveLists(ov) : null), [ov]);
  const actions = useActionItems(supabase, ov, resolved, version);

  const TABS = [
    ["home", "Dashboard"],
    ["actions", actions.rows ? `Action Items (${actions.rows.length})` : "Action Items"],
    ["gap", "Chain Gap Report"],
    ["sum", "Chain Summary"],
    ["setup", "Chain setup"],
    ["off", "Turned off accounts"],
    ["inv", "Distributor Inventory"],
    ["class", "Chain Classification"],
  ] as const;

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-neutral-100">Sales Dashboard</h1>
          {tab !== "home" && tab !== "inv" && tab !== "class" && (
            <p className="text-sm text-neutral-500">
              {ov?.as_of ? `Sales data as of ${fdate(ov.as_of)} · a store "carries" an item if it bought it in the last ${CARRIED_DAYS} days` : "Loading…"}
            </p>
          )}
        </div>
      </div>
      {/* Quick links (2026-10-28, per Chad): the things the sales manager
          looks for most, right under the title on every tab. */}
      <SalesQuickLinks
        tab={tab}
        canUpcs={canUpcs}
        canPos={canPos}
        onInventory={() => {
          setJump(null);
          setTab("inv");
        }}
        onGap={() => {
          setSetupStart("chains");
          setJump(null);
          setTab("gap");
        }}
        onSummary={() => {
          setJump(null);
          setTab("sum");
        }}
        onFinder={() => setFinder(true)}
        onClass={() => {
          setJump(null);
          setTab("class");
        }}
      />
      {/* Sales Dashboard Files (2026-11-12, per Chad: "can we add the same thing
          to the sales dashboard, id like to throw files in there too") — the
          same drop box as the distributor pages, its own file list. */}
      <DistributorFilesBox dist="Sales Dashboard" slug="sales-dashboard" viewerName={viewerName} featureId="feature:sales-dashboard-files" />
      {tab !== "home" && (
      <div className="flex flex-wrap gap-2">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            id={`dash-tab-${k}`}
            type="button"
            onClick={() => {
              setSetupStart("chains");
              setJump(null);
              if (k === "actions") actionsNew.dismiss();
              setTab(k);
            }}
            aria-pressed={tab === k}
            className="rounded-md border px-4 py-2 text-sm font-medium"
          >
            {label}
            {k === "actions" && actionsNew.isNew && <NewBadge inline />}
          </button>
        ))}
      </div>
      )}
      {error && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          <span>{error}</span>
          {/* Retry (2026-10-22) — a failed load no longer means reloading the page. */}
          <button
            type="button"
            onClick={() => loadOverview()}
            className="rounded-md border border-red-400/50 px-2.5 py-1 text-xs font-semibold text-red-200 hover:bg-red-500/20"
          >
            Retry
          </button>
        </div>
      )}
      {tab === "home" && (
        <>
          <SalesDashboardHome
            supabase={supabase}
            ov={ov}
            resolved={resolved}
            version={version}
            actions={actions}
            onOpenStore={(r: ActionRow) => {
              setJump({ chain: r.chain, dist: r.store.distributor, q: r.store.name, outlet: r.store.outlet_id, n: Date.now() });
              setTab("gap");
            }}
            onOpenTool={(t) => {
              setJump(null);
              if (t === "actions") actionsNew.dismiss();
              setTab(t);
            }}
          />
          {/* Tools row (the old tabs) */}
          <div className="flex flex-wrap items-center gap-2 border-t border-neutral-800 pt-4">
            <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-neutral-500">Tools</span>
            {/* Chain Gap Report and Distributor Inventory moved to the quick links at the top (2026-10-28); Chain Classification lives there too (2026-11-04). */}
            {TABS.filter(([k]) => k !== "home" && k !== "gap" && k !== "sum" && k !== "inv" && k !== "class").map(([k, label]) => (
              <button
                key={k}
                id={`dash-tool-${k}`}
                type="button"
                onClick={() => {
                  setSetupStart("chains");
                  setJump(null);
                  if (k === "actions") actionsNew.dismiss();
                  setTab(k);
                }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-neutral-700 px-3.5 text-[13px] font-medium text-neutral-300 hover:border-[#6abc46]/40 hover:text-neutral-100"
              >
                {label}
                {k === "actions" && actionsNew.isNew && <NewBadge inline />}
              </button>
            ))}
          </div>
        </>
      )}
      {ov && tab === "actions" && (
        <SalesActionItems
          data={actions}
          onOpenStore={(r: ActionRow) => {
            actionsNew.dismiss();
            setJump({ chain: r.chain, dist: r.store.distributor, q: r.store.name, outlet: r.store.outlet_id, n: Date.now() });
            setTab("gap");
          }}
        />
      )}
      {ov && resolved && tab === "gap" && (
        <GapReport
          jump={jump}
          supabase={supabase}
          ov={ov}
          resolved={resolved}
          userId={userId}
          version={version}
          onChanged={loadOverview}
          onFixMatching={() => {
            setSetupStart("items");
            setTab("setup");
          }}
        />
      )}
      {/* Chain Summary (2026-12-03): every chain per distributor; click a chain → Chain Gap Report. */}
      {ov && tab === "sum" && (
        <SalesChainSummary
          supabase={supabase}
          ov={ov}
          version={version}
          onOpenChain={(c, d) => {
            setJump({ chain: c, dist: d, q: "", outlet: "", n: Date.now() });
            setTab("gap");
          }}
        />
      )}
      {ov && resolved && tab === "setup" && (
        <SalesDashboardSetup supabase={supabase} ov={ov} resolved={resolved} userId={userId} onChanged={loadOverview} startOn={setupStart} />
      )}
      {ov && tab === "off" && <TurnedOff supabase={supabase} userId={userId} version={version} onChanged={loadOverview} />}
      {tab === "inv" && <SalesDistInventory supabase={supabase} />}
      {tab === "class" && <SalesChainClass supabase={supabase} />}
      {finder && <SalesAccountFinder supabase={supabase} onClose={() => setFinder(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Turn an account off (shared by the gap report and the Turned off tab)
// ---------------------------------------------------------------------------
export async function turnOff(supabase: Supa, userId: string | null, outletId: string, name: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("sales_account_off")
    .insert({ outlet_id: outletId, name, turned_off_by: userId })
    .select("id")
    .single();
  if (error) return error.message;
  await audit(supabase, userId, "sales_account_off", data.id as string, "account", name, "turned off");
  return null;
}

function TurnOffButton({ supabase, userId, outletId, name, onDone }: { supabase: Supa; userId: string | null; outletId: string; name: string; onDone: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!confirm)
    return (
      <button type="button" onClick={() => setConfirm(true)} className="rounded border border-neutral-700 px-2 py-0.5 text-xs text-neutral-400 hover:border-red-500/60 hover:text-red-300">
        Turn off
      </button>
    );
  return (
    <span className="flex items-center gap-1.5 text-xs">
      <span className="text-neutral-400">Turn off everywhere?</span>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const e = await turnOff(supabase, userId, outletId, name);
          setBusy(false);
          if (e) setErr(e);
          else onDone();
        }}
        className="rounded border bg-red-600 px-2 py-0.5 font-semibold text-white hover:bg-red-500 disabled:opacity-50"
      >
        Yes, turn off
      </button>
      <button type="button" onClick={() => setConfirm(false)} className="px-1 text-neutral-400 hover:text-neutral-100">
        Cancel
      </button>
      {err && <span className="text-red-300">{err}</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Gap Report
// ---------------------------------------------------------------------------
function GapReport({
  supabase,
  ov,
  resolved,
  userId,
  version,
  onChanged,
  onFixMatching,
  jump,
}: {
  supabase: Supa;
  ov: DashOverview;
  resolved: ReturnType<typeof resolveLists>;
  userId: string | null;
  version: number;
  onChanged: () => void;
  onFixMatching: () => void;
  jump: GapJump | null;
}) {
  const [view, setView] = useState<"store" | "item">("store");
  const [dist, setDist] = useState("");
  const [chain, setChain] = useState("");
  const [byStore, setByStore] = useState<GapByStoreResult | null>(null);
  const [byStoreFor, setByStoreFor] = useState(""); // which chain + distributor byStore belongs to
  const [byItem, setByItem] = useState<GapByItemResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- remembered picks (per browser), read after load
      setDist(localStorage.getItem(DIST_KEY) ?? "");
      setChain(localStorage.getItem(CHAIN_KEY) ?? "");
    } catch {
      // ignore
    }
  }, []);
  // Opened from Action Items: that store's chain + distributor, searched and opened.
  useEffect(() => {
    if (!jump) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time jump from the Action Items tab
    setView("store");
    setDist(jump.dist);
    setChain(jump.chain);
  }, [jump]);
  const pickDist = (d: string) => {
    setDist(d);
    try {
      localStorage.setItem(DIST_KEY, d);
    } catch {
      // ignore
    }
  };
  const pickChain = (c: string) => {
    setChain(c);
    try {
      localStorage.setItem(CHAIN_KEY, c);
    } catch {
      // ignore
    }
  };

  const distOptions = useMemo(() => {
    const cur = ov.distributors.filter((d) => d.distributor !== "(none)" && !isFormerDistributor(d.distributor));
    const former = ov.distributors.filter((d) => d.distributor === "(none)" || isFormerDistributor(d.distributor));
    return { cur, former };
  }, [ov]);
  const chainOptions = useMemo(
    () =>
      ov.chains
        .map((c) => ({ chain: c.chain, n: dist ? (c.by_distributor[dist] ?? 0) : c.stores }))
        .filter((c) => c.n > 0)
        .sort((a, b) => b.n - a.n || a.chain.localeCompare(b.chain)),
    [ov, dist],
  );
  const chainOk = chainOptions.some((c) => c.chain === chain);

  // Lines on this chain's Chain Mandates / Chain Authorizations lists that
  // couldn't be matched to one of our products — they can't show a label.
  const unmatched = useMemo(() => {
    const out: Unmatched[] = [];
    const add = (type: "mandate" | "auth", items: { id: string; chain_id: string; text: string }[]) => {
      for (const it of items) {
        if (resolved.chainOf.get(`${type}:${it.chain_id}`)?.chain !== chain) continue;
        const l = resolved.links.get(`${type}:${it.id}`);
        if (!l?.product || !l.size) out.push({ text: it.text, list: type });
      }
    };
    add("mandate", ov.mandate_items);
    add("auth", ov.auth_items);
    return out;
  }, [ov, resolved, chain]);

  useEffect(() => {
    if (view !== "store" || !chain || !chainOk) return;
    let cancelled = false;
    (async () => {
      setBusy(true);
      const { data, error } = await supabase.rpc("sales_gap_by_store", { p_chain: chain, p_distributor: dist || null });
      if (cancelled) return;
      setBusy(false);
      if (error) setErr(error.message);
      else {
        setErr(null);
        setByStore(data as GapByStoreResult);
        setByStoreFor(`${chain}\u0002${dist}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, view, chain, chainOk, dist, version]);

  useEffect(() => {
    if (view !== "item") return;
    let cancelled = false;
    (async () => {
      setBusy(true);
      const { data, error } = await supabase.rpc("sales_gap_by_item", { p_distributor: dist || null });
      if (cancelled) return;
      setBusy(false);
      if (error) setErr(error.message);
      else {
        setErr(null);
        setByItem(data as GapByItemResult);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, view, dist, version]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-neutral-800 bg-neutral-900 p-3">
        <div className="flex gap-2">
          {(
            [
              ["store", "By store"],
              ["item", "By item"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              id={`gap-view-${k}`}
              type="button"
              onClick={() => setView(k)}
              aria-pressed={view === k}
              className={`rounded-md border px-3 py-1.5 text-sm ${view === k ? "bg-[#6abc46]/20 text-neutral-100" : "text-neutral-400 hover:bg-neutral-800"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="flex flex-col gap-1 text-xs text-neutral-500">
          Distributor
          <select id="gap-dist" value={dist} onChange={(e) => pickDist(e.target.value)} className={SEL}>
            <option value="">All distributors</option>
            <optgroup label="Current">
              {distOptions.cur.map((d) => (
                <option key={d.distributor} value={d.distributor}>
                  {d.distributor} ({d.stores} chain stores)
                </option>
              ))}
            </optgroup>
            <optgroup label="Former / none">
              {distOptions.former.map((d) => (
                <option key={d.distributor} value={d.distributor}>
                  {d.distributor} ({d.stores})
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        {view === "store" && (
          <label className="flex flex-col gap-1 text-xs text-neutral-500">
            Chain
            <select id="gap-chain" value={chainOk ? chain : ""} onChange={(e) => pickChain(e.target.value)} className={`${SEL} min-w-64`}>
              <option value="">Pick a chain…</option>
              {chainOptions.map((c) => (
                <option key={c.chain} value={c.chain}>
                  {c.chain} ({c.n} store{c.n === 1 ? "" : "s"})
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="ml-auto flex items-center gap-3">
          {busy && <span className="text-xs text-neutral-400">Loading…</span>}
          <HowToRead view={view} chain={chainOk ? chain : ""} dist={dist} asOf={ov.as_of} />
        </div>
      </div>
      {err && <p className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</p>}
      {view === "store" &&
        (!chain || !chainOk ? (
          <p className="text-sm text-neutral-500">Pick a chain to see its stores, what they carry and their gaps.</p>
        ) : (
          byStore &&
          byStoreFor === `${chain}\u0002${dist}` && (
            <ByStoreView
              supabase={supabase}
              userId={userId}
              data={byStore}
              chain={chain}
              dist={dist}
              rules={resolved.rules.get(chain)}
              unmatched={unmatched}
              onFixMatching={onFixMatching}
              focus={jump && jump.chain === chain ? jump : null}
              onChanged={onChanged}
            />
          )
        ))}
      {view === "item" && byItem && <ByItemView data={byItem} dist={dist} resolved={resolved} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// By store
// ---------------------------------------------------------------------------
function ByStoreView({
  supabase,
  userId,
  data,
  chain,
  dist,
  rules,
  unmatched,
  onFixMatching,
  focus,
  onChanged,
}: {
  supabase: Supa;
  userId: string | null;
  data: GapByStoreResult;
  chain: string;
  dist: string;
  rules: ChainRules | undefined;
  unmatched: Unmatched[];
  onFixMatching: () => void;
  focus: GapJump | null;
  onChanged: () => void;
}) {
  const reports = useMemo(() => buildStoreReports(data, rules), [data, rules]);
  const [sort, setSort] = useState<"gaps" | "name" | "ce">("gaps");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<StoreCat | null>(null); // block clicked above the list
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [statusErr, setStatusErr] = useState<string | null>(null);
  // Opened from Action Items: search for that store and open it.
  useEffect(() => {
    if (!focus) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time jump from the Action Items tab
    setQ(focus.q);
    setOpen(new Set([focus.outlet]));
  }, [focus]);

  // Which kind of store each one is (added 2026-10-20, per Chad — store
  // counts, not item counts): Mandate = at least one must-carry item for this
  // store; Chain Authorizations = no must-carry item but at least one Flex
  // item; Nothing set = nothing on either list for this store. Plus whether
  // the store is short (missing a must-carry item / not buying every approved
  // item / has gaps).
  const storeCat = useMemo(() => {
    const keys = new Set<string>();
    if (rules) {
      for (const k of rules.mandate.keys()) keys.add(k);
      for (const k of rules.flex) keys.add(k);
      for (const k of rules.picked.keys()) keys.add(k);
    }
    const m = new Map<string, { cat: StoreCat; short: boolean }>();
    for (const r of reports) {
      const st = [...keys].map((k) => ({ k, s: statusFor(rules, k, r.store.store_no) }));
      const carried = new Set(r.carried.map((l) => l.key));
      let c: StoreCat = "none";
      if (st.some((x) => x.s === "mandate")) c = "mandate";
      else if (st.some((x) => x.s === "flex")) c = "flex";
      const short =
        c === "mandate" ? r.mandateGaps > 0 : c === "flex" ? st.some((x) => x.s === "flex" && !carried.has(x.k)) : r.gaps.length > 0;
      m.set(r.store.outlet_id, { cat: c, short });
    }
    return m;
  }, [reports, rules]);
  const catCounts = useMemo(() => {
    const out: Record<StoreCat, { stores: number; short: number }> = { mandate: { stores: 0, short: 0 }, flex: { stores: 0, short: 0 }, none: { stores: 0, short: 0 } };
    for (const v of storeCat.values()) {
      out[v.cat].stores++;
      if (v.short) out[v.cat].short++;
    }
    return out;
  }, [storeCat]);

  const shown = useMemo(() => {
    const qq = q.trim().toLowerCase();
    const list = reports.filter(
      (r) =>
        (!cat || storeCat.get(r.store.outlet_id)?.cat === cat) &&
        (!qq || `${r.store.name} ${r.store.city ?? ""} ${r.store.address ?? ""} ${r.store.outlet_id}`.toLowerCase().includes(qq)),
    );
    const ce = (r: StoreReport) => r.carried.reduce((t, l) => t + l.ce90, 0);
    list.sort((a, b) =>
      sort === "name"
        ? a.store.name.localeCompare(b.store.name, undefined, { numeric: true })
        : sort === "ce"
          ? ce(b) - ce(a)
          : b.mandateGaps - a.mandateGaps || b.gaps.length - a.gaps.length || a.store.name.localeCompare(b.store.name, undefined, { numeric: true }),
    );
    return list;
  }, [reports, sort, q, cat, storeCat]);

  // Every item that shows up for this chain, with how many stores carry it.
  const items = useMemo(() => {
    const m = new Map<string, { key: string; carried: number; gaps: number }>();
    for (const r of reports) {
      for (const l of r.carried) {
        const x = m.get(l.key) ?? { key: l.key, carried: 0, gaps: 0 };
        x.carried++;
        m.set(l.key, x);
      }
      for (const l of r.gaps) {
        const x = m.get(l.key) ?? { key: l.key, carried: 0, gaps: 0 };
        x.gaps++;
        m.set(l.key, x);
      }
    }
    if (rules) for (const k of [...rules.flex, ...rules.picked.keys()]) if (!m.has(k)) m.set(k, { key: k, carried: 0, gaps: 0 });
    const order = (k: string) => ({ mandate: 0, flex: 1, none: 2 })[statusFor(rules, k, null)];
    return [...m.values()].sort((a, b) => order(a.key) - order(b.key) || b.carried - a.carried);
  }, [reports, rules]);

  const totals = useMemo(() => ({ stores: reports.length }), [reports]);

  async function setStatus(key: string, value: ItemStatus | "auto") {
    setStatusErr(null);
    const { product, size } = splitKey(key);
    const before = statusFor(rules, key, null);
    const existing = rules?.picked.get(key);
    if (value === "auto") {
      if (!existing) return;
      const { error } = await supabase.from("sales_chain_item_status").delete().eq("id", existing.id);
      if (error) return setStatusErr(error.message);
      await audit(supabase, userId, "sales_chain_item_status", existing.id, `${chain} · ${itemLabel(product, size)}`, existing.status, "auto");
    } else {
      const { data: row, error } = await supabase
        .from("sales_chain_item_status")
        .upsert({ chain_name: chain, product, size, status: value, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "chain_name,product,size" })
        .select("id")
        .single();
      if (error) return setStatusErr(error.message);
      await audit(supabase, userId, "sales_chain_item_status", row.id as string, `${chain} · ${itemLabel(product, size)}`, existing?.status ?? `auto (${before})`, value);
    }
    onChanged();
  }

  async function exportExcel() {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Gap by store");
    ws.columns = [
      { header: "Distributor", key: "dist", width: 14 },
      { header: "Store", key: "store", width: 30 },
      { header: "Store #", key: "no", width: 9 },
      { header: "Address", key: "addr", width: 28 },
      { header: "City", key: "city", width: 16 },
      { header: "Outlet ID", key: "id", width: 11 },
      { header: "Item", key: "item", width: 32 },
      { header: "Size", key: "size", width: 9 },
      { header: "Flex / Mandate", key: "status", width: 14 },
      { header: "Carried / Gap", key: "cg", width: 13 },
      { header: `CE (last ${CARRIED_DAYS} days)`, key: "ce", width: 16 },
      { header: "Last sold", key: "last", width: 12 },
      { header: "Other stores carrying", key: "others", width: 20 },
    ];
    ws.getRow(1).font = { bold: true };
    const fill: Record<ItemStatus, string> = { mandate: "FFFCA5A5", flex: "FFFDE68A", none: "FFE5E5E5" };
    for (const r of shown) {
      for (const [lines, cg] of [
        [r.carried, "Carried"],
        [r.gaps, "Gap"],
      ] as [StoreLine[], string][]) {
        for (const l of lines) {
          const row = ws.addRow({
            dist: r.store.distributor,
            store: r.store.name,
            no: r.store.store_no ?? "",
            addr: r.store.address ?? "",
            city: r.store.city ?? "",
            id: r.store.outlet_id,
            item: l.product,
            size: l.size,
            status: STATUS_INFO[l.status].label,
            cg,
            ce: Math.round(l.ce90 * 100) / 100,
            last: l.lastBuy ? fdate(l.lastBuy) : "Never",
            others: l.othersCarry,
          });
          row.getCell("status").fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill[l.status] } };
          if (cg === "Gap") row.getCell("cg").font = { bold: true, color: { argb: "FFB91C1C" } };
        }
      }
    }
    ws.views = [{ state: "frozen", ySplit: 1 }];
    ws.autoFilter = { from: "A1", to: "M1" };
    downloadWorkbook(await wb.xlsx.writeBuffer(), `Gap report - ${chain} - ${dist || "All distributors"} - ${data.as_of}.xlsx`);
  }

  const allOpen = shown.length > 0 && shown.every((r) => open.has(r.store.outlet_id));

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(
          [
            [null, "All stores", totals.stores, `${chain} stores${dist ? ` ${dist} services` : ""}`, "#a3a3a3"],
            ["mandate", "Mandate", catCounts.mandate.stores, `${catCounts.mandate.short} not buying a must-carry item`, STATUS_INFO.mandate.color],
            ["flex", "Chain Authorizations", catCounts.flex.stores, `${catCounts.flex.short} not buying every approved item`, STATUS_INFO.flex.color],
            ["none", "Nothing set", catCounts.none.stores, `${catCounts.none.short} not buying items other stores sell`, STATUS_INFO.none.color],
          ] as [StoreCat | null, string, number, string, string][]
        ).map(([k, label, n, sub, color]) => {
          const on = cat === k;
          return (
            <button
              key={label}
              type="button"
              onClick={() => setCat(on || k === null ? null : k)}
              title={
                k === "mandate"
                  ? "Stores with at least one must-carry item (Sales → Chain Mandates). Click to show only these stores."
                  : k === "flex"
                    ? "Stores with no must-carry item, but with approved items (Sales → Chain Authorizations). Click to show only these stores."
                    : k === "none"
                      ? "Stores with nothing on either list. Click to show only these stores."
                      : "Show every store"
              }
              className={`rounded-lg border px-3 py-2 text-left transition ${on ? "bg-neutral-800" : "bg-neutral-900 hover:bg-neutral-800/60"}`}
              style={{ borderColor: on ? color : "#262626", boxShadow: `inset 3px 0 0 ${color}` }}
            >
              <div className="text-xs text-neutral-400">{label}</div>
              <div className="text-xl font-semibold text-neutral-100">
                {fmt(n)} <span className="text-xs font-normal text-neutral-500">store{n === 1 ? "" : "s"}</span>
              </div>
              <div className={`mt-0.5 text-[11px] leading-snug ${k === "mandate" && catCounts.mandate.short > 0 ? "font-semibold text-red-300" : "text-neutral-500"}`}>{sub}</div>
            </button>
          );
        })}
      </div>

      <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-3">
        <div className="mb-2 flex flex-col gap-1">
          <h2 className="text-sm font-semibold text-neutral-200">Items for {chain}</h2>
          <p className="text-xs text-neutral-400">
            Every item these stores buy, plus every item on {chain}&apos;s lists. The label shows whether {chain} requires it (Mandate), allows it (Flex), or neither (Not set).
          </p>
          <p className="text-xs text-neutral-500">
            <b className="text-neutral-400">Auto</b> means the label comes from Sales → Chain Mandates or Chain Authorizations
            {rules && (rules.mandate.size > 0 || rules.flex.size > 0)
              ? "."
              : `. ${chain} isn't on either page, so everything shows Not set until it's added there.`}{" "}
            Only change a label if that list is wrong — your pick applies to <b className="text-neutral-400">every {chain} store, for every distributor</b>, not just the one
            you&apos;ve filtered to.
          </p>
          {unmatched.length > 0 && <UnmatchedButton chain={chain} items={unmatched} onFix={onFixMatching} />}
        </div>
        {statusErr && <p className="mb-2 text-sm text-red-300">{statusErr}</p>}
        {items.length === 0 ? (
          <p className="text-sm text-neutral-500">No items bought by these stores.</p>
        ) : (
          <div className="grid gap-x-4 gap-y-1.5 md:grid-cols-2 xl:grid-cols-3">
            {items.map((it) => {
              const { product, size } = splitKey(it.key);
              const st = statusFor(rules, it.key, null);
              const picked = rules?.picked.get(it.key);
              const src = statusSource(rules, it.key);
              return (
                <div key={it.key} className="flex items-center gap-2 border-l-2 pl-2 text-sm" style={{ borderColor: STATUS_INFO[st].color }}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-neutral-200" title={itemLabel(product, size)}>
                      {product} <span className="text-neutral-500">· {size}</span>
                    </div>
                    <div className="text-[11px] text-neutral-500">
                      {it.carried} of {totals.stores} stores buying it{src ? ` · from ${src}` : ""}
                    </div>
                  </div>
                  <select
                    aria-label={`Flex or Mandate for ${itemLabel(product, size)}`}
                    value={picked ? picked.status : "auto"}
                    onChange={(e) => setStatus(it.key, e.target.value as ItemStatus | "auto")}
                    className="rounded border border-neutral-700 bg-neutral-950 px-1.5 py-0.5 text-xs text-neutral-100"
                    style={{ color: STATUS_INFO[st].color }}
                  >
                    <option value="auto">{picked ? "Auto" : `Auto (${STATUS_INFO[st].label})`}</option>
                    <option value="mandate">Mandate</option>
                    <option value="flex">Flex</option>
                    <option value="none">Not set</option>
                  </select>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search store, city, address" className={`${SEL} w-64`} />
        <label className="flex items-center gap-1.5 text-xs text-neutral-500">
          Sort
          <select id="gap-sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className={SEL}>
            <option value="gaps">Most gaps first</option>
            <option value="name">Store name</option>
            <option value="ce">Most CE first</option>
          </select>
        </label>
        <button type="button" onClick={() => setOpen(allOpen ? new Set() : new Set(shown.map((r) => r.store.outlet_id)))} className={BTN}>
          {allOpen ? "Collapse all" : "Expand all"}
        </button>
        <StatusLegend />
        <button id="gap-export" type="button" onClick={exportExcel} className={`${BTN} ml-auto`}>
          Export to Excel
        </button>
      </div>

      <div className="flex flex-col gap-2">
        {shown.map((r) => {
          const isOpen = open.has(r.store.outlet_id);
          return (
            <div key={r.store.outlet_id} className="rounded-lg border border-neutral-800 bg-neutral-900">
              <div className="flex flex-wrap items-center gap-3 px-3 py-2">
                <button
                  type="button"
                  onClick={() => {
                    const n = new Set(open);
                    if (isOpen) n.delete(r.store.outlet_id);
                    else n.add(r.store.outlet_id);
                    setOpen(n);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  aria-expanded={isOpen}
                >
                  <span className="text-neutral-500">{isOpen ? "▾" : "▸"}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-neutral-100">{r.store.name}</span>
                    <span className="block truncate text-xs text-neutral-500">
                      {[r.store.address, r.store.city, !dist ? r.store.distributor : null, `Outlet ${r.store.outlet_id}`].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </button>
                <span
                  className="cursor-help text-xs text-neutral-400"
                  title={`This store bought ${r.carried.length} of our item${r.carried.length === 1 ? "" : "s"} in the last ${CARRIED_DAYS} days.`}
                >
                  Carries <b className="text-neutral-100">{r.carried.length}</b>
                </span>
                <span
                  className="cursor-help text-xs text-neutral-400"
                  title={
                    r.gaps.length === 0
                      ? "No gaps — this store buys everything it should."
                      : `${r.gaps.length} item${r.gaps.length === 1 ? "" : "s"} this store isn't buying: ${
                          r.mandateGaps > 0 ? `${r.mandateGaps} must-carry (Mandate)` : "none of them must-carry"
                        }${r.gaps.length - r.mandateGaps > 0 ? `, ${r.gaps.length - r.mandateGaps} that other ${chain} stores${dist ? ` (${dist})` : ""} are buying` : ""}. Click the store to see them.`
                  }
                >
                  Gaps <b className={r.gaps.length ? "text-amber-300" : "text-neutral-100"}>{r.gaps.length}</b>
                  {r.mandateGaps > 0 && <span className="ml-1 font-semibold text-red-400">({r.mandateGaps} Mandate)</span>}
                </span>
                <span className="text-xs text-neutral-500">Last buy {fdate(r.store.last_buy_date)}</span>
                <TurnOffButton supabase={supabase} userId={userId} outletId={r.store.outlet_id} name={r.store.name} onDone={onChanged} />
              </div>
              {isOpen && (
                <div className="grid gap-3 border-t border-neutral-800 p-3 lg:grid-cols-2">
                  <LineTable title="Carried" lines={r.carried} kind="carried" chain={chain} dist={dist} />
                  <LineTable title="Gaps" lines={r.gaps} kind="gap" chain={chain} dist={dist} />
                </div>
              )}
            </div>
          );
        })}
        {shown.length === 0 && <p className="text-sm text-neutral-500">No stores.</p>}
      </div>
    </div>
  );
}

// A line on a chain's Chain Mandates or Chain Authorizations page that
// couldn't be matched to one of our products.
interface Unmatched {
  text: string;
  list: "mandate" | "auth";
}

// "⚠ N list items not matched" — a button instead of a block of text. Opens a
// small panel listing them, grouped by WHICH page each is on (Chad: "we need
// to know exactly which list"), with a button straight to Chain setup → Item
// matching.
function UnmatchedButton({ chain, items, onFix }: { chain: string; items: Unmatched[]; onFix: () => void }) {
  const [open, setOpen] = useState(false);
  const groups = [
    { list: "mandate" as const, title: "On Sales → Chain Mandates", note: "would be Mandate (must carry)" },
    { list: "auth" as const, title: "On Sales → Chain Authorizations", note: "would be Flex (allowed)" },
  ]
    .map((g) => ({ ...g, rows: items.filter((i) => i.list === g.list) }))
    .filter((g) => g.rows.length > 0);
  return (
    <div className="relative self-start">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/60 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-500/20"
      >
        ⚠ {items.length} list item{items.length === 1 ? "" : "s"} not matched {open ? "▴" : "▾"}
      </button>
      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-[28rem] max-w-[90vw] rounded-lg border border-amber-500/40 bg-neutral-900 p-3 text-xs text-neutral-300 shadow-2xl">
          <p className="mb-2">
            {items.length === 1 ? "This line is" : "These lines are"} on {chain}&apos;s list but couldn&apos;t be matched to one of our products, so{" "}
            {items.length === 1 ? "it doesn't" : "they don't"} show on this report:
          </p>
          {groups.map((g) => (
            <div key={g.list} className="mb-2">
              <div className="font-semibold text-neutral-100">
                {g.title} ({g.rows.length}) <span className="font-normal text-neutral-500">· {g.note}</span>
              </div>
              <ul className="mt-0.5 list-disc space-y-0.5 pl-5 text-neutral-200">
                {g.rows.map((r, i) => (
                  <li key={i}>{r.text}</li>
                ))}
              </ul>
            </div>
          ))}
          <div className="mt-3 flex items-center gap-2">
            <button type="button" onClick={onFix} className="rounded-md border bg-amber-500 px-3 py-1 font-semibold text-neutral-950 hover:bg-amber-400">
              Fix in Chain setup → Item matching
            </button>
            <button type="button" onClick={() => setOpen(false)} className="px-2 text-neutral-400 hover:text-neutral-100">
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function LineTable({ title, lines, kind, chain, dist }: { title: string; lines: StoreLine[]; kind: "carried" | "gap"; chain: string; dist: string }) {
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {title} ({lines.length})
      </h3>
      <p className="mb-1 text-[11px] text-neutral-500">
        {kind === "carried"
          ? `Items this store bought in the last ${CARRIED_DAYS} days.`
          : `Items this store isn't buying: must-carry (Mandate) items first, then items other ${chain} stores${dist ? ` (${dist})` : ""} are buying.`}
      </p>
      {lines.length === 0 ? (
        <p className="text-sm text-neutral-500">{kind === "gap" ? "No gaps." : `Nothing bought in the last ${CARRIED_DAYS} days.`}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-neutral-500">
              <th className="py-1 font-medium">Item</th>
              <th className="py-1 font-medium">Label</th>
              {kind === "carried" ? (
                <th className="py-1 text-right font-medium" title="Case equivalents this store bought in the last 90 days">
                  CEs bought ({CARRIED_DAYS} days)
                </th>
              ) : (
                <th className="py-1 text-right font-medium" title={`How many other ${chain} stores${dist ? ` (${dist})` : ""} bought this item in the last ${CARRIED_DAYS} days`}>
                  Other {chain} stores buying it
                </th>
              )}
              <th className="py-1 text-right font-medium" title="The last time this store bought this item (Never = it never has)">
                Store last bought it
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key} className="border-t border-neutral-800/70">
                <td className="py-1 pr-2 text-neutral-200">
                  {l.product} <span className="text-neutral-500">· {l.size}</span>
                </td>
                <td className="py-1 pr-2">
                  <StatusPill status={l.status} small />
                </td>
                <td className="py-1 text-right tabular-nums text-neutral-300">{kind === "carried" ? fmt(l.ce90) : l.othersCarry}</td>
                <td className="py-1 text-right tabular-nums text-neutral-400">{l.lastBuy ? fdate(l.lastBuy) : "Never"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// By item: rows = items, columns = chains, cells = stores carrying / stores
// ---------------------------------------------------------------------------
function ByItemView({ data, dist, resolved }: { data: GapByItemResult; dist: string; resolved: ReturnType<typeof resolveLists> }) {
  const [showAll, setShowAll] = useState(false);
  const [minStores, setMinStores] = useState(3);
  // Chains that carry the most of our items first, then by size.
  const chains = useMemo(() => {
    const carried = new Map<string, number>();
    for (const c of data.cells) carried.set(c.chain, (carried.get(c.chain) ?? 0) + c.carried);
    const list = data.chains
      .filter((c) => c.stores >= minStores)
      .sort((a, b) => (carried.get(b.chain) ?? 0) - (carried.get(a.chain) ?? 0) || b.stores - a.stores);
    return showAll ? list : list.slice(0, 15);
  }, [data, showAll, minStores]);
  const totalChains = data.chains.filter((c) => c.stores >= minStores).length;
  const cell = useMemo(() => new Map(data.cells.map((c) => [`${c.chain}\u0002${itemKey(c.product, c.size)}`, c])), [data]);
  const rows = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of data.cells) m.set(itemKey(c.product, c.size), (m.get(itemKey(c.product, c.size)) ?? 0) + c.carried);
    // Mandate / Flex items for the shown chains appear even when nobody carries them.
    for (const ch of chains) {
      const r = resolved.rules.get(ch.chain);
      if (!r) continue;
      for (const k of [...r.mandate.keys(), ...r.flex, ...r.picked.keys()]) if (!m.has(k)) m.set(k, 0);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  }, [data, chains, resolved]);

  async function exportExcel() {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Gap by item");
    ws.addRow(["Item", "Size", ...chains.map((c) => `${c.chain} (${c.stores})`)]).font = { bold: true };
    const fill: Record<ItemStatus, string> = { mandate: "FFFCA5A5", flex: "FFFDE68A", none: "FFFFFFFF" };
    for (const k of rows) {
      const { product, size } = splitKey(k);
      const row = ws.addRow([
        product,
        size,
        ...chains.map((c) => {
          const x = cell.get(`${c.chain}\u0002${k}`);
          return `${x?.carried ?? 0} of ${c.stores}`;
        }),
      ]);
      chains.forEach((c, i) => {
        const st = statusFor(resolved.rules.get(c.chain), k, null);
        if (st !== "none") row.getCell(i + 3).fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill[st] } };
      });
    }
    ws.getColumn(1).width = 32;
    ws.getColumn(2).width = 9;
    for (let i = 0; i < chains.length; i++) ws.getColumn(i + 3).width = 16;
    ws.views = [{ state: "frozen", xSplit: 2, ySplit: 1 }];
    downloadWorkbook(await wb.xlsx.writeBuffer(), `Gap by item - ${dist || "All distributors"} - ${data.as_of}.xlsx`);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3 text-sm text-neutral-400">
        <span>
          Each cell = how many of that chain&apos;s stores{dist ? ` (${dist})` : ""} bought the item in the last {CARRIED_DAYS} days, out of all its stores.
        </span>
        <StatusLegend />
        <label className="flex items-center gap-1.5 text-xs">
          Chains with at least
          <select value={minStores} onChange={(e) => setMinStores(Number(e.target.value))} className={SEL}>
            {[1, 2, 3, 5, 10].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          stores
        </label>
        {totalChains > 15 && (
          <button type="button" onClick={() => setShowAll((v) => !v)} className={BTN}>
            {showAll ? "Show top 15 chains" : `Show all ${totalChains} chains`}
          </button>
        )}
        <button id="gap-export" type="button" onClick={exportExcel} className={`${BTN} ml-auto`}>
          Export to Excel
        </button>
      </div>
      <div className="max-h-[70vh] overflow-auto rounded-lg border border-neutral-800">
        <table className="text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-20 bg-neutral-950 px-3 py-2 text-left font-semibold text-neutral-300">Item</th>
              {chains.map((c) => (
                <th key={c.chain} className="sticky top-0 z-10 min-w-24 bg-neutral-950 px-2 py-2 text-center text-xs font-semibold text-neutral-300">
                  {c.chain}
                  <div className="font-normal text-neutral-500">{c.stores} stores</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((k) => {
              const { product, size } = splitKey(k);
              return (
                <tr key={k} className="border-t border-neutral-800">
                  <td className="sticky left-0 z-10 whitespace-nowrap bg-neutral-900 px-3 py-1.5 text-neutral-200">
                    {product} <span className="text-neutral-500">· {size}</span>
                  </td>
                  {chains.map((c) => {
                    const x = cell.get(`${c.chain}\u0002${k}`);
                    const n = x?.carried ?? 0;
                    const st = statusFor(resolved.rules.get(c.chain), k, null);
                    const pct = c.stores ? Math.round((n / c.stores) * 100) : 0;
                    const color = STATUS_INFO[st].color;
                    return (
                      <td
                        key={c.chain}
                        title={`${c.chain}: ${n} of ${c.stores} stores carry ${itemLabel(product, size)} (${STATUS_INFO[st].label})`}
                        className="px-2 py-1.5 text-center tabular-nums"
                        style={st !== "none" ? { background: `${color}${n === 0 ? "40" : "1f"}`, boxShadow: `inset 3px 0 0 ${color}` } : undefined}
                      >
                        {n === 0 ? (
                          <span className={st !== "none" ? "font-semibold text-red-300" : "text-neutral-700"}>0</span>
                        ) : (
                          <span className="text-neutral-100">
                            {n}
                            <span className="text-neutral-500">/{c.stores}</span>
                            <span className="ml-1 text-[10px] text-neutral-500">{pct}%</span>
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function downloadWorkbook(buf: ArrayBuffer | Uint8Array, filename: string) {
  const blob = new Blob([buf as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.replace(/[\\/:*?"<>|]/g, "-");
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------------------------------------------------------------------------
// Turned off accounts
// ---------------------------------------------------------------------------
interface OffRow {
  id: string;
  outlet_id: string;
  name: string | null;
  city: string | null;
  distributor: string | null;
  turned_off_at: string;
  turned_off_by: string | null;
}
// Remove from lists (2026-11-02): reason / note per removed account, and the
// last 60 days of removals and put-backs.
interface RemovedInfo {
  outlet_id: string;
  reason: string | null;
  note: string | null;
}
interface OffLog {
  outlet_id: string;
  name: string | null;
  distributor: string | null;
  action: "removed" | "restored" | "auto_restored";
  reason: string | null;
  note: string | null;
  done_at: string;
  done_by: string | null;
}
interface SearchRow {
  outlet_id: string;
  name: string;
  city: string | null;
  distributor: string | null;
  chain: string | null;
  is_off: boolean;
}

function TurnedOff({ supabase, userId, version, onChanged }: { supabase: Supa; userId: string | null; version: number; onChanged: () => void }) {
  const [rows, setRows] = useState<OffRow[] | null>(null);
  const [why, setWhy] = useState<Record<string, RemovedInfo>>({});
  const [log, setLog] = useState<OffLog[]>([]);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<SearchRow[]>([]);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [{ data, error }, rm, lg] = await Promise.all([
        supabase.rpc("sales_dash_off_list"),
        supabase.rpc("sales_removed_accounts", { p_outlet: null }),
        supabase.rpc("sales_account_off_recent_log"),
      ]);
      if (error) setErr(error.message);
      else setRows((data ?? []) as OffRow[]);
      setWhy(Object.fromEntries(((rm.data ?? []) as RemovedInfo[]).map((r) => [r.outlet_id, r])));
      setLog(((lg.data ?? []) as OffLog[]).filter((l) => l.action !== "removed"));
    })();
  }, [supabase, version]);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc("sales_dash_search", { p_q: q.trim() });
      if (error) setErr(error.message);
      else setFound((data ?? []) as SearchRow[]);
    }, 250);
    return () => clearTimeout(t);
  }, [supabase, q, version]);

  async function turnOn(r: OffRow) {
    // Through the function so the put-back is logged (2026-11-02).
    const { error } = await supabase.rpc("sales_account_restore", { p_outlet: r.outlet_id });
    if (error) return setErr(error.message);
    await audit(supabase, userId, "sales_account_off", r.id, "account", r.name, "turned back on");
    onChanged();
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-3">
        <h2 className="mb-1 text-sm font-semibold text-neutral-200">Turn an account off</h2>
        <p className="mb-2 text-xs text-neutral-500">
          A turned-off account disappears from this dashboard and from Sales → Accounts (lists, counts, stage boxes, Product Lookup) until it&apos;s turned back on.
        </p>
        <input
          id="off-search"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search account name, city, address or Outlet ID"
          className={`${SEL} w-full`}
        />
        <div className="mt-2 flex flex-col">
          {(q.trim().length < 2 ? [] : found).map((f) => (
            <div key={f.outlet_id} className="flex items-center gap-2 border-t border-neutral-800 py-1.5 text-sm">
              <div className="min-w-0 flex-1">
                <div className="truncate text-neutral-200">{f.name}</div>
                <div className="truncate text-xs text-neutral-500">{[f.city, f.distributor, f.chain ? `Chain: ${f.chain}` : null, `Outlet ${f.outlet_id}`].filter(Boolean).join(" · ")}</div>
              </div>
              {f.is_off ? (
                <span className="text-xs text-neutral-500">Already off</span>
              ) : (
                <TurnOffButton supabase={supabase} userId={userId} outletId={f.outlet_id} name={f.name} onDone={onChanged} />
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-3">
        <h2 className="mb-2 text-sm font-semibold text-neutral-200">Turned off ({rows?.length ?? "…"})</h2>
        {err && <p className="mb-2 text-sm text-red-300">{err}</p>}
        {rows && rows.length === 0 && <p className="text-sm text-neutral-500">No accounts are turned off.</p>}
        {rows?.map((r) => (
          <div key={r.id} className="flex items-center gap-2 border-t border-neutral-800 py-1.5 text-sm">
            <div className="min-w-0 flex-1">
              <div className="truncate text-neutral-200">{r.name ?? r.outlet_id}</div>
              <div className="truncate text-xs text-neutral-500">
                {[r.city, r.distributor, `Outlet ${r.outlet_id}`, `off ${fdate(r.turned_off_at)}${r.turned_off_by ? ` by ${r.turned_off_by}` : ""}`].filter(Boolean).join(" · ")}
              </div>
              {why[r.outlet_id]?.reason && (
                <div className="truncate text-xs text-amber-200/90">
                  {why[r.outlet_id].reason}
                  {why[r.outlet_id].note ? ` · “${why[r.outlet_id].note}”` : ""}
                </div>
              )}
            </div>
            <button type="button" onClick={() => turnOn(r)} className="rounded border border-[#6abc46]/60 px-2 py-0.5 text-xs text-[#9be07a] hover:bg-[#6abc46]/15">
              Turn back on
            </button>
          </div>
        ))}
        {log.length > 0 && (
          <>
            <h3 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-neutral-500">Put back on lists · last 60 days</h3>
            {log.map((l, i) => (
              <div key={`${l.outlet_id}-${i}`} className="border-t border-neutral-800 py-1.5 text-sm">
                <div className="truncate text-neutral-200">{l.name ?? l.outlet_id}</div>
                <div className="truncate text-xs text-neutral-500">
                  {[l.distributor, fdate(l.done_at), l.action === "auto_restored" ? l.note : `by ${l.done_by ?? "someone"}`].filter(Boolean).join(" · ")}
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
