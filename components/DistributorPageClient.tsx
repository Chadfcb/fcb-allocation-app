"use client";

// Distributors → <distributor> (added 2026-10-22, per Chad; was the 10/21 My
// Territory page): one distributor's daily dashboard — first for Steve /
// Matagrano. Each distributor is its own page with its own access checkbox
// (Admin → Users → Edit access → Distributors); no switcher. Plan:
// claude/rep-dashboard-plan.md.
//
// Top to bottom: today's priorities (must-carry gaps, slipping accounts, big
// losses) + the distributor's inventory (on hand, per week, weeks left, and
// when it was last updated — from Ekos, or the uploaded file for Superior) ·
// account search · check-ins (overall, maintenance route progress, accounts
// checked in with notes, route accounts not checked in yet) · follow-ups (win
// backs, new accounts) · at a glance · cases by month · what's selling. Click
// an account → its details in a pop-up. Lists export to Excel.
//
// Live: numbers come from the database on every open, and reload when a
// LilyPad sync finishes (sales_data_meta). Data: sales_dash_home (same as the
// Sales Dashboard home, one distributor), sales_territory_stock,
// sales_territory_checkins, sales_territory_account, and the Action Items gap
// check — sql/distributors.sql. Buying accounts (60 days) pop-up:
// sales_territory_buying — sql/distributor_buying_accounts.sql. Markstein's
// "Old Bay Area Distributing accounts" button in Today's priorities:
// markstein_old_bad_list / markstein_old_bad_account —
// sql/markstein_old_bad_accounts.sql.
// "Superior non buy from Saccani accounts" button (Superior, 2026-11-13):
// superior_saccani_nonbuy_list / superior_saccani_nonbuy_account —
// sql/superior_saccani_nonbuy.sql (same list + pop-up as Markstein's).
// "Top 50 — we're in" / "Top 50 — not in" buttons (Superior, 2026-11-13):
// superior_top50_list / superior_top50_account — sql/superior_top50.sql.
// Contacts button (every distributor, 2026-11-24): distributor_contacts +
// distributor_account_contacts — sql/account_contacts.sql,
// components/DistributorContactsButton.tsx.
// "Hit list" button (Matagrano, Valley Wide, Mussetter, 2026-11-24):
// hit_list / hit_list_account — sql/hit_lists.sql, components/HitList.tsx.

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useNewFeature } from "@/lib/newFeatures";
import NewBadge from "@/components/NewBadge";
import JamesEffectiveness from "@/components/JamesEffectiveness";
import JamesDirection from "@/components/JamesDirection";
import RemoveFromLists from "@/components/RemoveFromLists";
import RemovedAccountsButton from "@/components/RemovedAccountsButton";
import ParLevelsButton from "@/components/ParLevelsButton";
import DistributorFilesBox from "@/components/DistributorFilesBox";
import DistributorContactsButton from "@/components/DistributorContactsButton";
import DistributorEmailButtons from "@/components/DistributorEmailButtons";
import { HIT_LIST_BY_DIST, HIT_RULE, HitListBody, exportHitList, hitShown, useHitList } from "@/components/HitList";
import { useActionItems, type ActionRow } from "@/components/SalesActionItems";
import {
  CARD,
  COLS_ACCOUNTS,
  COLS_GAPS,
  COLS_WB,
  CasesByMonth,
  Change,
  Dot,
  ExportButton,
  MUTED,
  Modal,
  Pill,
  Row,
  Stat,
  Tag,
  WhatsSellingList,
  accountRows,
  exportSheets,
  exportWhatsSelling,
  fmtChecked,
  fmtWeekdayDay,
  gapRows,
  wbRows,
} from "@/components/SalesDashboardHome";
import { REP_BY_DISTRIBUTOR } from "@/lib/salesAccounts";
import { CHECKINS_OFF_DISTRIBUTORS, DISTRIBUTOR_PAGES, SALES_START_BY_DIST, FILE_INVENTORY_DISTRIBUTORS, HIDE_EMAIL_SHEET_BUTTONS, NO_ACCOUNT_SLUGS, NO_INVENTORY_DISTRIBUTORS } from "@/lib/distributorPages";
import { CARRIED_DAYS, buildStoreReports, resolveLists, splitKey, statusFor, type DashOverview, type GapStore } from "@/lib/salesDashboard";
import { loadGapStores } from "@/lib/salesGapMany";
import { addDaysIso, brands, distColor, fmtDay, fmtN, kpis, pctChange, periodRange, winbacksIn, type DateRange, type HomeData, type Period } from "@/lib/salesDashHome";

interface StockData {
  updated_at: string | null;
  source: string | null; // 'ekos' | 'distributor' (uploaded file / typed in) | 'vip'
  inventory: { product: string; on_hand: number; per_week: number; weeks_left: number | null }[];
}
interface CheckinRow {
  checkin_date: string;
  rep: string | null;
  activity: string | null;
  notes: string | null;
  brands: string | null;
  contact: string | null;
  outlet_id: string;
  name: string;
  city: string | null;
  on_route: boolean;
}
interface RouteAccount {
  outlet_id: string;
  name: string | null;
  city: string | null;
  last_in_period: string | null;
  last_ever: string | null;
  visited: boolean;
}
interface CheckinData {
  from: string;
  to: string;
  total: number;
  accounts: number;
  with_notes: number;
  by_rep: { rep: string; n: number }[];
  checkins: CheckinRow[];
  route_period: { start: string; end: string; today: string };
  routes: { list_id: string; name: string; rep: string; synced_at: string; accounts: RouteAccount[] }[];
}
interface NewAccount {
  outlet_id: string;
  name: string;
  city: string | null;
  dist: string;
  fb: string;
  lb: string | null;
  ce12: number;
}
// Old Bay Area Distributing accounts (Markstein, 2026-11-12, per Chad): accounts
// that bought from Bay Area Distributing and haven't bought from Markstein since
// it took over (8/1/2024). Plan: claude/bad-accounts-vs-markstein-2026-11-12.md.
interface OldBadAccount {
  outlet_id: string;
  name: string;
  city: string | null;
  address: string | null;
  phone: string | null;
  premise: string | null;
  bad_name: string;
  bad_units_2023: number | null;
  last_buy: string | null;
  last_dist: string | null;
  lifetime_ce: number | null;
  last_checkin: string | null;
  contacts: number;
  // Superior non buy from Saccani: what they bought from Saccani and haven't
  // bought from Superior (from Superior's list, 11/12/2026).
  note?: string | null;
}
// Mussetter: Saccani stores not buying from Mussetter (2026-11-30, per Chad) —
// "(Saccani) Slipping now" / "(Saccani) Must win back". sql/mussetter_saccani_lists.sql.
interface SaccaniAccount {
  outlet_id: string;
  name: string;
  city: string | null;
  address: string | null;
  phone: string | null;
  premise: string | null;
  last_buy: string;
  dark: number;
  sac_ce: number | null;
  last_checkin: string | null;
  contacts: number;
}
interface SaccaniLists {
  as_of: string | null;
  slip: SaccaniAccount[];
  lost: SaccaniAccount[];
}
const COLS_SACCANI = [
  { header: "Account", key: "name", width: 32 },
  { header: "Premise", key: "premise", width: 12 },
  { header: "Address", key: "address", width: 28 },
  { header: "City", key: "city" },
  { header: "Phone", key: "phone" },
  { header: "Last Saccani order", key: "lb", width: 14 },
  { header: "Days since", key: "dark", width: 10 },
  { header: "CEs from Saccani (all time)", key: "ce", width: 14 },
  { header: "Last check-in", key: "checkin" },
  { header: "Contacts on file", key: "contacts", width: 10 },
  { header: "Outlet ID", key: "id", width: 12 },
];

interface OldBadData {
  as_of: string | null;
  accounts: OldBadAccount[];
  history: { outlet_id: string; month: string; product: string; size: string; dist: string; ce: number; last_buy: string | null }[];
}

// Superior's top 50 on- and off-premise craft accounts (2026-11-13, per Chad):
// "we're in" = has ordered from Superior, "not in" = hasn't.
interface Top50Account {
  outlet_id: string;
  name: string;
  city: string | null;
  address: string | null;
  phone: string | null;
  premise: string | null;
  list_premise: string | null;
  list_name: string;
  superior_last: string | null;
  last_buy: string | null;
  last_dist: string | null;
  lifetime_ce: number | null;
  last_checkin: string | null;
  contacts: number;
}
interface Top50Data {
  as_of: string | null;
  accounts: Top50Account[];
  history: { outlet_id: string; month: string; product: string; size: string; dist: string; ce: number; last_buy: string | null }[];
}
const COLS_TOP50 = [
  { header: "Account", key: "name", width: 32 },
  { header: "Name on Superior's list", key: "list", width: 30 },
  { header: "List", key: "listp", width: 14 },
  { header: "Address", key: "address", width: 28 },
  { header: "City", key: "city" },
  { header: "Phone", key: "phone" },
  { header: "Last Superior order", key: "sup" },
  { header: "Last order", key: "lb" },
  { header: "Last bought from", key: "from", width: 22 },
  { header: "CEs all time", key: "ce", width: 12 },
  { header: "Last check-in", key: "checkin" },
  { header: "Contacts on file", key: "contacts", width: 10 },
  { header: "Outlet ID", key: "id", width: 12 },
];

export interface AccountDetail {
  account: {
    outlet_id: string;
    name: string;
    address: string | null;
    city: string | null;
    zip: string | null;
    phone: string | null;
    distributor: string | null;
    premise: string | null;
    last_buy: string | null;
    first_buy: string | null;
    ce_12mo: number;
    lifetime_ce: number;
  } | null;
  as_of: string | null;
  sales: { month: string; product: string; size: string; ce: number; last_buy: string | null; dist?: string }[];
  all_time?: boolean;
  checkins: { checkin_date: string; rep: string | null; activity: string | null; notes: string | null; brands: string | null; contact?: string | null }[];
  contacts?: { name: string | null; title: string | null; phone: string | null; mobile: string | null; email: string | null; notes: string | null }[];
}

// Export columns — Old Bay Area Distributing accounts (2026-11-12).
const COLS_OLD_BAD = [
  { header: "Account", key: "name", width: 32 },
  { header: "Bay Area Distributing name", key: "bad", width: 30 },
  { header: "Premise", key: "premise", width: 12 },
  { header: "Address", key: "address", width: 28 },
  { header: "City", key: "city" },
  { header: "Phone", key: "phone" },
  { header: "Last order", key: "lb" },
  { header: "Last bought from", key: "from", width: 22 },
  { header: "CEs all time", key: "ce", width: 12 },
  { header: "Bay Area units Jan–Apr 2023", key: "units", width: 14 },
  { header: "Last check-in", key: "checkin" },
  { header: "Contacts on file", key: "contacts", width: 10 },
  { header: "Not buying from Superior", key: "note", width: 40 },
  { header: "Outlet ID", key: "id", width: 12 },
];
const COLS_OLD_BAD_HISTORY = [
  { header: "Account", key: "name", width: 32 },
  { header: "Month", key: "month", width: 10 },
  { header: "Item", key: "item", width: 30 },
  { header: "Size", key: "size", width: 22 },
  { header: "Bought from", key: "from", width: 22 },
  { header: "CEs", key: "ce", width: 8 },
  { header: "Last order that month", key: "lb", width: 14 },
  { header: "Outlet ID", key: "id", width: 12 },
];
// Today's priorities 4th button, per distributor: Markstein's "Old Bay Area
// Distributing accounts" (2026-11-12) and Superior's "Superior non buy from
// Saccani accounts" (2026-11-13). Same list + all-time account pop-up.
const OLD_LISTS: Record<string, {
  list: string;
  account: string;
  feature: string;
  label: string;
  desc: string;
  rule: string;
  oldHeader: string;
  unitsHeader: string;
  file: string;
  sheet: string;
  historyTitle: string;
}> = {
  Markstein: {
    list: "markstein_old_bad_list",
    account: "markstein_old_bad_account",
    feature: "feature:markstein-old-bad-accounts",
    label: "Old Bay Area Distributing accounts",
    desc: "Lost — bought from Bay Area, never from Markstein",
    rule: "Bay Area Distributing's 2023 top accounts that haven't bought from Markstein since it took over (8/1/2024). Biggest all-time buyers first.",
    oldHeader: "Bay Area Distributing name",
    unitsHeader: "Bay Area units Jan–Apr 2023",
    file: "Old Bay Area Distributing accounts",
    sheet: "Old Bay Area accounts",
    historyTitle: "Old Bay Area Distributing accounts — every month of what they bought, all time",
  },
  Superior: {
    list: "superior_saccani_nonbuy_list",
    account: "superior_saccani_nonbuy_account",
    feature: "feature:superior-saccani-nonbuy",
    label: "Superior non buy from Saccani accounts",
    desc: "Bought from Saccani but not Superior",
    rule: "Accounts that bought from Saccani and haven't bought those items from Superior (Superior's list, 11/12/2026). Remove an account once it buys again. Biggest all-time buyers first.",
    oldHeader: "Name on Superior's list",
    unitsHeader: "Saccani cases / kegs not bought from Superior",
    file: "Superior non buy from Saccani accounts",
    sheet: "Non buy from Saccani",
    historyTitle: "Superior non buy from Saccani accounts — every month of what they bought, all time",
  },
};

// "Mar 2023"
function fmtMonth(iso: string): string {
  const [y, m] = iso.slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, 1)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

// "Thu 10/22/26, 4:12 AM" — Pacific time.
function fmtStamp(ts: string): string {
  const tz = "America/Los_Angeles";
  const d = new Date(ts);
  const day = d.toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric", year: "2-digit", timeZone: tz }).replace(",", "");
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
  return `${day}, ${time}`;
}

// First day of a period, counted back from today (Pacific).
function periodStart(p: Exclude<Period, "custom">): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
  if (p === "ytd") return `${today.slice(0, 4)}-01-01`;
  const back = p === "30" ? 29 : p === "60" ? 59 : 89;
  return new Date(Date.parse(`${today}T12:00:00Z`) - back * 86400000).toISOString().slice(0, 10);
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

// ---------------------------------------------------------------------------
// Per-block date buttons (2026-10-22, per Chad: "move the date selector into
// each block, and have each block change with those buttons, instead of one
// button for all" — "30 60 90 year to date custom"). Each block (Check-ins,
// Win backs & new accounts (was "Follow up"), At a glance, What's selling) has its own choice, remembered per
// browser per page per block. 30 / 60 / 90 / YTD come with the page's main
// sales load; a custom range in a sales block loads its own numbers.
// ---------------------------------------------------------------------------
type BlockKey = "ck" | "fu" | "gl" | "ws";
interface BlockPeriod {
  period: Period;
  custom: DateRange | null;
}
const DIST_PERIODS: { key: Exclude<Period, "custom">; label: string; long: string }[] = [
  { key: "30", label: "30 days", long: "Last 30 days" },
  { key: "60", label: "60 days", long: "Last 60 days" },
  { key: "90", label: "90 days", long: "Last 90 days" },
  { key: "ytd", label: "Year to date", long: "Year to date" },
];
const DEFAULT_BP: BlockPeriod = { period: "30", custom: null };

function useBlockPeriod(dist: string, block: BlockKey): [BlockPeriod, (bp: BlockPeriod) => void] {
  const key = `fcb-dist-period-${dist}-${block}`;
  const [bp, setBp] = useState<BlockPeriod>(DEFAULT_BP);
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<BlockPeriod>;
      if (s.period === "custom" && s.custom?.from && s.custom?.to) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- restore the remembered choice
        setBp({ period: "custom", custom: s.custom });
      } else if (s.period && DIST_PERIODS.some((p) => p.key === s.period)) setBp({ period: s.period, custom: null });
    } catch {
      // ignore
    }
  }, [key]);
  const set = (next: BlockPeriod) => {
    setBp(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // ignore
    }
  };
  return [bp, set];
}

function periodLabel(bp: BlockPeriod): string {
  if (bp.period === "custom" && bp.custom) return `${fmtDay(bp.custom.from)} – ${fmtDay(bp.custom.to)}`;
  return DIST_PERIODS.find((p) => p.key === bp.period)?.long ?? "Last 30 days";
}

// Sales numbers for a block's custom range (null while loading / not custom).
// Blocks asking for the same range at the same moment share one request.
const customHomeInFlight = new Map<string, Promise<HomeData | null>>();
function useCustomHome(supabase: ReturnType<typeof createClient>, dist: string, bp: BlockPeriod, version: number): HomeData | null {
  const [state, setState] = useState<{ key: string; data: HomeData | null } | null>(null);
  const c = bp.period === "custom" ? bp.custom : null;
  const key = c ? `${dist}|${c.from}|${c.to}|${version}` : "";
  useEffect(() => {
    if (!key || !c) return;
    let cancelled = false;
    let req = customHomeInFlight.get(key);
    if (!req) {
      req = Promise.resolve(supabase.rpc("sales_dash_home", { p_current: [dist], p_big: 0, p_from: c.from, p_to: c.to })).then(
        ({ data, error }) => (error ? null : (data as HomeData)),
        () => null,
      );
      customHomeInFlight.set(key, req);
      void req.then(() => setTimeout(() => customHomeInFlight.delete(key), 10_000));
    }
    void req.then((data) => {
      if (!cancelled) setState({ key, data });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key covers dist + range + version
  }, [supabase, key]);
  return state && state.key === key ? state.data : null;
}

// The buttons drawn in each block's header.
function PeriodPicker({ value, onChange, asOf, salesNote }: { value: BlockPeriod; onChange: (bp: BlockPeriod) => void; asOf: string | null; salesNote?: boolean }) {
  const [showCustom, setShowCustom] = useState(false);
  const [draft, setDraft] = useState<DateRange>(value.custom ?? { from: "", to: "" });
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {DIST_PERIODS.map((p) => (
        <Pill
          key={p.key}
          on={value.period === p.key && !showCustom}
          onClick={() => {
            setShowCustom(false);
            onChange({ period: p.key, custom: null });
          }}
        >
          {p.label}
        </Pill>
      ))}
      <Pill
        on={value.period === "custom" || showCustom}
        onClick={() => {
          if (!showCustom && !draft.from) {
            const to = asOf ?? "";
            setDraft({ from: to ? addDaysIso(to, -29) : "", to });
          }
          setShowCustom(!showCustom);
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" />
        </svg>
        {value.period === "custom" && value.custom ? `${fmtDay(value.custom.from)} – ${fmtDay(value.custom.to)}` : "Custom dates"}
      </Pill>
      {showCustom && (
        <form
          className="flex basis-full flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.from || !draft.to) return;
            const r = draft.from <= draft.to ? draft : { from: draft.to, to: draft.from };
            setDraft(r);
            setShowCustom(false);
            onChange({ period: "custom", custom: r });
          }}
        >
          <label className={`flex items-center gap-1.5 text-[13px] ${MUTED}`}>
            From
            <input
              type="date"
              value={draft.from}
              onChange={(e) => setDraft({ ...draft, from: e.target.value })}
              className="min-h-9 rounded-full border border-neutral-700 bg-neutral-950 px-3 text-[13px] text-neutral-100 [color-scheme:dark]"
            />
          </label>
          <label className={`flex items-center gap-1.5 text-[13px] ${MUTED}`}>
            To
            <input
              type="date"
              value={draft.to}
              onChange={(e) => setDraft({ ...draft, to: e.target.value })}
              className="min-h-9 rounded-full border border-neutral-700 bg-neutral-950 px-3 text-[13px] text-neutral-100 [color-scheme:dark]"
            />
          </label>
          <button
            type="submit"
            disabled={!draft.from || !draft.to}
            className="inline-flex min-h-9 items-center rounded-full border border-[#6abc46]/45 bg-[#6abc46]/15 px-3.5 text-[13px] font-semibold text-neutral-50 hover:bg-[#6abc46]/25 disabled:opacity-50"
          >
            Apply
          </button>
        </form>
      )}
      {salesNote && value.period === "custom" && value.custom && asOf && value.custom.to > asOf && (
        <span className="basis-full text-[11.5px] text-neutral-500">Sales numbers go through {fmtDay(asOf)} (latest sales in LilyPad).</span>
      )}
    </div>
  );
}

export default function DistributorPageClient({
  dist,
  viewerName,
  canSalesSheets = false,
}: {
  dist: string;
  viewerName: string | null;
  canSalesSheets?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  // Each block's own date buttons (2026-10-22).
  const [ckP, setCkP] = useBlockPeriod(dist, "ck");
  const [fuP, setFuP] = useBlockPeriod(dist, "fu");
  const [glP, setGlP] = useBlockPeriod(dist, "gl");
  const [wsP, setWsP] = useBlockPeriod(dist, "ws");
  const [ov, setOv] = useState<DashOverview | null>(null);
  const [home, setHome] = useState<HomeData | null>(null);
  const [stock, setStock] = useState<StockData | null>(null);
  // outlet_id → "On" / "Off" premise (2026-10-22, per Chad).
  const [premise, setPremise] = useState<Record<string, string>>({});
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  // null = nothing clicked yet → the first button (see attKeys).
  const [attPick, setAtt] = useState<"gaps" | "slip" | "sslip" | "lost" | "slost" | "bad" | "in50" | "out50" | "hit" | null>(null);
  // Mussetter only: (Saccani) Slipping now / (Saccani) Must win back.
  const sacOn = dist === "Mussetter";
  const [sac, setSac] = useState<SaccaniLists | null>(null);
  const sacNew = useNewFeature("feature:mussetter-saccani-lists");
  // Hit list (2026-11-24, per Chad) — Matagrano, Valley Wide, Mussetter. See HitList.tsx.
  const hitKey = HIT_LIST_BY_DIST[dist] ?? null;
  const hitNew = useNewFeature(`feature:dist-hit-list-${dist.toLowerCase().trim().replace(/\s+/g, "-")}`);
  const [hitView, setHitView] = useState<"todo" | "won">("todo");
  // Superior's top 50 accounts (Superior only, 2026-11-13).
  const [top50, setTop50] = useState<Top50Data | null>(null);
  const top50New = useNewFeature("feature:superior-top50");
  const [top50Prem, setTop50Prem] = useState<"all" | "On" | "Off">("all");
  // Old accounts list — Markstein (Old Bay Area Distributing, 2026-11-12) and
  // Superior (non buy from Saccani, 2026-11-13). See OLD_LISTS.
  const oldCfg = OLD_LISTS[dist] ?? null;
  const [oldBad, setOldBad] = useState<OldBadData | null>(null);
  const oldBadNew = useNewFeature(oldCfg?.feature ?? "feature:markstein-old-bad-accounts");
  const [follow, setFollow] = useState<"won" | "new">("won");
  const [openId, setOpenId] = useState<string | null>(null);
  // Chain list pop-ups (2026-10-22, per Chad): All Chain Mandates / Chain Authorizations.
  const [chainList, setChainList] = useState<"mandate" | "flex" | null>(null);
  const chainListsNew = useNewFeature(`feature:dist-chain-lists-${dist.toLowerCase().trim().replace(/\s+/g, "-")}`);
  // Buying accounts (60 days) pop-up (2026-11-04, per Chad): every account that
  // ordered in the last 60 days and what it bought.
  const [buyingOpen, setBuyingOpen] = useState(false);
  const buyingNew = useNewFeature(`feature:dist-buying-accounts-${dist.toLowerCase().trim().replace(/\s+/g, "-")}`);
  // Sales Sheets button (2026-11-10, per Chad).
  const salesSheetsNew = useNewFeature(`feature:dist-sales-sheets-${dist.toLowerCase().trim().replace(/\s+/g, "-")}`);
  // Markstein On Hand Inventory pop-up (2026-10-29).
  const [stockOpen, setStockOpen] = useState(false);
  const stockBtnNew = useNewFeature("feature:markstein-on-hand-inventory");
  const [busy, setBusy] = useState<string | null>(null);

  const [checkins, setCheckins] = useState<CheckinData | null>(null);
  const [ckTab, setCkTab] = useState<"in" | "not">("in");

  const load = useCallback(async () => {
    // p_big 0: Must win back lists EVERY account lost in the last year (Chad,
    // 2026-10-22: "90+ day lost, all accounts"), not just 50+ case ones.
    const [h, s, o, m, pr] = await Promise.all([
      supabase.rpc("sales_dash_home", { p_current: [dist], p_big: 0, p_from: null, p_to: null }),
      supabase.rpc("sales_territory_stock", { p_dist: dist }),
      supabase.rpc("sales_dash_overview"),
      supabase.from("sales_data_meta").select("imported_at").eq("id", 1).maybeSingle(),
      supabase.rpc("sales_territory_premise", { p_dist: dist }),
    ]);
    const e = h.error ?? s.error ?? o.error;
    if (e) {
      setErr(e.message);
      return;
    }
    setErr(null);
    setHome(h.data as HomeData);
    setStock(s.data as StockData);
    setPremise(((pr.data as Record<string, string> | null) ?? {}));
    setOv(o.data as DashOverview);
    setCheckedAt((m.data?.imported_at as string | null) ?? null);
    setVersion((v) => v + 1);
  }, [supabase, dist]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load from the database
    load();
  }, [load]);

  // Live: a LilyPad sync stamps sales_data_meta when it finishes → reload.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const ch = supabase
      .channel(`distributor-${dist}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "sales_data_meta" }, () => {
        if (t) clearTimeout(t);
        t = setTimeout(() => load(), 800);
      })
      .subscribe();
    return () => {
      if (t) clearTimeout(t);
      supabase.removeChannel(ch);
    };
  }, [supabase, load, dist]);

  // Check-ins follow their own block's buttons (counted back from today).
  const loadCheckins = useCallback(async () => {
    if (CHECKINS_OFF_DISTRIBUTORS.includes(dist)) return;
    if (ckP.period === "custom" && !ckP.custom) return;
    const args =
      ckP.period === "custom" && ckP.custom
        ? { p_dist: dist, p_from: ckP.custom.from, p_to: ckP.custom.to }
        : { p_dist: dist, p_from: periodStart(ckP.period as Exclude<Period, "custom">), p_to: null };
    const { data, error } = await supabase.rpc("sales_territory_checkins", args);
    if (error) setErr(error.message);
    else setCheckins(data as CheckinData);
  }, [supabase, dist, ckP]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load from the database
    loadCheckins();
  }, [loadCheckins, version]);

  // Old accounts list — Markstein + Superior only; reloads with the page.
  useEffect(() => {
    if (!oldCfg) return;
    let cancelled = false;
    supabase.rpc(oldCfg.list).then(({ data, error }) => {
      if (cancelled) return;
      if (error) setErr(error.message);
      else setOldBad(data as OldBadData);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, oldCfg, version]);
  // Superior's top 50 — Superior only; reloads with the page.
  useEffect(() => {
    if (dist !== "Superior") return;
    let cancelled = false;
    supabase.rpc("superior_top50_list").then(({ data, error }) => {
      if (cancelled) return;
      if (error) setErr(error.message);
      else setTop50(data as Top50Data);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, dist, version]);
  // Mussetter's Saccani lists — Mussetter only; reloads with the page.
  useEffect(() => {
    if (!sacOn) return;
    let cancelled = false;
    supabase.rpc("mussetter_saccani_lists").then(({ data, error }) => {
      if (cancelled) return;
      if (error) setErr(error.message);
      else setSac(data as SaccaniLists);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, sacOn, version]);
  // Mussetter's CEs by month: all sales in Mussetter's territory, any distributor
  // (Chad 11/30). sql/mussetter_territory_monthly.sql.
  const [terrMonthly, setTerrMonthly] = useState<{ month: string; ce: number }[] | null>(null);
  useEffect(() => {
    if (!sacOn) return;
    let cancelled = false;
    supabase.rpc("mussetter_territory_monthly").then(({ data, error }) => {
      if (cancelled) return;
      if (error) setErr(error.message);
      else setTerrMonthly((data as { month: string; ce: number }[]) ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, sacOn, version]);
  const sacIds = useMemo(() => new Set([...(sac?.slip ?? []), ...(sac?.lost ?? [])].map((a) => a.outlet_id)), [sac]);
  // Old Saccani stores picked from Search accounts (Mussetter) — they open with
  // the all-time Saccani pop-up.
  const [searchSacIds, setSearchSacIds] = useState<Set<string>>(() => new Set());
  const hit = useHitList(supabase, hitKey, version, setErr);
  const hitIds = useMemo(() => new Set((hit?.accounts ?? []).map((a) => a.outlet_id)), [hit]);
  const top50Ids = useMemo(() => new Set((top50?.accounts ?? []).map((a) => a.outlet_id)), [top50]);
  const top50In = (top50?.accounts ?? []).filter((a) => a.superior_last);
  const top50Out = (top50?.accounts ?? []).filter((a) => !a.superior_last);
  // On / off premise picker for the Top 100 lists (2026-11-13, per Chad) —
  // the list and Export follow it.
  const top50PremLabel = top50Prem === "On" ? " - On premise" : top50Prem === "Off" ? " - Off premise" : "";
  const oldBadIds = useMemo(() => new Set((oldBad?.accounts ?? []).map((a) => a.outlet_id)), [oldBad]);

  const resolved = useMemo(() => (ov ? resolveLists(ov) : null), [ov]);
  const actions = useActionItems(supabase, ov, resolved, version, dist);

  const rep = REP_BY_DISTRIBUTOR[dist] ?? null;
  // Check-ins turned off for this distributor (no rep right now) — see
  // CHECKINS_OFF_DISTRIBUTORS in lib/distributorPages.ts.
  const checkinsOff = CHECKINS_OFF_DISTRIBUTORS.includes(dist);
  const pageSlug = DISTRIBUTOR_PAGES.find((p) => p.name === dist)?.slug ?? null;
  const hello = viewerName?.split(/\s+/)[0] ?? null;
  const gaps = (actions.rows ?? []).filter((r) => r.store.distributor === dist).sort((a, b) => b.impact - a.impact);
  const attention = (home?.attention ?? []).filter((a) => a.dist === dist);
  const slip = attention.filter((a) => a.stage === "plost");
  const lost = attention.filter((a) => a.stage === "lost");
  // Each sales block: its own period; a custom range uses its own loaded
  // numbers (null = still loading → the block says "Loading these dates…").
  const fuCustom = useCustomHome(supabase, dist, fuP, version);
  const glCustom = useCustomHome(supabase, dist, glP, version);
  const wsCustom = useCustomHome(supabase, dist, wsP, version);
  const homeFor = (bp: BlockPeriod, c: HomeData | null) => (bp.period === "custom" ? (c?.as_of ? c : null) : home?.as_of ? home : null);
  const fuHome = homeFor(fuP, fuCustom);
  const glHome = homeFor(glP, glCustom);
  const wsHome = homeFor(wsP, wsCustom);
  const ckLabel = periodLabel(ckP);
  const fuLabel = periodLabel(fuP);
  const glLabel = periodLabel(glP);
  const wsLabel = periodLabel(wsP);
  const k = glHome ? kpis(glHome, glP.period, dist) : null;
  const wins = fuHome ? winbacksIn(fuHome, fuP.period, dist) : [];
  // New accounts whose first order falls in Follow up's period.
  const fuRange = fuHome ? periodRange(fuHome, fuP.period) : null;
  const newAccts = (((fuHome as (HomeData & { new_accounts?: NewAccount[] }) | null)?.new_accounts ?? []) as NewAccount[]).filter(
    (a) => a.dist === dist && (!fuRange || (a.fb >= fuRange.from && a.fb <= fuRange.to)),
  );
  const topBrands = wsHome ? brands(wsHome, wsP.period, dist, 999) : [];
  const myCheckins =
    glHome?.checkins && rep
      ? glHome.checkins.filter((c) => c.p === glP.period && (c.rep ?? "").trim().toLowerCase().split(/\s+/)[0] === rep.toLowerCase()).reduce((t, c) => t + (Number(c.n) || 0), 0)
      : null;

  const low = (stock?.inventory ?? []).filter((i) => i.per_week > 0 && (i.on_hand <= 0 || (i.weeks_left ?? 99) < 2));

  const ATT: Record<"gaps" | "slip" | "sslip" | "lost" | "slost" | "bad" | "in50" | "out50" | "hit", { label: string; desc: string; count: number | null; rule: string }> = {
    sslip: {
      label: "(Saccani) Slipping now",
      desc: "61–90 days since their last Saccani order",
      count: sac ? sac.slip.length : null,
      rule: "Stores that bought from Saccani, last ordered 61–90 days ago, and haven't bought from Mussetter. Mussetter's area only. Biggest Saccani buyers first.",
    },
    slost: {
      label: "(Saccani) Must win back",
      desc: "90+ days, lost since 1/1/26",
      count: sac ? sac.lost.length : null,
      rule: "Stores that bought from Saccani, last ordered 90+ days ago (on or after 1/1/2026), and haven't bought from Mussetter. Mussetter's area only. Biggest Saccani buyers first.",
    },
    gaps: { label: "Must-carry gaps", desc: "Chain stores not buying a must-carry item", count: actions.rows ? gaps.length : null, rule: "Stores not buying an item their chain says they must carry. Biggest first." },
    slip: { label: "Slipping now", desc: "61–90 day non-buy, all accounts", count: slip.length, rule: "61–90 days since their last order — still saveable. Biggest 12-month buyers first." },
    lost: { label: "Must win back", desc: "90+ day lost, all accounts", count: lost.length, rule: "Lost in the last year (90+ days quiet). Biggest 12-month buyers first." },
    bad: {
      label: oldCfg?.label ?? "",
      desc: oldCfg?.desc ?? "",
      count: oldBad ? oldBad.accounts.length : null,
      rule: oldCfg?.rule ?? "",
    },
    in50: {
      label: "Top 100 — we're in",
      desc: "Superior's top 100 accounts buying from Superior",
      count: top50 ? top50In.length : null,
      rule: "Superior's top 100 independent craft accounts (top 50 on premise + top 50 off premise, Superior's lists 11/12/2026) that have ordered from Superior. Biggest all-time buyers first.",
    },
    out50: {
      label: "Top 100 — not in",
      desc: "Superior's top 100 accounts not buying from Superior — go after these",
      count: top50 ? top50Out.length : null,
      rule: "Superior's top 100 independent craft accounts (top 50 on premise + top 50 off premise, Superior's lists 11/12/2026) with no order from Superior yet. They move to \"we're in\" as soon as Superior sells to them. Biggest all-time buyers first.",
    },
    hit: {
      label: hit?.list.title ?? "Hit list",
      desc: "Lapsed accounts to win back — live",
      count: hit ? hitShown(hit, "todo").length : null,
      rule: HIT_RULE,
    },
  };
  // No must-carry gaps → that button moves to the end (2026-12-04, per Chad:
  // "if ther eare no must carry gaps, make it the last button").
  const noGaps = !!actions.rows && gaps.length === 0;
  const attKeys: (keyof typeof ATT)[] = [
    ...(noGaps ? [] : (["gaps"] as const)),
    "slip",
    ...(sacOn ? (["sslip"] as const) : []),
    "lost",
    ...(sacOn ? (["slost"] as const) : []),
    ...(oldCfg ? (["bad"] as const) : []),
    ...(dist === "Superior" ? (["out50", "in50"] as const) : []),
    ...(hitKey ? (["hit"] as const) : []),
    ...(noGaps ? (["gaps"] as const) : []),
  ];
  const att = attPick && attKeys.includes(attPick) ? attPick : attKeys[0];
  const top50Shown = (att === "in50" ? top50In : top50Out).filter((a) => top50Prem === "all" || a.list_premise === top50Prem);

  const exportAtt = async () => {
    setBusy("att");
    try {
      if (att === "gaps") await exportSheets(`${dist} - must-carry gaps - ${home?.as_of}.xlsx`, [{ name: "Must-carry gaps", title: `${dist} — must-carry gaps`, cols: COLS_GAPS, rows: gapRows(gaps) }]);
      else if (att === "bad") {
        const names = new Map((oldBad?.accounts ?? []).map((a) => [a.outlet_id, a.name]));
        await exportSheets(`${oldCfg?.file ?? ATT.bad.label} - ${oldBad?.as_of ?? home?.as_of}.xlsx`, [
          {
            name: oldCfg?.sheet ?? ATT.bad.label,
            title: `${ATT.bad.label} · ${ATT.bad.rule}`,
            cols: COLS_OLD_BAD.filter((c) => c.key !== "note" || dist === "Superior").map((c) =>
              c.key === "bad" ? { ...c, header: oldCfg?.oldHeader ?? c.header } : c.key === "units" ? { ...c, header: oldCfg?.unitsHeader ?? c.header } : c,
            ),
            rows: (oldBad?.accounts ?? []).map((a) => ({
              name: a.name,
              bad: a.bad_name,
              premise: a.premise === "On" ? "On-premise" : a.premise === "Off" ? "Off-premise" : "",
              address: a.address ?? "",
              city: a.city ?? "",
              phone: a.phone ?? "",
              lb: a.last_buy ?? "",
              from: a.last_dist ?? "",
              ce: Number(a.lifetime_ce) || 0,
              units: a.bad_units_2023 ?? "",
              ...(a.note ? { note: a.note } : {}),
              checkin: a.last_checkin ?? "",
              contacts: a.contacts,
              id: a.outlet_id,
            })),
          },
          {
            name: "What they bought (all time)",
            title: oldCfg?.historyTitle ?? ATT.bad.label,
            cols: COLS_OLD_BAD_HISTORY,
            rows: (oldBad?.history ?? []).map((h) => ({
              name: names.get(h.outlet_id) ?? h.outlet_id,
              month: h.month.slice(0, 7),
              item: h.product,
              size: h.size,
              from: h.dist,
              ce: Number(h.ce) || 0,
              lb: h.last_buy ?? "",
              id: h.outlet_id,
            })),
          },
        ]);
      } else if (att === "sslip" || att === "slost") {
        const list = (att === "sslip" ? sac?.slip : sac?.lost) ?? [];
        await exportSheets(`${dist} - ${ATT[att].label} - ${sac?.as_of ?? home?.as_of}.xlsx`, [
          {
            name: att === "sslip" ? "Saccani slipping now" : "Saccani must win back",
            title: `${dist} — ${ATT[att].label} · ${ATT[att].rule}`,
            cols: COLS_SACCANI,
            rows: list.map((a) => ({
              name: a.name,
              premise: a.premise === "On" ? "On-premise" : a.premise === "Off" ? "Off-premise" : "",
              address: a.address ?? "",
              city: a.city ?? "",
              phone: a.phone ?? "",
              lb: a.last_buy,
              dark: a.dark,
              ce: Number(a.sac_ce) || 0,
              checkin: a.last_checkin ?? "",
              contacts: a.contacts,
              id: a.outlet_id,
            })),
          },
        ]);
      } else if (att === "hit") {
        if (hit) await exportHitList(hit, hitShown(hit, hitView), `${dist} ${hit.list.title}${hitView === "won" ? " - won back" : ""}`);
      } else if (att === "in50" || att === "out50") {
        const list = top50Shown;
        const ids = new Set(list.map((a) => a.outlet_id));
        const names = new Map(list.map((a) => [a.outlet_id, a.name]));
        await exportSheets(`Superior ${ATT[att].label}${top50PremLabel} - ${top50?.as_of ?? home?.as_of}.xlsx`, [
          {
            name: att === "in50" ? "Top 100 - we're in" : "Top 100 - not in",
            title: `${ATT[att].label}${top50PremLabel} · ${ATT[att].rule}`,
            cols: COLS_TOP50,
            rows: list.map((a) => ({
              name: a.name,
              list: a.list_name,
              listp: a.list_premise === "On" ? "On-premise" : "Off-premise",
              address: a.address ?? "",
              city: a.city ?? "",
              phone: a.phone ?? "",
              sup: a.superior_last ?? "",
              lb: a.last_buy ?? "",
              from: a.last_dist ?? "",
              ce: Number(a.lifetime_ce) || 0,
              checkin: a.last_checkin ?? "",
              contacts: a.contacts,
              id: a.outlet_id,
            })),
          },
          {
            name: "What they bought (all time)",
            title: `${ATT[att].label} — every month of what they bought, all time`,
            cols: COLS_OLD_BAD_HISTORY,
            rows: (top50?.history ?? [])
              .filter((h) => ids.has(h.outlet_id))
              .map((h) => ({
                name: names.get(h.outlet_id) ?? h.outlet_id,
                month: h.month.slice(0, 7),
                item: h.product,
                size: h.size,
                from: h.dist,
                ce: Number(h.ce) || 0,
                lb: h.last_buy ?? "",
                id: h.outlet_id,
              })),
          },
        ]);
      } else
        await exportSheets(`${dist} - ${ATT[att].label} - ${home?.as_of}.xlsx`, [
          { name: ATT[att].label, title: `${dist} — ${ATT[att].label} · ${ATT[att].rule}`, cols: COLS_ACCOUNTS, rows: accountRows(att === "slip" ? slip : lost) },
        ]);
    } finally {
      setBusy(null);
    }
  };
  const exportFollow = async () => {
    setBusy("follow");
    try {
      if (follow === "won") await exportSheets(`${dist} - win backs - ${fuLabel} - ${home?.as_of}.xlsx`, [{ name: "Win backs", title: `${dist} — win backs — ${fuLabel}`, cols: COLS_WB, rows: wbRows(wins) }]);
      else
        await exportSheets(`${dist} - new accounts - ${fuLabel} - ${home?.as_of}.xlsx`, [
          {
            name: "New accounts",
            title: `${dist} — new accounts — ${fuLabel}`,
            cols: [
              { header: "Account", key: "name", width: 32 },
              { header: "City", key: "city" },
              { header: "First order", key: "fb" },
              { header: "Last order", key: "lb" },
              { header: "CEs last 12 months", key: "ce12" },
            ],
            rows: newAccts.map((a) => ({ name: a.name, city: a.city ?? "", fb: fmtDay(a.fb), lb: fmtDay(a.lb), ce12: Math.round(Number(a.ce12) || 0) })),
          },
        ]);
    } finally {
      setBusy(null);
    }
  };
  const stockLine = !stock?.updated_at
    ? NO_INVENTORY_DISTRIBUTORS.includes(dist)
      ? `${dist} doesn't report inventory yet`
      : FILE_INVENTORY_DISTRIBUTORS.includes(dist)
        ? "No inventory file uploaded yet"
        : "No inventory report for this distributor yet"
    : `${stock.source === "ekos" ? "Updated from Ekos" : "Imported from file"}: ${fmtStamp(stock.updated_at)}`;

  const exportStock = async () => {
    setBusy("stock");
    try {
      await exportSheets(`${dist} - inventory.xlsx`, [
        {
          name: "Inventory",
          title: `${dist} inventory — ${stockLine}`,
          cols: [
            { header: "Product", key: "product", width: 44 },
            { header: "On hand", key: "on_hand" },
            { header: "Sells per week", key: "per_week" },
            { header: "Weeks on hand", key: "weeks_left" },
          ],
          rows: (stock?.inventory ?? []).map((i) => ({ ...i, weeks_left: i.weeks_left ?? "" })),
        },
      ]);
    } finally {
      setBusy(null);
    }
  };

  // Check-ins block
  const rp = checkins?.route_period ?? null;
  const routes = checkins?.routes ?? [];
  const notVisited = routes.flatMap((r) => r.accounts.filter((a) => !a.visited).map((a) => ({ ...a, rep: r.rep })));
  const exportCheckins = async () => {
    if (!checkins) return;
    setBusy("ck");
    try {
      const sheets: Parameters<typeof exportSheets>[1] = [
        {
          name: "Check-ins",
          title: `${dist} check-ins — ${ckLabel} (${fmtDay(checkins.from)} – ${fmtDay(checkins.to)})`,
          cols: [
            { header: "Date", key: "date", width: 11 },
            { header: "Account", key: "name", width: 32 },
            { header: "City", key: "city" },
            { header: "Rep", key: "rep" },
            { header: "Activity", key: "activity", width: 18 },
            { header: "On route", key: "route", width: 9 },
            { header: "Notes", key: "notes", width: 60 },
            { header: "Brands sampled", key: "brands", width: 30 },
          ],
          rows: checkins.checkins.map((c) => ({
            date: fmtDay(c.checkin_date),
            name: c.name,
            city: c.city ?? "",
            rep: c.rep ?? "",
            activity: c.activity ?? "",
            route: c.on_route ? "Yes" : "",
            notes: c.notes ?? "",
            brands: c.brands ?? "",
          })),
        },
      ];
      for (const r of routes) {
        sheets.push({
          name: `Route - ${r.rep.split(" ")[0]}`.slice(0, 31),
          title: `${r.name} — ${r.rep} — ${fmtDay(rp?.start)} – ${fmtDay(rp?.end)}`,
          cols: [
            { header: "Account", key: "name", width: 32 },
            { header: "City", key: "city" },
            { header: "Checked in this period", key: "visited", width: 12 },
            { header: "Last check-in this period", key: "last", width: 14 },
            { header: "Last check-in ever", key: "ever", width: 14 },
          ],
          rows: r.accounts.map((a) => ({
            name: a.name ?? a.outlet_id,
            city: a.city ?? "",
            visited: a.visited ? "Yes" : "No",
            last: fmtDay(a.last_in_period),
            ever: a.last_ever ? fmtDay(a.last_ever) : "Never",
          })),
        });
      }
      await exportSheets(`${dist} - check-ins - ${ckLabel}.xlsx`, sheets);
    } finally {
      setBusy(null);
    }
  };

  const prem = (id: string) => (premise[id] === "On" ? "On-premise · " : premise[id] === "Off" ? "Off-premise · " : "");
  const gapRowsView = gaps.map((r: ActionRow) => (
    <Row
      key={r.store.outlet_id}
      left={<Dot color="#ef6a55" />}
      title={`${r.store.name}${r.store.city ? ` · ${r.store.city}` : ""}`}
      sub={`${prem(r.store.outlet_id)}Not buying ${r.missing.map((m) => `${m.product} ${m.size}`).join(", ")} (${r.chain} must-carry)`}
      value={fmtN(r.impact)}
      valueLabel="CEs / yr at stake"
      onClick={() => setOpenId(r.store.outlet_id)}
    />
  ));
  const oldBadRowsView = (oldBad?.accounts ?? []).map((a) => (
    <Row
      key={a.outlet_id}
      left={<Dot color="#ef6a55" />}
      title={`${a.name}${a.city ? ` · ${a.city}` : ""}`}
      sub={`${a.premise === "On" ? "On-premise · " : a.premise === "Off" ? "Off-premise · " : ""}${a.note ? `Not buying from Superior: ${a.note} · ` : ""}${a.last_buy ? `last order ${fmtDay(a.last_buy)}${a.last_dist ? ` from ${a.last_dist}` : ""}` : "no orders on record"}${a.last_checkin ? ` · last check-in ${fmtDay(a.last_checkin)}` : " · no check-in on record"}`}
      value={fmtN(Number(a.lifetime_ce) || 0)}
      valueLabel="CEs all time"
      onClick={() => setOpenId(a.outlet_id)}
    />
  ));
  const sacRowsView = ((att === "sslip" ? sac?.slip : sac?.lost) ?? []).map((a) => (
    <Row
      key={a.outlet_id}
      left={<Dot color={att === "sslip" ? "#f0a63c" : "#ef6a55"} />}
      title={`${a.name}${a.city ? ` · ${a.city}` : ""}`}
      sub={`${a.premise === "On" ? "On-premise · " : a.premise === "Off" ? "Off-premise · " : ""}${a.dark} days since the last Saccani order (${fmtDay(a.last_buy)})${a.last_checkin ? ` · last check-in ${fmtDay(a.last_checkin)}` : " · no check-in on record"}`}
      value={fmtN(Number(a.sac_ce) || 0)}
      valueLabel="CEs from Saccani"
      onClick={() => setOpenId(a.outlet_id)}
    />
  ));
  const top50RowsView = top50Shown.map((a) => (
    <Row
      key={a.outlet_id}
      left={<Dot color={a.superior_last ? "#6abc46" : "#ef6a55"} />}
      title={`${a.name}${a.city ? ` · ${a.city}` : ""}`}
      sub={`${a.list_premise === "On" ? "On-premise · " : "Off-premise · "}${a.superior_last ? `last Superior order ${fmtDay(a.superior_last)}` : a.last_buy ? `no Superior order yet · last order ${fmtDay(a.last_buy)}${a.last_dist ? ` from ${a.last_dist}` : ""}` : "never bought Full Circle"}${a.last_checkin ? ` · last check-in ${fmtDay(a.last_checkin)}` : " · no check-in on record"}`}
      value={fmtN(Number(a.lifetime_ce) || 0)}
      valueLabel="CEs all time"
      onClick={() => setOpenId(a.outlet_id)}
    />
  ));
  const acctRowsView = (att === "slip" ? slip : lost).map((a) => (
    <Row
      key={a.outlet_id}
      left={<Dot color={att === "slip" ? "#f0a63c" : "#ef6a55"} />}
      title={`${a.name}${a.city ? ` · ${a.city}` : ""}`}
      sub={`${prem(a.outlet_id)}${a.dark} days since the last order (${fmtDay(a.lb)})${a.checkin ? ` · last check-in ${fmtDay(a.checkin.date)}` : " · no check-in on record"}`}
      value={fmtN(a.ce12)}
      valueLabel="CEs last 12 mo"
      onClick={() => setOpenId(a.outlet_id)}
    />
  ));

  // Stock list (low/out box + full inventory) — shown in the Stock block, or in
  // the Markstein On Hand Inventory pop-up on Markstein (2026-10-29).
  const stockContent = (
    <>
      {low.length > 0 && (
        <div className="flex flex-col gap-1.5 rounded-xl border border-red-500/30 bg-red-500/5 p-3">
          <span className="text-xs font-semibold text-[#ffab9c]">Running low or out ({low.length})</span>
          {low.map((i) => (
            <span key={i.product} className="flex justify-between gap-3 text-[13px]">
              <span className="min-w-0 truncate text-neutral-200">{i.product}</span>
              <span className="whitespace-nowrap font-mono text-neutral-300">{i.on_hand <= 0 ? "Out" : `${i.weeks_left} wks`}</span>
            </span>
          ))}
        </div>
      )}
      <div className="max-h-64 overflow-y-auto">
        <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-x-4 gap-y-1.5 text-[13px]">
          <span className="text-[11px] text-neutral-500">Product</span>
          <span className="text-right text-[11px] text-neutral-500">On hand</span>
          <span className="text-right text-[11px] text-neutral-500">Per week</span>
          <span className="text-right text-[11px] text-neutral-500">Weeks on hand</span>
          {(stock?.inventory ?? []).map((i) => (
            <span key={i.product} className="contents">
              <span className="min-w-0 truncate text-neutral-200">{i.product}</span>
              <span className="text-right font-mono">{fmtN(i.on_hand)}</span>
              <span className="text-right font-mono text-neutral-400">{fmtN(i.per_week)}</span>
              <span className={`text-right font-mono ${i.weeks_left !== null && i.weeks_left < 2 ? "text-[#ffab9c]" : "text-neutral-300"}`}>{i.weeks_left ?? "—"}</span>
            </span>
          ))}
        </div>
      </div>
      {!(stock?.inventory ?? []).length && <p className={`text-[13px] ${MUTED}`}>Nothing to show yet.</p>}
    </>
  );

  return (
    <div className="flex flex-col gap-5 p-6">
      <div className="flex flex-wrap items-end gap-x-12 gap-y-3">
        <div className="flex flex-col gap-1.5">
          <h1 className="flex items-center gap-2.5 text-2xl font-bold text-neutral-100">
            <Dot color={distColor(dist)} glow />
            {dist}
            {rep && <span className="text-base font-normal text-neutral-500">· {rep}</span>}
          </h1>
          <p className={`text-[13px] ${MUTED}`}>
            {hello ? `Good to see you, ${hello}. ` : ""}Latest sales in LilyPad: <span className="text-neutral-200">{fmtWeekdayDay(home?.as_of ?? null)}</span>
            {checkedAt && (
              <>
                {" "}
                · Last checked for new sales: <span className="text-neutral-200">{fmtChecked(checkedAt)}</span>
              </>
            )}
          </p>
          {/* All Chain Mandates / Chain Authorizations / Buying accounts / Contacts …
              (2026-10-22, per Chad). Moved 2026-12-04 from the right of the
              greeting to just under it (Chad's screenshot: "please put these
              back over here"). */}
          <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
            {(["mandate", "flex"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setChainList(k);
                  chainListsNew.dismiss();
                }}
                className="flex items-center gap-1.5 rounded-lg border border-[#6abc46]/40 bg-[#6abc46]/10 px-3.5 py-2 text-sm font-semibold text-neutral-100 hover:bg-[#6abc46]/20"
              >
                {k === "mandate" ? "All Chain Mandates" : "Chain Authorizations"}
                {k === "mandate" && chainListsNew.isNew && <NewBadge inline />}
              </button>
            ))}
            {/* Buying accounts (60 days) — 2026-11-04, per Chad. Not on Coast /
                Superior (no accounts in LilyPad). */}
            {pageSlug && !NO_ACCOUNT_SLUGS.includes(pageSlug) && (
              <button
                type="button"
                onClick={() => {
                  setBuyingOpen(true);
                  buyingNew.dismiss();
                }}
                className="flex items-center gap-1.5 rounded-lg border border-[#6abc46]/40 bg-[#6abc46]/10 px-3.5 py-2 text-sm font-semibold text-neutral-100 hover:bg-[#6abc46]/20"
              >
                Buying accounts (60 days)
                {buyingNew.isNew && <NewBadge inline />}
              </button>
            )}
            {/* Contacts (2026-11-24, per Chad): the distributor's own people, then
                every contact on its accounts — components/DistributorContactsButton.tsx. */}
            {pageSlug && <DistributorContactsButton supabase={supabase} dist={dist} slug={pageSlug} onOpenAccount={(id) => setOpenId(id)} />}
            {/* Emails sent + Replies (2026-11-25, per Chad) — which accounts got our
                emails, and who replied — components/DistributorEmailButtons.tsx. */}
            {pageSlug && !HIDE_EMAIL_SHEET_BUTTONS.includes(dist) && (
              <DistributorEmailButtons supabase={supabase} dist={dist} slug={pageSlug} onOpenAccount={(id) => setOpenId(id)} />
            )}
            {dist === "Markstein" && (
              <button
                type="button"
                onClick={() => {
                  setStockOpen(true);
                  stockBtnNew.dismiss();
                }}
                className="flex items-center gap-1.5 rounded-lg border border-[#6abc46]/40 bg-[#6abc46]/10 px-3.5 py-2 text-sm font-semibold text-neutral-100 hover:bg-[#6abc46]/20"
              >
                Markstein On Hand Inventory
                {stockBtnNew.isNew && <NewBadge inline />}
              </button>
            )}
            {/* Sales Sheets (2026-11-10, per Chad: "a button in the distributors
                sections, at the top somewhere, where our sales reps can click,
                that takes them to this section"). Only with Sales Sheets access. */}
            {canSalesSheets && !HIDE_EMAIL_SHEET_BUTTONS.includes(dist) && (
              <Link
                href="/pos/sales-sheets"
                onClick={() => salesSheetsNew.dismiss()}
                className="flex items-center gap-1.5 rounded-lg border border-[#6abc46]/40 bg-[#6abc46]/10 px-3.5 py-2 text-sm font-semibold text-neutral-100 hover:bg-[#6abc46]/20"
              >
                Sales Sheets
                {salesSheetsNew.isNew && <NewBadge inline />}
              </Link>
            )}
          </div>
        </div>
        {/* Removed accounts (2026-11-02, per Chad — far right of the header, the
            spot marked on his screenshot). Not on Coast / Superior (no accounts). */}
        {pageSlug && !NO_ACCOUNT_SLUGS.includes(pageSlug) && (
          <div className="ml-auto">
            <RemovedAccountsButton supabase={supabase} dist={dist} slug={pageSlug} version={version} onOpen={(id) => setOpenId(id)} onChanged={load} />
          </div>
        )}
      </div>

      {/* Files box (2026-11-12, per Chad: "a button at the top, that looks
          different from the others, where we can drag and drop files into it
          ... lets do that for all distributors"). */}
      {pageSlug && <DistributorFilesBox dist={dist} slug={pageSlug} viewerName={viewerName} />}

      {/* Account search — moved up to right below the files box (2026-12-04,
          per Chad: "lets moce the search accounts box up to right below the
          drop box"). */}
      <div className="w-full">
        <AccountSearch
          supabase={supabase}
          dist={dist}
          onPick={(id, saccani) => {
            if (saccani) setSearchSacIds((prev) => new Set(prev).add(id));
            setOpenId(id);
          }}
        />
      </div>

      {err && <p className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</p>}
      {!home && !err && <p className={`text-sm ${MUTED}`}>Loading…</p>}
      {home?.as_of && !(home.cases ?? []).some((c) => c.dist === dist && Number(c.ce) > 0) && (
        <p className="rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-[13px] text-neutral-300">
          No sales for {dist} in LilyPad yet — sales, accounts at risk and must-carry gaps fill in here once {dist}&apos;s sales show up in LilyPad.
        </p>
      )}

      {home && (
        <>
          {/* Today's priorities + stock */}
          {/* Every row on the distributor pages is half and half so the blocks
              line up top to bottom (Chad 11/30). */}
          <div className="flex flex-wrap gap-4">
            {/* Orange title + border, same as the Sales Dashboard's Needs attention
                (2026-10-29, Chad: "it needs to be like that for every distributors
                needs attention block as well"). */}
            <section
              className={`${CARD} flex min-w-0 flex-[1_1_480px] flex-col gap-3`}
              style={{ borderColor: "rgba(249,115,22,0.6)", boxShadow: "0 0 28px rgba(249,115,22,0.14), inset 0 1px 0 rgba(255,255,255,0.16), inset 0 -4px 0 rgba(0,0,0,0.5), 0 4px 0 rgba(0,0,0,0.75), 0 8px 0 -2px rgba(0,0,0,0.5), 0 28px 52px -8px rgba(0,0,0,0.9), 0 10px 20px rgba(0,0,0,0.5)" }}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 text-[17px] font-bold text-[#fb923c]">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
                      <path d="M12 9v4M12 17h.01" />
                    </svg>
                    Top Priorities
                  </h2>
                  <p className={`text-[12.5px] ${MUTED}`}>Biggest first — click an account for its details</p>
                </div>
                <ExportButton onClick={exportAtt} busy={busy === "att"} />
              </div>
              <div className="flex flex-wrap gap-2">
                {attKeys.map((key) => (
                  <Pill
                    key={key}
                    on={att === key}
                    onClick={() => {
                      setAtt(key);
                      if (key === "bad") oldBadNew.dismiss();
                      if (key === "sslip" || key === "slost") sacNew.dismiss();
                      if (key === "in50" || key === "out50") top50New.dismiss();
                      if (key === "hit") hitNew.dismiss();
                    }}
                  >
                    <span className="flex flex-col items-start py-1 leading-tight">
                      <span className="flex items-center gap-1.5">
                        {ATT[key].label} <span className="font-mono opacity-80">{ATT[key].count ?? "…"}</span>
                        {key === "bad" && oldBadNew.isNew && <NewBadge inline />}
                        {(key === "sslip" || key === "slost") && sacNew.isNew && <NewBadge inline />}
                        {(key === "in50" || key === "out50") && top50New.isNew && <NewBadge inline />}
                        {key === "hit" && hitNew.isNew && <NewBadge inline />}
                      </span>
                      <span className="text-[10.5px] font-normal opacity-70">{ATT[key].desc}</span>
                    </span>
                  </Pill>
                ))}
              </div>
              <p className="text-xs text-neutral-500">{ATT[att].rule}</p>
              {(att === "in50" || att === "out50") && (
                <div className="flex flex-wrap items-center gap-2">
                  {(["all", "On", "Off"] as const).map((p) => {
                    const base = att === "in50" ? top50In : top50Out;
                    const n = p === "all" ? base.length : base.filter((a) => a.list_premise === p).length;
                    return (
                      <Pill key={p} on={top50Prem === p} onClick={() => setTop50Prem(p)}>
                        {p === "all" ? "All" : p === "On" ? "On premise" : "Off premise"} <span className="font-mono opacity-80">{top50 ? n : "…"}</span>
                      </Pill>
                    );
                  })}
                  <span className="text-[11px] text-neutral-500">Export follows this choice</span>
                </div>
              )}
              {att === "hit" ? (
                <HitListBody data={hit} view={hitView} setView={setHitView} onOpen={(id) => setOpenId(id)} />
              ) : (
              <div className="flex max-h-[380px] flex-col overflow-y-auto pr-1">
                {att === "gaps" && !actions.rows ? (
                  <p className={`py-4 text-sm ${MUTED}`}>Checking chain stores…</p>
                ) : (att === "bad" && !oldBad) || ((att === "in50" || att === "out50") && !top50) || ((att === "sslip" || att === "slost") && !sac) ? (
                  <p className={`py-4 text-sm ${MUTED}`}>Loading…</p>
                ) : (att === "gaps" ? gapRowsView : att === "bad" ? oldBadRowsView : att === "in50" || att === "out50" ? top50RowsView : att === "sslip" || att === "slost" ? sacRowsView : acctRowsView).length ? (
                  att === "gaps" ? gapRowsView : att === "bad" ? oldBadRowsView : att === "in50" || att === "out50" ? top50RowsView : att === "sslip" || att === "slost" ? sacRowsView : acctRowsView
                ) : (
                  <p className={`py-4 text-sm ${MUTED}`}>Nothing here right now.</p>
                )}
              </div>
              )}
            </section>

            {/* Markstein (2026-10-29, per Chad): Effectiveness takes this spot
                next to Today's priorities; the stock list moved to the "Markstein On
                Hand Inventory" button up top (pop-up with Export). */}
            {dist === "Markstein" ? (
              <JamesEffectiveness version={version} onOpen={(id) => setOpenId(id)} />
            ) : (
              <section className={`${CARD} flex min-w-0 flex-[1_1_480px] flex-col gap-3`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[15px] font-semibold text-neutral-100">On Hand at {dist}</h2>
                    <p className={`text-[12.5px] ${MUTED}`}>Their inventory · {stockLine}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {FILE_INVENTORY_DISTRIBUTORS.includes(dist) && <UploadInventory dist={dist} onDone={load} />}
                    {/* Par levels next to Export (2026-11-09, per Chad). */}
                    <ParLevelsButton supabase={supabase} dist={dist} stockLine={stockLine} />
                    <ExportButton onClick={exportStock} busy={busy === "stock"} />
                  </div>
                </div>
                {stockContent}
              </section>
            )}
          </div>

          {/* Direction for James (2026-10-29, per Chad): Markstein only, full width
              under Today's priorities + Effectiveness. */}
          {dist === "Markstein" && <JamesDirection version={version} onOpen={(id) => setOpenId(id)} />}

          {/* Check-ins (2026-10-22): overall + maintenance route. Hidden when the
              distributor is on CHECKINS_OFF_DISTRIBUTORS (2026-11-30). */}
          {!checkinsOff && (
          <section className={`${CARD} flex min-w-0 flex-col gap-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold text-neutral-100">Check-ins</h2>
                <p className={`text-[12.5px] ${MUTED}`}>
                  {ckLabel}
                  {checkins ? ` · ${fmtDay(checkins.from)} – ${fmtDay(checkins.to)}` : ""} · visits, calls and emails logged in LilyPad at {dist} accounts
                </p>
              </div>
              <ExportButton onClick={exportCheckins} busy={busy === "ck"} />
            </div>
            <PeriodPicker value={ckP} onChange={setCkP} asOf={home.as_of ?? null} />
            {!checkins ? (
              <p className={`text-sm ${MUTED}`}>Loading…</p>
            ) : (
              <>
                {/* Even, narrow columns kept together on the left (2026-12-04, per
                    Chad: "this irea doesnt look right ... its a mess right now",
                    then "too spaced out ... bring them together, equal spaces apart"). */}
                <div className="grid gap-x-6 gap-y-4" style={{ gridTemplateColumns: "repeat(auto-fill, 130px)" }}>
                  <Stat value={fmtN(checkins.total)} label="Total check-ins" />
                  <div className="flex flex-col gap-0.5">
                    <span className="font-mono text-2xl font-light text-[#f2f7f0]">{fmtN(checkins.accounts)}</span>
                    <span className="text-[11px] text-neutral-500">Unique accounts</span>
                    {checkins.total > checkins.accounts && (
                      <span className="text-[11px] leading-snug text-neutral-500">{fmtN(checkins.total - checkins.accounts)} repeat check-ins</span>
                    )}
                  </div>
                  <Stat value={fmtN(checkins.with_notes)} label="With notes" />
                  {checkins.by_rep.slice(0, 4).map((r) => (
                    <div key={r.rep} className="flex flex-col gap-0.5">
                      <span className="font-mono text-2xl font-light text-[#9edc7f]">{fmtN(r.n)}</span>
                      <span className="whitespace-nowrap text-[11px] text-neutral-500">{r.rep}&apos;s check-ins</span>
                    </div>
                  ))}
                </div>

                {rp && routes.length > 0 ? (
                  routes.map((r) => {
                    const total = r.accounts.length;
                    const done = r.accounts.filter((a) => a.visited).length;
                    const pct = total ? Math.round((done / total) * 100) : 0;
                    const left = Math.max(0, daysBetween(rp.today, rp.end));
                    return (
                      <div key={r.list_id} className="flex flex-col gap-2 rounded-xl border border-neutral-800 p-3.5">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-[13.5px] font-semibold text-neutral-100">
                            Maintenance route · {r.rep}
                            <span className="ml-2 font-normal text-neutral-500">
                              {fmtDay(rp.start)} – {fmtDay(rp.end)}
                            </span>
                          </span>
                          <span className="font-mono text-[13.5px] text-neutral-200">
                            {done} of {total} · {pct}% · {left} days left
                          </span>
                        </div>
                        <div className="h-2.5 overflow-hidden rounded-full bg-neutral-800/70">
                          <div className="h-full rounded-full bg-gradient-to-r from-[#4f9a33] to-[#8fd16f]" style={{ width: `${pct}%` }} />
                        </div>
                        <p className="text-[11.5px] text-neutral-500">
                          Every account on the route needs a visit, call or email/text at least once every two months. This period resets on {fmtDay(new Date(Date.parse(`${rp.end}T12:00:00Z`) + 86400000).toISOString().slice(0, 10))}.
                        </p>
                      </div>
                    );
                  })
                ) : (
                  <p className="text-[12.5px] text-neutral-500">No maintenance route for {dist}.</p>
                )}

                <div className="flex flex-wrap gap-2">
                  <Pill on={ckTab === "in"} onClick={() => setCkTab("in")}>
                    Checked in · {ckLabel} <span className="font-mono opacity-80">{checkins.checkins.length}</span>
                  </Pill>
                  {routes.length > 0 && (
                    <Pill on={ckTab === "not"} onClick={() => setCkTab("not")}>
                      Route — not checked in yet <span className="font-mono opacity-80">{notVisited.length}</span>
                    </Pill>
                  )}
                </div>

                <div className="max-h-[460px] overflow-y-auto">
                  {ckTab === "in" || !routes.length ? (
                    checkins.checkins.length ? (
                      checkins.checkins.map((c, i) => (
                        <button
                          key={`${c.outlet_id}-${c.checkin_date}-${i}`}
                          type="button"
                          onClick={() => setOpenId(c.outlet_id)}
                          className="flex w-full flex-col gap-0.5 border-t border-neutral-800/70 py-2.5 text-left first:border-t-0 hover:bg-neutral-900/50"
                        >
                          <span className="flex flex-wrap items-center gap-2 text-[13.5px]">
                            <span className="font-semibold text-neutral-100">
                              {c.name}
                              {c.city ? ` · ${c.city}` : ""}
                            </span>
                            {c.on_route && <span className="rounded-full bg-[#6abc46]/15 px-2 py-0.5 text-[10.5px] font-semibold text-[#9edc7f]">Route</span>}
                          </span>
                          <span className="text-[12px] text-neutral-400">
                            {fmtWeekdayDay(c.checkin_date)}
                            {c.activity ? ` · ${c.activity}` : ""}
                            {c.rep ? ` · ${c.rep}` : ""}
                            {c.contact ? ` · spoke with ${c.contact}` : ""}
                          </span>
                          {c.notes ? <span className="text-[13px] text-neutral-300">{c.notes}</span> : <span className="text-[12px] text-neutral-600">No notes</span>}
                          {c.brands && <span className="text-[12px] text-neutral-500">Sampled: {c.brands}</span>}
                        </button>
                      ))
                    ) : (
                      <p className={`py-4 text-sm ${MUTED}`}>No check-ins in this period.</p>
                    )
                  ) : notVisited.length ? (
                    notVisited.map((a) => (
                      <Row
                        key={a.outlet_id}
                        left={<Dot color="#f0a63c" />}
                        title={`${a.name ?? a.outlet_id}${a.city ? ` · ${a.city}` : ""}`}
                        sub={a.last_ever ? `Last check-in ${fmtDay(a.last_ever)}` : "No check-in on record"}
                        value={a.last_ever ? String(daysBetween(a.last_ever, rp?.today ?? a.last_ever)) : "—"}
                        valueLabel="days since"
                        onClick={() => setOpenId(a.outlet_id)}
                      />
                    ))
                  ) : (
                    <p className={`py-4 text-sm ${MUTED}`}>Every route account has been checked in this period.</p>
                  )}
                </div>
              </>
            )}
          </section>
          )}

          {/* Win backs + at a glance: half the row each, lined up with the
              chart + What's selling row below (Chad 11/30). */}
          <div className="flex flex-wrap gap-4">
            <section className={`${CARD} flex min-w-0 flex-[1_1_480px] flex-col gap-3`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  {/* Renamed from "Follow up" (2026-10-29, Chad: "its very confusing"). */}
                  <h2 className="text-[15px] font-semibold text-neutral-100">Win backs &amp; new accounts</h2>
                  <p className={`text-[12.5px] ${MUTED}`}>{fuLabel} · stores that started buying again or ordered for the first time</p>
                </div>
                <ExportButton onClick={exportFollow} busy={busy === "follow"} />
              </div>
              <PeriodPicker value={fuP} onChange={setFuP} asOf={home.as_of ?? null} salesNote />
              <div className="flex flex-wrap gap-2">
                <Pill on={follow === "won"} onClick={() => setFollow("won")}>
                  Won back <span className="font-mono opacity-80">{wins.length}</span>
                </Pill>
                <Pill on={follow === "new"} onClick={() => setFollow("new")}>
                  New accounts <span className="font-mono opacity-80">{newAccts.length}</span>
                </Pill>
              </div>
              <div className="flex max-h-[380px] flex-col overflow-y-auto pr-1">
                {follow === "won"
                  ? wins.map((w) => (
                      <Row
                        key={`${w.outlet_id}-${w.d}`}
                        left={<Tag kind={w.gap > 90 ? "wl" : "wp"}>{w.gap > 90 ? "From Lost" : "From Pot. lost"}</Tag>}
                        title={`${w.name}${w.city ? ` · ${w.city}` : ""}`}
                        sub={`Back ${fmtDay(w.d)}${w.items ? ` with ${w.items}` : ""}`}
                        value={String(w.gap)}
                        valueLabel="days gone"
                        onClick={() => setOpenId(w.outlet_id)}
                      />
                    ))
                  : newAccts.map((a) => (
                      <Row
                        key={a.outlet_id}
                        left={<Tag kind="wp">New</Tag>}
                        title={`${a.name}${a.city ? ` · ${a.city}` : ""}`}
                        sub={`First order ${fmtDay(a.fb)} · last order ${fmtDay(a.lb)}`}
                        value={fmtN(Number(a.ce12) || 0)}
                        valueLabel="CEs so far"
                        onClick={() => setOpenId(a.outlet_id)}
                      />
                    ))}
                {!fuHome ? (
                  <p className={`py-4 text-sm ${MUTED}`}>Loading these dates…</p>
                ) : (
                  (follow === "won" ? wins.length : newAccts.length) === 0 && <p className={`py-4 text-sm ${MUTED}`}>None in this period.</p>
                )}
              </div>
            </section>

            <section className={`${CARD} flex min-w-0 flex-[1_1_480px] flex-col gap-4`}>
                <div className="flex flex-col gap-3">
                  <div>
                    <h2 className="text-[15px] font-semibold text-neutral-100">{dist} at a glance</h2>
                    <p className={`text-[12.5px] ${MUTED}`}>{glLabel} · vs the same days last year</p>
                  </div>
                  <PeriodPicker value={glP} onChange={setGlP} asOf={home.as_of ?? null} salesNote />
                </div>
                {!k ? (
                  <p className={`text-sm ${MUTED}`}>Loading these dates…</p>
                ) : (
                <>
                <div className="grid grid-cols-2 gap-4">
                  <div className="flex flex-col gap-1">
                    <span className="font-mono text-[28px] font-light leading-tight text-neutral-50">{fmtN(k.cases)}</span>
                    <span className="flex items-center gap-2 text-xs text-neutral-500">
                      CEs sold <Change value={pctChange(k.cases, k.casesLy)} />
                    </span>
                  </div>
                  {/* Click → the Buying accounts (60 days) list (2026-11-04) — same
                      rule as this number, so they always match. */}
                  <button
                    type="button"
                    onClick={() => {
                      setBuyingOpen(true);
                      buyingNew.dismiss();
                    }}
                    title="See every buying account and what they buy"
                    className="-m-1.5 flex flex-col gap-1 rounded-lg p-1.5 text-left hover:bg-neutral-800/60"
                  >
                    <span className="font-mono text-[28px] font-light leading-tight text-neutral-50">{fmtN(k.buying)}</span>
                    <span className="flex items-center gap-2 text-xs text-neutral-500">
                      Buying accounts <Change value={pctChange(k.buying, k.buyingLy)} />
                    </span>
                    <span className="text-[11px] text-[#9edc7f]">ordered in the last 60 days · see list ›</span>
                  </button>
                  <Stat value={fmtN(k.newA)} label="New accounts" color="#5aa9f0" />
                  <Stat value={fmtN(k.won)} label="Won back" color="#7fe0cd" />
                  <Stat value={fmtN(k.atRisk)} label={`At risk · ${fmtN(k.atRiskCe)} CEs a year`} color="#f7c27a" />
                  <Stat value={fmtN(k.wentLost)} label="Went lost" color="#ff9a8a" />
                </div>
                {rep && !checkinsOff && (
                  <div className="flex flex-wrap gap-6 border-t border-neutral-800/70 pt-3">
                    <Stat value={myCheckins === null ? "—" : fmtN(myCheckins)} label={`${rep}'s check-ins · ${glLabel}`} />
                  </div>
                )}
                </>
                )}
              </section>
          </div>

          {/* Trend + what's selling */}
          <div className="flex flex-wrap gap-4">
            {/* Half the row each (Chad 11/30). */}
            {sacOn && !terrMonthly ? (
              <section className={`${CARD} flex min-w-0 flex-[1_1_480px] flex-col gap-3`}>
                <h2 className="text-[15px] font-semibold text-neutral-100">CEs sold by month</h2>
                <p className={`py-4 text-sm ${MUTED}`}>Loading…</p>
              </section>
            ) : (
            <CasesByMonth
              home={home}
              dist={dist}
              scope={dist}
              startMonth={SALES_START_BY_DIST[dist]}
              half
              monthly={sacOn ? terrMonthly : undefined}
              monthlyLabel={sacOn ? "Mussetter territory · all distributors" : undefined}
            />
            )}
            <section className={`${CARD} flex min-w-0 flex-[1_1_480px] flex-col gap-3`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-[15px] font-semibold text-neutral-100">What&apos;s selling</h2>
                  <p className={`text-[12.5px] ${MUTED}`}>CEs by beer, then package · {wsLabel}</p>
                </div>
                {topBrands.length > 0 && <ExportButton onClick={() => exportWhatsSelling(topBrands, dist, wsLabel, false)} />}
              </div>
              <PeriodPicker value={wsP} onChange={setWsP} asOf={home.as_of ?? null} salesNote />
              <div className="flex max-h-[420px] flex-col gap-3.5 overflow-y-auto pr-1">
                <WhatsSellingList groups={topBrands} compare={false} />
              </div>
              {!wsHome ? (
                <p className={`text-sm ${MUTED}`}>Loading these dates…</p>
              ) : (
                !topBrands.length && <p className={`text-sm ${MUTED}`}>No sales in this period.</p>
              )}
            </section>
          </div>
        </>
      )}

      {chainList && (
        <ChainListPopup
          supabase={supabase}
          dist={dist}
          kind={chainList}
          ov={ov}
          resolved={resolved}
          premise={premise}
          onOpen={(id) => setOpenId(id)}
          onClose={() => setChainList(null)}
        />
      )}
      {buyingOpen && <BuyingAccountsPopup supabase={supabase} dist={dist} onOpen={(id) => setOpenId(id)} onClose={() => setBuyingOpen(false)} />}
      {stockOpen && (
        <Modal
          title={`${dist} On Hand Inventory`}
          sub={`Their inventory · ${stockLine}`}
          onClose={() => setStockOpen(false)}
          actions={
            <div className="flex items-center gap-2">
              {/* Par levels next to Export (2026-11-09, per Chad) — Markstein's stock lives in this pop-up. */}
              <ParLevelsButton supabase={supabase} dist={dist} stockLine={stockLine} />
              <ExportButton onClick={exportStock} busy={busy === "stock"} />
            </div>
          }
        >
          <div className="flex flex-col gap-3">{stockContent}</div>
        </Modal>
      )}
      {openId && (
        <AccountPopup
          supabase={supabase}
          outletId={openId}
          allTime={oldBadIds.has(openId) || top50Ids.has(openId) || hitIds.has(openId) || sacIds.has(openId) || searchSacIds.has(openId)}
          allTimeFn={hitIds.has(openId) ? "hit_list_account" : top50Ids.has(openId) ? "superior_top50_account" : sacIds.has(openId) || searchSacIds.has(openId) ? "mussetter_saccani_account" : oldCfg?.account}
          onClose={() => setOpenId(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}

// One account's details (reps don't have Sales → Accounts).
// All Chain Mandates / Chain Authorizations (2026-10-22, per Chad): every one
// of this distributor's chain stores that has items on that kind of list
// (Mandate = Chain Mandates must-carry, Flex = Chain Authorizations), how many
// it's buying (last 90 days — the Gap Report rule) and which are missing.
// Same rules and numbers as the Gap Report / Chain coverage; one database call
// for all chains (lib/salesGapMany.ts), limited to this distributor.
interface ChainListLine {
  product: string;
  size: string;
  buying: boolean;
  lastBuy: string | null;
  ce90: number;
  ce12: number;
}
interface ChainListRow {
  chain: string;
  store: GapStore;
  lines: ChainListLine[];
  buying: number;
}

function ChainListPopup({
  supabase,
  dist,
  kind,
  ov,
  resolved,
  premise,
  onOpen,
  onClose,
}: {
  supabase: ReturnType<typeof createClient>;
  dist: string;
  kind: "mandate" | "flex";
  ov: DashOverview | null;
  resolved: ReturnType<typeof resolveLists> | null;
  premise: Record<string, string>;
  onOpen: (outletId: string) => void;
  onClose: () => void;
}) {
  const title = kind === "mandate" ? "All Chain Mandates" : "Chain Authorizations";
  const what = kind === "mandate" ? "must-carry (Chain Mandates)" : "authorized (Chain Authorizations)";
  const [rows, setRows] = useState<ChainListRow[] | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!ov || !resolved) return;
    let cancelled = false;
    (async () => {
      const ours = new Set(ov.chains.map((c) => c.chain));
      const chains = [...resolved.rules.keys()].filter((c) => ours.has(c)).sort();
      const all = chains.length ? await loadGapStores(supabase, chains, dist) : {};
      if (cancelled) return;
      const out: ChainListRow[] = [];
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
          const byKey = new Map([...r.carried, ...r.gaps].map((l) => [l.key, l]));
          const lines: ChainListLine[] = [];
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
  }, [supabase, dist, kind, ov, resolved]);

  const prem = (id: string) => (premise[id] === "On" ? "On-premise" : premise[id] === "Off" ? "Off-premise" : "");
  const totalItems = (rows ?? []).reduce((t, r) => t + r.lines.length, 0);
  const totalBuying = (rows ?? []).reduce((t, r) => t + r.buying, 0);

  const doExport = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      await exportSheets(`${dist} - ${title} - ${asOf ?? ""}.xlsx`, [
        {
          name: title,
          title: `${dist} — ${title} (buying = bought in the last ${CARRIED_DAYS} days${asOf ? `, sales through ${asOf}` : ""})`,
          cols: [
            { header: "Chain", key: "chain", width: 18 },
            { header: "Store", key: "store", width: 32 },
            { header: "City", key: "city", width: 18 },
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
              premise: prem(r.store.outlet_id),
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
      title={`${title} · ${dist}`}
      sub={`${dist} chain stores with ${what} items — buying = bought in the last ${CARRIED_DAYS} days. Click a store for its details.`}
      onClose={onClose}
      actions={rows && rows.length > 0 ? <ExportButton onClick={doExport} busy={busy} /> : undefined}
    >
      {err ? (
        <p className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</p>
      ) : !rows ? (
        <p className={`py-4 text-sm ${MUTED}`}>Checking chain stores…</p>
      ) : rows.length === 0 ? (
        <p className={`py-4 text-sm ${MUTED}`}>No {dist} chain stores have {what} items.</p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-[13px] text-neutral-300">
            {rows.length} {rows.length === 1 ? "store" : "stores"} · buying {totalBuying} of {totalItems} listed items · missing {totalItems - totalBuying}
          </p>
          <div className="flex max-h-[60vh] flex-col divide-y divide-neutral-900 overflow-y-auto rounded-lg border border-neutral-800">
            {rows.map((r) => {
              const missing = r.lines.filter((l) => !l.buying);
              return (
                <button
                  key={`${r.chain}|${r.store.outlet_id}`}
                  type="button"
                  onClick={() => onOpen(r.store.outlet_id)}
                  className="flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left hover:bg-neutral-900"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm text-neutral-100">
                      {r.store.name}
                      {r.store.city ? <span className={MUTED}> · {r.store.city}</span> : null}
                    </span>
                    <span className={`text-[12px] ${MUTED}`}>
                      {[r.chain, prem(r.store.outlet_id)].filter(Boolean).join(" · ")}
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
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}

// Buying accounts (60 days) — 2026-11-04, per Chad: "shows all active
// accounts, and what they are buying, everything less then 60". Every account
// that ordered in the last 60 days (same rule as "Buying accounts" in at a
// glance, so the list and the number match) and what each bought in those
// days, per product + package. On / Off-premise filter, search, sort; click →
// the account pop-up; Export (Accounts + Items sheets). Data:
// sales_territory_buying (sql/distributor_buying_accounts.sql). Plan:
// claude/buying-accounts-60-plan.md.
interface BuyingItem {
  product: string;
  size: string;
  ce: number;
  last_buy: string | null;
}
interface BuyingAccount {
  outlet_id: string;
  name: string;
  city: string | null;
  address: string | null;
  premise: string | null;
  last_buy: string | null;
  ce: number;
  items: BuyingItem[];
}
interface BuyingData {
  as_of: string | null;
  from: string | null;
  days: number;
  accounts: BuyingAccount[];
}

// CEs: one decimal under 10 (0.8, 2.5), whole numbers above.
const fmtCe = (n: number) => {
  const v = Number(n) || 0;
  return Math.abs(v) < 10 && v % 1 !== 0 ? v.toFixed(1) : fmtN(v);
};
const premLabel = (p: string | null) => (p === "On" ? "On-premise" : p === "Off" ? "Off-premise" : "");

function BuyingAccountsPopup({
  supabase,
  dist,
  onOpen,
  onClose,
}: {
  supabase: ReturnType<typeof createClient>;
  dist: string;
  onOpen: (outletId: string) => void;
  onClose: () => void;
}) {
  const [data, setData] = useState<BuyingData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [prem, setPrem] = useState<"all" | "On" | "Off">("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"ce" | "last" | "name">("ce");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    supabase.rpc("sales_territory_buying", { p_dist: dist, p_days: 60 }).then(({ data: d, error }) => {
      if (cancelled) return;
      if (error) setErr(error.message);
      else setData(d as BuyingData);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, dist]);

  const all = useMemo(() => data?.accounts ?? [], [data]);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const out = all.filter(
      (a) =>
        (prem === "all" || a.premise === prem) &&
        (!t || [a.name, a.city, a.address, a.outlet_id].some((v) => (v ?? "").toLowerCase().includes(t))),
    );
    out.sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name)
        : sort === "last"
          ? (b.last_buy ?? "").localeCompare(a.last_buy ?? "") || a.name.localeCompare(b.name)
          : b.ce - a.ce || a.name.localeCompare(b.name),
    );
    return out;
  }, [all, prem, q, sort]);

  const onN = all.filter((a) => a.premise === "On").length;
  const offN = all.filter((a) => a.premise === "Off").length;
  const totalCe = rows.reduce((t, a) => t + (Number(a.ce) || 0), 0);
  const range = data?.from && data.as_of ? `${fmtDay(data.from)} – ${fmtDay(data.as_of)}` : "";

  const doExport = async () => {
    if (!rows.length) return;
    setBusy(true);
    try {
      const head = `${dist} — buying accounts, last ${data?.days ?? 60} days${range ? ` (${range}, sales through ${data?.as_of})` : ""}${prem !== "all" ? ` · ${premLabel(prem)} only` : ""}${q.trim() ? ` · search "${q.trim()}"` : ""}`;
      await exportSheets(`${dist} - buying accounts 60 days - ${data?.as_of ?? ""}.xlsx`, [
        {
          name: "Accounts",
          title: head,
          cols: [
            { header: "Account", key: "name", width: 32 },
            { header: "Outlet ID", key: "outlet_id", width: 12 },
            { header: "Address", key: "address", width: 28 },
            { header: "City", key: "city", width: 16 },
            { header: "Premise", key: "premise", width: 12 },
            { header: "Last order", key: "last_buy", width: 12 },
            { header: "CEs last 60 days", key: "ce" },
            { header: "Items bought", key: "n" },
          ],
          rows: rows.map((a) => ({
            name: a.name,
            outlet_id: a.outlet_id,
            address: a.address ?? "",
            city: a.city ?? "",
            premise: premLabel(a.premise),
            last_buy: a.last_buy ?? "",
            ce: Number(a.ce) || 0,
            n: a.items.length,
          })),
        },
        {
          name: "Items",
          title: `${head} — one row per account per item`,
          cols: [
            { header: "Account", key: "name", width: 32 },
            { header: "City", key: "city", width: 16 },
            { header: "Premise", key: "premise", width: 12 },
            { header: "Beer", key: "product", width: 30 },
            { header: "Package", key: "size", width: 14 },
            { header: "CEs last 60 days", key: "ce" },
            { header: "Last buy", key: "last_buy", width: 12 },
          ],
          rows: rows.flatMap((a) =>
            a.items.map((i) => ({
              name: a.name,
              city: a.city ?? "",
              premise: premLabel(a.premise),
              product: i.product,
              size: i.size,
              ce: Number(i.ce) || 0,
              last_buy: i.last_buy ?? "",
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
      title={`Buying accounts · ${dist}`}
      sub={`Every ${dist} account that ordered in the last 60 days${range ? ` (${range})` : ""}, and what they bought. Click an account for its details.`}
      onClose={onClose}
      actions={rows.length > 0 ? <ExportButton onClick={doExport} busy={busy} /> : undefined}
    >
      {err ? (
        <p className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</p>
      ) : !data ? (
        <p className={`py-4 text-sm ${MUTED}`}>Loading buying accounts…</p>
      ) : !all.length ? (
        <p className={`py-4 text-sm ${MUTED}`}>No {dist} accounts ordered in the last 60 days.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-[13px] text-neutral-300">
            {all.length} {all.length === 1 ? "account" : "accounts"} · {onN} on-premise · {offN} off-premise ·{" "}
            {fmtN(all.reduce((t, a) => t + (Number(a.ce) || 0), 0))} CEs in the last 60 days
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ["all", `All ${all.length}`],
                ["On", `On-premise ${onN}`],
                ["Off", `Off-premise ${offN}`],
              ] as const
            ).map(([key, label]) => (
              <Pill key={key} on={prem === key} onClick={() => setPrem(key)}>
                {label}
              </Pill>
            ))}
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name, city, #store"
              className="min-h-9 min-w-[180px] flex-1 rounded-full border border-neutral-700 bg-transparent px-3.5 text-[13px] text-neutral-100 placeholder:text-neutral-500 focus:border-[#6abc46]/60 focus:outline-none"
            />
            <label className={`flex items-center gap-1.5 text-[12px] ${MUTED}`}>
              Sort
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as "ce" | "last" | "name")}
                className="min-h-9 rounded-full border border-neutral-700 bg-neutral-950 px-2.5 text-[13px] text-neutral-100"
              >
                <option value="ce">Most CEs</option>
                <option value="last">Last order</option>
                <option value="name">Name</option>
              </select>
            </label>
          </div>
          {!rows.length ? (
            <p className={`py-4 text-sm ${MUTED}`}>No accounts match.</p>
          ) : (
            <>
              {(prem !== "all" || q.trim()) && (
                <p className={`text-[12px] ${MUTED}`}>
                  Showing {rows.length} · {fmtN(totalCe)} CEs
                </p>
              )}
              <div className="flex max-h-[60vh] flex-col divide-y divide-neutral-900 overflow-y-auto rounded-lg border border-neutral-800">
                {rows.map((a) => (
                  <button
                    key={a.outlet_id}
                    type="button"
                    onClick={() => onOpen(a.outlet_id)}
                    className="flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left hover:bg-neutral-900"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm text-neutral-100">
                        {a.name}
                        {a.city ? <span className={MUTED}> · {a.city}</span> : null}
                      </span>
                      <span className={`text-[12px] ${MUTED}`}>
                        {[premLabel(a.premise), `last order ${fmtDay(a.last_buy)}`].filter(Boolean).join(" · ")}
                      </span>
                      <span className="text-[12px] text-neutral-300">
                        {a.items.length
                          ? a.items.map((i) => `${i.product} ${i.size}`.trim() + ` · ${fmtCe(i.ce)}`).join("  |  ")
                          : "No item detail for these days"}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end">
                      <span className="font-mono text-sm font-semibold text-neutral-100">{fmtCe(a.ce)}</span>
                      <span className={`text-[11px] ${MUTED}`}>CEs</span>
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

// Account search (2026-10-22, per Chad; a slim bar in the period row since
// later that day): type part of an account name, store
// number ("#667"), city or address → this distributor's matching accounts →
// pick one → the same account pop-up as anywhere else on the page. Searches
// only this distributor's accounts (sales_territory_search checks access).
function AccountSearch({ supabase, dist, onPick }: { supabase: ReturnType<typeof createClient>; dist: string; onPick: (outletId: string, saccani: boolean) => void }) {
  const slug = dist.toLowerCase().trim().replace(/\s+/g, "-");
  // Mussetter (2026-11-30): search also finds the old Saccani stores in its area.
  const what = dist === "Mussetter" ? "Mussetter + old Saccani" : dist;
  const searchNew = useNewFeature(`feature:dist-account-search-${slug}`);
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<SearchRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);

  useEffect(() => {
    const term = q.trim();
    // Under 2 letters: nothing to search (the list only shows from 2 letters).
    if (term.length < 2) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc("sales_territory_search", { p_dist: dist, p_q: term });
      if (cancelled) return;
      if (error) {
        setErr(error.message);
        setRows([]);
      } else {
        setErr(null);
        setRows((data as SearchRow[]) ?? []);
        setHi(0);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [supabase, dist, q]);

  const pick = (r: SearchRow) => {
    onPick(r.outlet_id, !!r.saccani);
    setOpen(false);
    searchNew.dismiss();
  };

  return (
    <div className="relative">
      <div className="relative">
        {/* Search bar look picked by Chad 2026-12-04 ("option b is the best", after
            "the search bar is hart to even tell its a search bar"): dark box with
            a light edge, magnifying glass, and a raised green Search button on the
            right. Results still show as you type; Search opens the top match. */}
        <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#cfd8d2]" fill="none" stroke="currentColor" strokeWidth="2.3" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (!rows?.length) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setHi((h) => Math.min(h + 1, rows.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setHi((h) => Math.max(h - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (rows[hi]) pick(rows[hi]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          placeholder={`Search ${what} accounts — type a name, #store, city or address`}
          aria-label={`Search ${what} accounts`}
          style={{ background: "#1a211d" }}
          className={`h-[50px] w-full rounded-xl border border-white/35 pl-12 text-[15px] font-medium text-neutral-50 placeholder:text-[#aab4ae] focus:!border-[#6abc46] focus:outline-none ${searchNew.isNew ? "pr-[190px]" : "pr-[120px]"}`}
        />
        {searchNew.isNew && (
          <span className="pointer-events-none absolute right-[112px] top-1/2 -translate-y-1/2">
            <NewBadge inline />
          </span>
        )}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (rows?.length && q.trim().length >= 2) pick(rows[hi] ?? rows[0]);
            else setOpen(true);
          }}
          className="absolute bottom-[5px] right-[5px] top-[5px] rounded-[9px] border border-[#6abc46]/45 bg-gradient-to-r from-[#6abc46]/30 to-[#6abc46]/10 px-5 text-sm font-semibold text-neutral-50"
          style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,.22), inset 0 -3px 0 rgba(0,0,0,.35), 0 3px 0 -1px rgba(0,0,0,.8)" }}
        >
          Search
        </button>
        {open && q.trim().length >= 2 && rows && (
          <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-[320px] overflow-y-auto rounded-lg border border-neutral-700 bg-neutral-950 shadow-2xl">
            {err ? (
              <p className="px-3 py-2 text-sm text-red-300">{err}</p>
            ) : rows.length === 0 ? (
              <p className={`px-3 py-2 text-sm ${MUTED}`}>No {what} accounts match &ldquo;{q.trim()}&rdquo;.</p>
            ) : (
              rows.map((r, i) => (
                <button
                  key={r.outlet_id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHi(i)}
                  onClick={() => pick(r)}
                  className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left ${i === hi ? "bg-neutral-800" : "hover:bg-neutral-900"}`}
                >
                  <span className="flex items-center gap-2 text-sm text-neutral-100">
                    {r.name}
                    {r.saccani && <span className="rounded bg-[#f0a63c]/20 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[#f0a63c]">Saccani</span>}
                    {r.is_off && <span className="rounded bg-neutral-700 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-neutral-300">turned off</span>}
                  </span>
                  <span className={`text-[12px] ${MUTED}`}>
                    {[
                      r.city,
                      r.premise === "On" ? "On-premise" : r.premise === "Off" ? "Off-premise" : null,
                      r.saccani
                        ? r.saccani_last
                          ? `last Saccani order ${fmtDay(r.saccani_last)}`
                          : null
                        : r.last_buy_date
                          ? `last order ${fmtDay(r.last_buy_date)}`
                          : "no orders on record",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface SearchRow {
  outlet_id: string;
  name: string;
  city: string | null;
  address: string | null;
  premise: string | null;
  last_buy_date: string | null;
  is_off: boolean;
  // Mussetter: an old Saccani store in Mussetter's area (sql/mussetter_saccani_search.sql).
  saccani?: boolean;
  saccani_last?: string | null;
}

// Account details, split out 2026-12-08 so the same details can show inside
// other windows (Email Studio → Sent → Unsubscribed, per Chad: "i want the
// data in the same unsubscribed popup"). AccountPopup = these in a window.
export function useAccountDetail(
  supabase: ReturnType<typeof createClient>,
  outletId: string,
  allTime = false,
  allTimeFn = "markstein_old_bad_account",
): { d: AccountDetail | null; err: string | null } {
  const [d, setD] = useState<AccountDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    supabase.rpc(allTime ? allTimeFn : "sales_territory_account", { p_outlet: outletId }).then(({ data, error }) => {
      if (cancelled) return;
      if (error) setErr(error.message);
      else setD(data as AccountDetail);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, outletId, allTime, allTimeFn]);
  return { d, err };
}

/** The account's details: last order, CEs, phone, contacts, what they buy, check-ins. */
export function AccountDetailBody({
  supabase,
  outletId,
  d,
  err,
  onChanged,
  showRemove = true,
}: {
  supabase: ReturnType<typeof createClient>;
  outletId: string;
  d: AccountDetail | null;
  err: string | null;
  onChanged?: () => void;
  showRemove?: boolean;
}) {
  // Items they buy: total cases in the last 13 months + last bought.
  const items = useMemo(() => {
    const m = new Map<string, { item: string; ce: number; last: string | null }>();
    for (const s of d?.sales ?? []) {
      const key = `${s.product} ${s.size}`.trim();
      const cur = m.get(key) ?? { item: key, ce: 0, last: null };
      cur.ce += Number(s.ce) || 0;
      const lb = s.last_buy ?? s.month;
      if (!cur.last || lb > cur.last) cur.last = lb;
      m.set(key, cur);
    }
    return [...m.values()].sort((a, b) => b.ce - a.ce);
  }, [d]);
  const a = d?.account;
  return (
    <>
      {err && <p className="text-sm text-red-300">{err}</p>}
      {!d && !err && <p className={`text-sm ${MUTED}`}>Loading…</p>}
      {a && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-6">
            <Stat value={fmtDay(a.last_buy)} label="Last order" />
            <Stat value={fmtN(Number(a.ce_12mo) || 0)} label="CEs last 12 months" />
            <Stat value={fmtN(Number(a.lifetime_ce) || 0)} label="CEs all time" />
            {a.phone && (
              <div className="flex flex-col gap-0.5">
                <a href={`tel:${a.phone}`} className="font-mono text-2xl font-light text-[#9edc7f]">
                  {a.phone}
                </a>
                <span className="text-[11px] text-neutral-500">Store phone</span>
              </div>
            )}
          </div>
          {/* Remove from lists (2026-11-02, per Chad) — reps can take a closed account off every list. */}
          {showRemove && (
            <RemoveFromLists supabase={supabase} outletId={outletId} name={a.name ?? "this account"} onChanged={onChanged} />
          )}
          {/* Contacts (2026-10-22, per Chad) — same list as Sales → Accounts. */}
          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">Contacts</h3>
            {(d.contacts ?? []).length ? (
              <div className="flex flex-col">
                {(d.contacts ?? []).map((c, i) => (
                  <div key={i} className="flex flex-col gap-0.5 border-t border-neutral-800/70 py-2 text-[13px] first:border-t-0">
                    <span className="font-semibold text-neutral-100">
                      {c.name ?? "(no name)"}
                      {c.title && <span className="font-normal text-neutral-400"> · {c.title}</span>}
                    </span>
                    <span className="flex flex-wrap gap-x-4 gap-y-0.5">
                      {c.phone && (
                        <a href={`tel:${c.phone}`} className="text-[#9edc7f]">
                          Phone {c.phone}
                        </a>
                      )}
                      {c.mobile && (
                        <a href={`tel:${c.mobile}`} className="text-[#9edc7f]">
                          Mobile {c.mobile}
                        </a>
                      )}
                      {c.email && (
                        <a href={`mailto:${c.email}`} className="text-[#9edc7f]">
                          {c.email}
                        </a>
                      )}
                    </span>
                    {c.notes && <span className="text-[12px] text-neutral-400">{c.notes}</span>}
                  </div>
                ))}
              </div>
            ) : (
              <p className={`text-sm ${MUTED}`}>No contacts on file.</p>
            )}
          </div>
          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">{d.all_time ? "What they bought · all time · CEs" : "What they buy · last 13 months · CEs"}</h3>
            {items.length ? (
              <div className="grid max-h-[260px] grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 gap-y-1 overflow-y-auto pr-1 text-[13px]">
                {items.map((i) => (
                  <span key={i.item} className="contents">
                    <span className="min-w-0 truncate text-neutral-200">{i.item}</span>
                    <span className="text-right font-mono">{fmtN(i.ce)}</span>
                    <span className="text-right text-neutral-500">{fmtDay(i.last)}</span>
                  </span>
                ))}
              </div>
            ) : (
              <p className={`text-sm ${MUTED}`}>{d.all_time ? "No orders on record." : "No orders in the last 13 months."}</p>
            )}
          </div>
          {d.all_time && d.sales.length > 0 && (
            <div>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">Every order · by month · CEs</h3>
              <div className="grid max-h-[300px] grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-x-4 gap-y-1 overflow-y-auto pr-1 text-[13px]">
                <span className="text-[11px] text-neutral-500">Month</span>
                <span className="text-[11px] text-neutral-500">Item</span>
                <span className="text-right text-[11px] text-neutral-500">CEs</span>
                <span className="text-[11px] text-neutral-500">Bought from</span>
                {d.sales.map((s, i) => (
                  <span key={i} className="contents">
                    <span className="whitespace-nowrap text-neutral-400">{fmtMonth(s.month)}</span>
                    <span className="min-w-0 truncate text-neutral-200">{`${s.product} ${s.size}`.trim()}</span>
                    <span className="text-right font-mono">{fmtN(Number(s.ce) || 0)}</span>
                    <span className="whitespace-nowrap text-neutral-400">{s.dist ?? ""}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">{d.all_time ? `All check-ins (${d.checkins.length})` : "Last check-ins"}</h3>
            {d.checkins.length ? (
              <div className="flex flex-col">
                {d.checkins.map((c, i) => (
                  <div key={i} className="border-t border-neutral-800/70 py-2 text-[13px] first:border-t-0">
                    <div className="flex flex-wrap gap-2 text-neutral-400">
                      <span className="text-neutral-200">{fmtDay(c.checkin_date)}</span>
                      {c.activity && <span>· {c.activity}</span>}
                      {c.rep && <span>· {c.rep}</span>}
                      {c.contact && <span>· Spoke with: {c.contact}</span>}
                    </div>
                    {c.notes && <p className="mt-0.5 text-neutral-300">{c.notes}</p>}
                    {c.brands && <p className="text-[12px] text-neutral-500">Sampled: {c.brands}</p>}
                  </div>
                ))}
              </div>
            ) : (
              <p className={`text-sm ${MUTED}`}>No check-ins on record.</p>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export function AccountPopup({
  supabase,
  outletId,
  onClose,
  onChanged,
  allTime = false,
  allTimeFn = "markstein_old_bad_account",
}: {
  supabase: ReturnType<typeof createClient>;
  outletId: string;
  onClose: () => void;
  onChanged?: () => void;
  // Old Bay Area Distributing accounts (2026-11-12): all-time purchases (with
  // who sold it) and every check-in, not just the last 13 months / last 10.
  allTime?: boolean;
  // Which all-time function to use (Superior non buy from Saccani, 2026-11-13).
  allTimeFn?: string;
}) {
  const { d, err } = useAccountDetail(supabase, outletId, allTime, allTimeFn);
  const a = d?.account;
  return (
    <Modal title={a?.name ?? "Account"} sub={a ? [a.address, a.city, a.zip].filter(Boolean).join(", ") : undefined} onClose={onClose}>
      <AccountDetailBody supabase={supabase} outletId={outletId} d={d} err={err} onChanged={onChanged} />
    </Modal>
  );
}

// Upload inventory (2026-10-22) — Superior's Monday file from VIP ("SPC Full
// Circle Inventory.xlsx"). Names the app doesn't know yet get matched here
// once (saved to the same name lists as the Ekos sync); nothing is saved
// until every name is matched or skipped. Server: app/api/distributor-inventory/upload.
function UploadInventory({ dist, onDone }: { dist: string; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [needs, setNeeds] = useState<{ names: string[]; products: string[] } | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const send = async (f: File, matches: Record<string, string>) => {
    setBusy(true);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", f);
      fd.append("distributor", dist);
      fd.append("matches", JSON.stringify(matches));
      const res = await fetch("/api/distributor-inventory/upload", { method: "POST", body: fd });
      const j = (await res.json().catch(() => ({}))) as {
        error?: string;
        needs?: string[];
        products?: string[];
        ok?: boolean;
        saved?: number;
        skipped?: number;
        reportDate?: string | null;
      };
      if (!res.ok || j.error) {
        setMsg({ ok: false, text: j.error ?? `Upload failed (${res.status}).` });
        return;
      }
      if (j.needs?.length) {
        setNeeds({ names: j.needs, products: j.products ?? [] });
        return;
      }
      setNeeds(null);
      setPicks({});
      setFile(null);
      setMsg({ ok: true, text: `Saved ${j.saved} items${j.skipped ? ` (${j.skipped} skipped)` : ""}${j.reportDate ? ` · report from ${j.reportDate}` : ""}.` });
      onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <label className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[#6abc46]/45 bg-[#6abc46]/10 px-3 text-xs font-semibold text-neutral-100 hover:bg-[#6abc46]/20">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 21V9" />
          <path d="m7 14 5-5 5 5" />
          <path d="M5 3h14" />
        </svg>
        {busy ? "Uploading…" : "Upload inventory"}
        <input
          type="file"
          accept=".xlsx,.csv"
          className="hidden"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            setFile(f);
            send(f, {});
          }}
        />
      </label>
      {msg && !needs && (
        <span className={`basis-full text-right text-[12px] ${msg.ok ? "text-[#9edc7f]" : "text-red-300"}`} role="status">
          {msg.text}
        </span>
      )}
      {needs && file && (
        <Modal
          title={`Match ${needs.names.length} item name${needs.names.length === 1 ? "" : "s"}`}
          sub={`${dist}'s file uses names the app doesn't know yet. Pick the app product for each (or Skip). This is saved, so next week's file goes straight in.`}
          onClose={() => setNeeds(null)}
        >
          <div className="flex flex-col gap-2">
            {needs.names.map((n) => (
              <label key={n} className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <span className="font-mono text-neutral-200">{n}</span>
                <select
                  value={picks[n] ?? ""}
                  onChange={(e) => setPicks((p) => ({ ...p, [n]: e.target.value }))}
                  className="min-w-[280px] rounded-md border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-[13px] text-neutral-100"
                >
                  <option value="">Pick a product…</option>
                  <option value="__skip">Skip (leave it out)</option>
                  {needs.products.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {msg && !msg.ok && <p className="text-[12.5px] text-red-300">{msg.text}</p>}
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                disabled={busy || needs.names.some((n) => !picks[n])}
                onClick={() => send(file, picks)}
                className="inline-flex min-h-9 items-center rounded-full border border-[#6abc46]/45 bg-[#6abc46]/20 px-4 text-[13px] font-semibold text-neutral-50 disabled:opacity-40"
              >
                {busy ? "Saving…" : "Save matches & upload"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
