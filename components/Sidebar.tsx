"use client";

// Left-hand navigation sidebar. Every link below is shown based on the
// signed-in person's per-section access (see lib/permissions.ts) — an admin
// sees everything unconditionally; a Basic user sees exactly the sections
// an admin has granted them from Users > Edit, nothing more. Dashboard and
// Users management are the two exceptions: they stay admin-only, full
// stop, same as always — they aren't grantable sections.
//
// Three independent bits of UI state:
// - Whether Operations/Sales/Calendars are expanded — remembered per-browser
//   via localStorage, so collapsing one stays collapsed next time you load
//   the app. Calendars (added 2026-09-04) holds just Events Calendar today,
//   structured as an expandable parent rather than a flat link since more
//   calendar types are expected to land under it later.
// - Whether the whole sidebar is hidden — NOT persisted; it always starts
//   visible on a fresh page load, per Chad's request.
// - Nothing about WHICH links show is persisted — that comes fresh from
//   the server on every load via the `sections` prop.
//
// "New!" badges (added 2026-09-05, per Chad): when a brand-new section or
// sub-link is added to the sidebar, it can carry a small green "New!" tag
// lined up on the right, so people notice it landed. Add its id to
// NEW_SIDEBAR_IDS below when you add the item — a genuine sub-tree parent
// (like a brand under Labels/UPC's) uses a synthetic "section:<name>" id
// since it has no href of its own; a regular link just uses its href. A
// TOP-LEVEL parent (Operations, Sales, Calendars, Labels, UPC's) does NOT
// need an entry here at all — sectionShowsNew() (defined further down,
// inside the component) computes its badge automatically from whatever's
// still unseen underneath it, so there's nothing to remember when you add
// a new sub-item. (This replaced an earlier manual-only version of this
// system, after Operations shipped a new sub-tree without its own button
// ever lighting up — see sectionShowsNew()'s comment for the story.) The
// badge disappears the first time that person clicks it and never comes
// back — remembered server-side per signed-in person (sidebar_new_seen
// table), not just in this browser, so it stays dismissed on every device
// they log in from. Nothing existing today is flagged; per Chad, this is
// only for things added from here forward, not retroactive for Chain
// Calendar/Social Media Calendar/etc. which already existed before this
// feature shipped. Once something's been out for a while, just delete its
// id from the list below — no need to keep it around forever.

import { useState, useEffect, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Role } from "@/lib/types/db";
import { hasSection, ERNIE_SECTION, type AnySectionKey, type SectionKey } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/client";
import { HIDE_EMAIL_SHEET_BUTTONS } from "@/lib/distributorPages";
import NewBadge from "@/components/NewBadge";
import { NEW_FEATURES, NEW_SEEN_EVENT, featureGroup, featureIdsOnPage } from "@/lib/newFeatures";
// The page list itself lives in lib/appPages.ts — shared with Ernie (2026-10-16).
import {
  FINANCE_LINKS,
  OPERATIONS_LINKS,
  SALES_LINKS,
  DISTRIBUTOR_LINKS,
  CALENDARS_LINKS,
  ADMIN_LINKS,
  ERNIE_LINKS,
  POS_LINKS,
  TWILIO_LINKS,
  MARKETING_LINKS,
  DATA_LINKS,
  MARGIN_ANALYSIS_SUB_LINKS,
  batchYieldLinks,
  POS_LABEL_BRANDS,
  UPC_BRANDS,
  VIP_CODE_LINKS,
} from "@/lib/appPages";

// The single New! on the UPC's row for the barcode column (2026-10-28).
const UPC_BARCODES_NEW_ID = "section:upcs-barcodes";

const NEW_SIDEBAR_IDS: string[] = [
  // Only actual leaf pages and true sub-tree parents (like a brand under
  // Labels/UPC's) need to go in this list. A top-level parent — Calendars,
  // Operations, Labels, UPC's, Sales — does NOT need its own entry
  // anymore: sectionShowsNew() (below, in the component) computes those
  // automatically from whatever's still unseen underneath them. That's a
  // 2026-09-05 fix, per Chad, after Operations shipped the Labels
  // Oobli/Ugly Fresca brands and the whole UPC's tree without its own
  // button ever lighting up — it had needed a manually-added
  // "section:operations" entry here that nobody remembered to add. Same
  // fix applies to Calendars/Labels/UPC's/Sales so it can't happen again
  // anywhere in the tree, not just Operations.
  "/chain-calendar",
  "/social-media-calendar",
  // Beer Finder (2026-11-04) — Main, below Tasks.
  "/beer-finder",
  // Sales Sheets (2026-11-10) — Sales → POS, below Football POS.
  "/pos/sales-sheets",
  // Black History Month POS (2026-11-17) — Sales → POS, below Football POS.
  "/pos/black-history-month",
  // Twilio (2026-10-29) — sub-category of Departments → Marketing (was Admin until 2026-12-08).
  "/twilio/setup",
  "/twilio/sign-ups",
  "/twilio/how-it-works",
  // Email Studio (2026-10-29) — Eddie's email designer, under Departments → Marketing (was Admin until 2026-12-08).
  "/admin/email",
  // Batch Yield Data (2026-12-09) — Analytics → Batch Yield Data → one page per year.
  ...batchYieldLinks().map((l) => l.href),
  // Proposed Price Changes (2026-12-10) — Analytics → Margin Analysis → Proposed Price Changes.
  "/sales/margin-analysis/proposed-price-changes",
  // ABC Price Changes (2026-12-11) — Analytics → Margin Analysis → ABC Price Changes.
  "/sales/margin-analysis/abc-price-changes",
  // Age Check (2026-10-30) — website 21+ check editor. Under Marketing since 2026-12-09 (was Admin).
  "/admin/age-check",
  // Oobli and Ugly Fresca — new brands added under Labels (2026-09-05),
  // per Chad: "remember, these will be new to everyone."
  "section:pos-labels-oobli",
  "/pos/labels/oobli/16oz",
  "section:pos-labels-ugly-fresca",
  "/pos/labels/ugly-fresca/19-2oz",
  "/pos/labels/ugly-fresca/16oz",
  "/pos/labels/ugly-fresca/12oz",
  // Other — new catch-all brand under Labels (2026-09-05), per Chad, for
  // one-off custom labels like Spartan Ale.
  "section:pos-labels-other",
  "/pos/labels/other/12oz",
  // UPC's barcodes (2026-10-28): ONE New! on the UPC's row only, gone as
  // soon as someone opens UPC's — per Chad, not one per page ("having to go
  // click on every one ... is so much of a waste of time"). The old
  // 2026-09-05 per-brand / per-size UPC's entries were removed the same day.
  UPC_BARCODES_NEW_ID,
  // VIP Item Codes (2026-11-06) — Sales → VIP Item Codes, below UPC's; one
  // page per brand. The "VIP Item Codes" row lights up from these.
  "/vip-item-codes/full-circle",
  "/vip-item-codes/speakeasy",
  "/vip-item-codes/sonoma-cider",
  // Chain Authorizations / Chain Mandates — new Sales sub-links, added
  // 2026-09-05, per Chad.
  "/sales/chain-authorizations",
  "/sales/chain-mandates",
  // Accounts — new Sales sub-link, added 2026-10-07, per Chad + Art.
  "/sales/accounts",
  // Tanks — new 3D tank view under MAIN, right below Dashboard (2026-10-03),
  // per Chad.
  "/tanks",
  // Brew Planner — new page under MAIN, below Tanks, above Distributors
  // (2026-10-23), per Chad. Experimental.
  "/brew-planner",
  // Sales Dashboard — new page under MAIN, right below Tanks (2026-10-08),
  // per Chad.
  "/sales-dashboard",
  // Chains Dashboard — new page under MAIN, right below Sales Dashboard
  // (2026-12-03), per Chad: a simple chains-only page for the sales manager.
  "/chains-dashboard",
  // Distributors — new Departments category below Sales, one page per
  // distributor (2026-10-22), per Chad. Replaces My Territory. The
  // Distributors button itself lights up from these automatically.
  "/distributors/matagrano",
  "/distributors/guardian",
  "/distributors/valley-wide",
  "/distributors/mussetter",
  "/distributors/markstein",
  "/distributors/superior",
  "/distributors/saccani",
  "/distributors/coast",
  // The Localist (2026-11-09) — new distributor page, per Chad.
  "/distributors/the-localist",
  // Football POS — new POS sub-link, added 2026-09-05, per Chad.
  "/pos/football",
  // Cash Flow Dashboard — new Finance section, added 2026-09-09, per Chad.
  "/finance/cashflow-dashboard",
  // Distributor Data — new Finance sub-link, added 2026-09-09, per Chad.
  "/finance/distributor-data",
  // Batch Ingredients — new Operations sub-link, added 2026-09-16, per Chad.
  "/batch-ingredients",
  // Ingredient Inventory — new Operations sub-link, added 2026-12-21, per Chad.
  "/ingredient-inventory",
  // Ekos Sync — new page under the new Admin category, added 2026-10-03,
  // per Chad. (Users and Audit Log moved into Admin the same day — a move,
  // not new content, so they aren't flagged.)
  "/admin/ekos-sync",
];

// NewBadge now lives in components/NewBadge.tsx (shared with in-page
// buttons — see lib/newFeatures.ts).

// Finance — new top-level category, added 2026-09-09, sits above
// Operations. Distributor Data (added same day) holds each distributor's
// payment terms and any other distributor-level finance data that comes
// up later.
// FINANCE_LINKS — moved to lib/appPages.ts (2026-10-16) so Ernie reads the same page list.

// OPERATIONS_LINKS — moved to lib/appPages.ts (2026-10-16) so Ernie reads the same page list.

// Sales sub-links get added here one at a time as each piece of the old FCB
// Pricing desktop app is folded in — Price List first, then Margin Analysis,
// Cost Per Case, and Contribution Margin.
// SALES_LINKS — moved to lib/appPages.ts (2026-10-16) so Ernie reads the same page list.

// Calendars — currently just Events Calendar, structured as an expandable
// parent (like Operations/Sales) rather than a flat link, since Chad plans
// to add more calendar types under this same category later.
// CALENDARS_LINKS — moved to lib/appPages.ts (2026-10-16) so Ernie reads the same page list.

const FINANCE_STORAGE_KEY = "fcb-sidebar-finance-expanded";
const OPERATIONS_STORAGE_KEY = "fcb-sidebar-operations-expanded";
const SALES_STORAGE_KEY = "fcb-sidebar-sales-expanded";
// Distributors (2026-10-22) — one page per distributor. Was in Main below Sales
// Dashboard; since 2026-10-28 a sub-category inside Sales (its open/closed
// state is the "distributors" key of the tree state, like UPC's).
const CALENDARS_STORAGE_KEY = "fcb-sidebar-calendars-expanded";
const ERNIE_STORAGE_KEY = "fcb-sidebar-ernie-expanded";
// Twilio (2026-10-29, per Chad) — texting accounts: Setup & Compliance, Text
// Sign-ups and How It Works. A sub-category inside Admin, between Audit Log
// and Ekos Sync (moved there the same day, per Chad: "since twilio is admin
// only access, lets move it to the admin section"). This key remembers
// whether its sub-list is open.
const TWILIO_STORAGE_KEY = "fcb-sidebar-twilio-expanded";
// Marketing (2026-12-08, per Chad: "add a new Department, Marketing, and sub
// categories of Twilio, and Email Studio", "it needs to be before calendars") —
// Departments → Marketing holds the Twilio sub-category and Email Studio, both
// moved out of Admin. Same pages, addresses and access. This key remembers
// whether Marketing is open. (Twilio's own sub-list keeps TWILIO_STORAGE_KEY.)
const MARKETING_STORAGE_KEY = "fcb-sidebar-marketing-expanded";
// Data (2026-11-03) — Margin Analysis, Cost Per Case and Contribution Margin
// were a sub-category at the top of Admin. Since 2026-12-09 (per Chad) they're
// their own ANALYTICS group after Departments (see analyticsOpen below).

// Ernie AI — split into two sub-links, added 2026-09-10 per Chad ("we need
// to separate them, instead of having them together, its too convoluted the
// way it is currently"): the previous single "Ernie AI" link opened a page
// that mixed the personal/General chat and the whole Projects tab-and-tile
// UI together in one view. "My Ernie AI" (/ernie) is now the plain personal
// chat only — no Project tiles, no Completed Projects — and "Projects"
// (/ernie/projects) is its own page for creating/opening Projects. Both
// still gated by the same "ernie_ai" section grant as before — this only
// splits the ONE page into two, it doesn't add a new permission.
// Admin — new top-level category, added 2026-10-03, per Chad: "Lets make a
// new Admin Category, that has sub categories of Users, Audit Log, Ekos
// Sync." Users and Audit Log keep their same pages, addresses and access
// rules (Users: admins only; Audit Log: the "audit_log" section) — they're
// just grouped here now instead of standing alone.
const ADMIN_STORAGE_KEY = "fcb-sidebar-admin-expanded";
// Main / Departments / Analytics open state, tied to the current login (2026-12-09).
const GROUPS_STORAGE_KEY = "fcb-sidebar-groups-open";
// ADMIN_LINKS — moved to lib/appPages.ts (2026-10-16) so Ernie reads the same page list.

// ERNIE_LINKS — moved to lib/appPages.ts (2026-10-16) so Ernie reads the same page list.

type TopLevelCategory = "ernie" | "finance" | "operations" | "sales" | "marketing" | "calendars" | "admin";

// Which top-level category (if any) a given pathname belongs to — added
// 2026-09-10, per Chad ("we built in that other categories would close if
// you move to a different, what happened here?"). The accordion behavior
// below (closeOtherTopLevelSections) only ever ran when a category's own
// HEADER was clicked to open it — clicking a sub-link inside an
// already-expanded category (the normal way to actually navigate) never
// triggered it, so e.g. leaving Operations expanded and clicking straight
// into a Finance sub-link left Operations sitting open too. This never
// showed up before because Ernie AI used to be a single flat link with no
// sub-links to click into — splitting it into "My Ernie AI"/"Projects" is
// what exposed the gap. Fixed by expanding/collapsing based on the ACTUAL
// CURRENT PAGE (see the effect below) rather than only on a header click.
function topLevelCategoryForPath(pathname: string): TopLevelCategory | null {
  if (pathname.startsWith("/ernie")) return "ernie";
  if (FINANCE_LINKS.some((l) => l.href === pathname)) return "finance";
  if (OPERATIONS_LINKS.some((l) => l.href === pathname) || pathname.startsWith("/pos/labels")) {
    return "operations";
  }
  // Distributors, POS and UPC's live inside Sales since 2026-10-28 (per Chad).
  if (
    SALES_LINKS.some((l) => l.href === pathname) ||
    pathname.startsWith("/distributors/") ||
    POS_LINKS.some((l) => l.href === pathname) ||
    pathname.startsWith("/upcs") ||
    pathname.startsWith("/vip-item-codes")
  ) {
    return "sales";
  }
  if (CALENDARS_LINKS.some((l) => l.href === pathname)) return "calendars";
  // Twilio and Email Studio live inside Marketing (2026-12-08; were in Admin).
  // Age Check joined Marketing on 2026-12-09 (was Admin).
  if (pathname.startsWith("/twilio") || pathname.startsWith("/admin/email") || pathname.startsWith("/admin/age-check")) return "marketing";
  if (ADMIN_LINKS.some((l) => l.href === pathname)) return "admin";
  return null;
}

// Which Sales sub-category (Distributors / POS / UPC's) the current page sits
// in, so it opens on its own when you land there (2026-10-28).
function salesSubTreeForPath(pathname: string): "distributors" | "pos" | "upcs" | "vip-codes" | null {
  if (pathname.startsWith("/distributors/")) return "distributors";
  if (POS_LINKS.some((l) => l.href === pathname)) return "pos";
  if (pathname.startsWith("/upcs")) return "upcs";
  if (pathname.startsWith("/vip-item-codes")) return "vip-codes";
  return null;
}

// POS — restored 2026-09-05 as its own top-level nav section, per Chad,
// after "move Labels out of POS" got read too literally and the whole POS
// entry disappeared along with it (Labels was the only thing under it, and
// an empty top-level section doesn't render on its own — see the
// showPosSection check below). Labels itself correctly stays under
// Operations; POS started back out empty, on purpose, for Chad to add new
// items to — Football POS (added same day) is its first one: a flat file
// library of football-season POS art, no brand/size nesting like Labels.
// 2026-10-28, per Chad: POS is now a sub-category inside Sales (open/closed =
// the "pos" key of the tree state), no longer its own top-level section.
// POS_LINKS — moved to lib/appPages.ts (2026-10-16) so Ernie reads the same page list.

// Labels > <brand> > <size> — a nested tree (unlike Operations/Sales' other
// links, which are one level of flat links), so its expand/collapse state
// is a single JSON blob keyed by node id rather than one boolean per
// section. The whole tree shares one section ('pos_labels' — the
// underlying SectionKey name is unchanged even though it's not nested
// under a "POS" nav entry anymore).
//
// Labels used to be its own top-level "POS" section here, matching a
// same-named top-level "POS" grant category in lib/permissions.ts. Per
// Chad, 2026-09-05: "Labels needs to be a sub category of Operations...
// remove it from POS" — moved it to render inside Operations below,
// right after Weeks, matching the same move already made in
// lib/permissions.ts's SECTION_GROUPS. POS no longer appears as its own
// nav entry at all (it would have nothing left under it).
const POS_TREE_STORAGE_KEY = "fcb-sidebar-pos-tree-expanded";
// Only the two top-level tree ids get remembered across page loads — a
// brand row (e.g. "pos-labels-fcb") always starts collapsed each time you
// open Labels/UPC's, so clicking "Labels" only ever reveals the 5 brand
// names, never cascades open whichever brands you'd previously clicked
// into. Fixed 2026-09-05 per Chad, after brand-level expand state (which
// used to get saved right alongside the top-level state) made "Labels"
// look like it was opening everything at once.
const PERSISTED_POS_TREE_KEYS = ["pos-labels", "upcs", "distributors", "pos", "vip-codes"];

// POS_LABEL_BRANDS — moved to lib/appPages.ts (2026-10-16) so Ernie reads the same page list.

// UPC's > <brand> > <size> — added 2026-09-05, per Chad: "UPC has sub
// categories, Same Sub categories as Labels," then, after seeing a
// brand-only first pass: "no, incorrect, i want it set up exactly like
// the labels is." So this now mirrors POS_LABEL_BRANDS exactly — same
// brands, same three sizes each, same two-level tree, just a Product/UPC
// table on each size's page instead of a file library. Reuses the same
// posTreeExpanded collapse-state map as Labels (it's just a generic
// id -> expanded record); this tree's own ids are prefixed "upc-" so they
// don't collide with Labels' "pos-labels-*" keys.
// UPC_BRANDS — moved to lib/appPages.ts (2026-10-16) so Ernie reads the same page list.

// Every id nested under the Labels tree, for sectionShowsNew() to check
// when deciding whether the Labels button itself (and, one level up,
// Operations) should show New!.
function labelsDescendantIds(): string[] {
  return POS_LABEL_BRANDS.flatMap((b) => [
    `section:${b.treeKey}`,
    ...b.sizes.map((s) => s.href),
  ]);
}

// Same idea, for the UPC's tree.
function upcDescendantIds(): string[] {
  return UPC_BRANDS.flatMap((b) => [
    `section:${b.treeKey}`,
    ...b.sizes.map((s) => s.href),
  ]);
}

export default function Sidebar({
  role,
  sections,
  isSuperAdmin,
}: {
  role: Role | undefined;
  sections: AnySectionKey[];
  // Administrator (true) vs Manager (false/undefined) — only matters for
  // ADMIN_RESTRICTED_SECTIONS (today just Finance's cashflow_dashboard, see
  // lib/permissions.ts). Added 2026-09-09, per Chad: being an admin no
  // longer automatically shows Finance in the sidebar.
  isSuperAdmin?: boolean;
}) {
  const pathname = usePathname();
  const [hidden, setHidden] = useState(false);
  // Facelift (2026-10-03): the MAIN, DEPARTMENTS and ANALYTICS group labels
  // can fold their group away. 2026-12-09, per Chad ("this is what i want the
  // sidebar to look like when someone logs in" — all headers closed): they
  // start CLOSED at every login. While logged in, whatever you open stays open
  // from page to page; logging in again starts them closed again. The saved
  // state is stamped with the login time, so a new login ignores it.
  const [mainOpen, setMainOpen] = useState(false);
  const [departmentsOpen, setDepartmentsOpen] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [groupLogin, setGroupLogin] = useState<string | null>(null);
  // Batch Yield Data sub-list (2026-12-09). Starts closed (2026-12-09, Chad:
  // "why is it when i log in this sub category is opened all the way?");
  // opens by itself only on a Batch Yield year page (effect below). Not remembered.
  const [batchYieldOpen, setBatchYieldOpen] = useState(false);
  // Margin Analysis sub-list (2026-12-10): Margin Analysis + Proposed Price
  // Changes. Same as Batch Yield Data: opens by itself on its pages, else closed.
  const [marginOpen, setMarginOpen] = useState(false);
  // Newest batch the morning Ekos sync added to Batch Yield Data, if this
  // person hasn't opened its year page yet (Chad: "if a new batch is added,
  // the batch Yield category has the new notification").
  const [batchYieldNew, setBatchYieldNew] = useState<{ id: string; href: string } | null>(null);
  // Admins see a small Ekos sync status card at the bottom of the sidebar
  // (latest automatic/Run now/pasted runs from sync_runs, admin-readable).
  const [ekosStatus, setEkosStatus] = useState<{ title: string; detail: string; color: string } | null>(null);
  const [ernieExpanded, setErnieExpanded] = useState(true);
  const [financeExpanded, setFinanceExpanded] = useState(true);
  const [operationsExpanded, setOperationsExpanded] = useState(true);
  const [salesExpanded, setSalesExpanded] = useState(true);
  const [calendarsExpanded, setCalendarsExpanded] = useState(true);
  const [twilioExpanded, setTwilioExpanded] = useState(true);
  const [marketingExpanded, setMarketingExpanded] = useState(true);
  const [adminExpanded, setAdminExpanded] = useState(true);
  const [posTreeExpanded, setPosTreeExpanded] = useState<
    Record<string, boolean>
  >({ "pos-labels": true, upcs: true, distributors: true, pos: true, "vip-codes": true });
  const [seenNew, setSeenNew] = useState<Record<string, true>>({});
  // Which "New!" badges this signed-in person has already dismissed —
  // stored server-side (sidebar_new_seen table) rather than in this
  // browser's localStorage, so a badge stays dismissed no matter which
  // device or browser they next log in from. Created once and reused for
  // the life of this component.
  const [supabase] = useState(() => createClient());

  // Sidebar groups (Main / Departments / Analytics): read what was left open
  // during THIS login. A different login time = a fresh login = all closed.
  useEffect(() => {
    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      const login = data.session?.user?.last_sign_in_at ?? null;
      setGroupLogin(login);
      if (!login) return;
      try {
        const saved = JSON.parse(localStorage.getItem(GROUPS_STORAGE_KEY) || "null");
        if (saved && saved.login === login) {
          setMainOpen(!!saved.main);
          setDepartmentsOpen(!!saved.departments);
          setAnalyticsOpen(!!saved.analytics);
        }
      } catch {
        // bad saved value — leave everything closed
      }
    });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  // Save the open/closed groups for this login whenever one is toggled.
  useEffect(() => {
    if (!groupLogin) return;
    try {
      localStorage.setItem(
        GROUPS_STORAGE_KEY,
        JSON.stringify({ login: groupLogin, main: mainOpen, departments: departmentsOpen, analytics: analyticsOpen }),
      );
    } catch {
      // storage unavailable — groups just won't be remembered between pages
    }
  }, [groupLogin, mainOpen, departmentsOpen, analyticsOpen]);

  useEffect(() => {
    // Hydrate persisted expand/collapse prefs after mount rather than in the
    // initial useState — reading localStorage during the initializer would
    // mismatch between server render (no localStorage) and client.
    const storedAdmin = localStorage.getItem(ADMIN_STORAGE_KEY);
    if (storedAdmin !== null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional post-mount hydration from localStorage
      setAdminExpanded(storedAdmin === "true");
    }
    const storedErnie = localStorage.getItem(ERNIE_STORAGE_KEY);
    if (storedErnie !== null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional post-mount hydration from localStorage
      setErnieExpanded(storedErnie === "true");
    }
    const storedFinance = localStorage.getItem(FINANCE_STORAGE_KEY);
    if (storedFinance !== null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional post-mount hydration from localStorage
      setFinanceExpanded(storedFinance === "true");
    }
    const storedOperations = localStorage.getItem(OPERATIONS_STORAGE_KEY);
    if (storedOperations !== null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional post-mount hydration from localStorage
      setOperationsExpanded(storedOperations === "true");
    }
    const storedSales = localStorage.getItem(SALES_STORAGE_KEY);
    if (storedSales !== null) {
      setSalesExpanded(storedSales === "true");
    }
    const storedCalendars = localStorage.getItem(CALENDARS_STORAGE_KEY);
    if (storedCalendars !== null) {
      setCalendarsExpanded(storedCalendars === "true");
    }
    const storedMarketing = localStorage.getItem(MARKETING_STORAGE_KEY);
    if (storedMarketing !== null) {
      setMarketingExpanded(storedMarketing === "true");
    }
    const storedTwilio = localStorage.getItem(TWILIO_STORAGE_KEY);
    if (storedTwilio !== null) {
      setTwilioExpanded(storedTwilio === "true");
    }
    const storedPosTree = localStorage.getItem(POS_TREE_STORAGE_KEY);
    if (storedPosTree) {
      try {
        const parsed = JSON.parse(storedPosTree) as Record<string, boolean>;
        // Only hydrate the two top-level keys — ignore any brand-level
        // entries that may be sitting in older, already-saved localStorage
        // from before this fix, so they don't cascade back open.
        const filtered: Record<string, boolean> = {};
        for (const key of PERSISTED_POS_TREE_KEYS) {
          if (key in parsed) filtered[key] = parsed[key];
        }
        setPosTreeExpanded((prev) => ({
          ...prev,
          ...filtered,
        }));
      } catch {
        // Ignore malformed/stale localStorage content.
      }
    }
  }, []);

  // Expand whichever top-level category the CURRENT PAGE belongs to and
  // collapse the rest — added 2026-09-10 (see topLevelCategoryForPath
  // above for why). Runs after the hydration effect above, so it correctly
  // overrides whatever localStorage happened to have saved: which section
  // is open should always match where you actually are once you've
  // navigated somewhere. A page that isn't under any category (Dashboard,
  // Tasks, Users, Audit Log) collapses all of them, matching "moving to a
  // different section" generally, not just to another categorized page.
  useEffect(() => {
    const active = topLevelCategoryForPath(pathname);
    const sections: Array<{
      key: TopLevelCategory;
      setExpanded: (value: boolean) => void;
      storageKey: string;
    }> = [
      { key: "ernie", setExpanded: setErnieExpanded, storageKey: ERNIE_STORAGE_KEY },
      { key: "finance", setExpanded: setFinanceExpanded, storageKey: FINANCE_STORAGE_KEY },
      { key: "operations", setExpanded: setOperationsExpanded, storageKey: OPERATIONS_STORAGE_KEY },
      { key: "sales", setExpanded: setSalesExpanded, storageKey: SALES_STORAGE_KEY },
      { key: "marketing", setExpanded: setMarketingExpanded, storageKey: MARKETING_STORAGE_KEY },
      { key: "calendars", setExpanded: setCalendarsExpanded, storageKey: CALENDARS_STORAGE_KEY },
      { key: "admin", setExpanded: setAdminExpanded, storageKey: ADMIN_STORAGE_KEY },
    ];
    for (const section of sections) {
      const shouldBeOpen = section.key === active;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing sidebar expand state to the current route, not a UI-driven update
      section.setExpanded(shouldBeOpen);
      localStorage.setItem(section.storageKey, String(shouldBeOpen));
    }
    // Landing on a Distributors / POS / UPC's page opens that sub-category too.
    const sub = salesSubTreeForPath(pathname);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing sidebar expand state to the current route, not a UI-driven update
    if (sub) setPosTreeExpanded((prev) => (prev[sub] ? prev : { ...prev, [sub]: true }));
    // Batch Yield Data sub-list: open on its year pages, closed everywhere else.
    setBatchYieldOpen(pathname.startsWith("/analytics/batch-yield"));
    // Margin Analysis sub-list: open on its pages, closed everywhere else.
    setMarginOpen(pathname.startsWith("/sales/margin-analysis"));
    // Landing on a Twilio page opens Marketing's Twilio sub-list too.
    if (pathname.startsWith("/twilio")) {
      setTwilioExpanded(true);
      localStorage.setItem(TWILIO_STORAGE_KEY, "true");
    }
  }, [pathname]);

  useEffect(() => {
    // Pull this person's previously-dismissed "New!" badges from the
    // database on mount — nothing to fetch if nothing's currently flagged.
    if (NEW_SIDEBAR_IDS.length === 0 && NEW_FEATURES.length === 0) return;
    let cancelled = false;
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase.from("sidebar_new_seen").select("item_id").eq("user_id", user.id);
      if (cancelled || !data) return;
      const next: Record<string, true> = {};
      // Distributors: a new thing clicked on one distributor page counts for
      // all of them (featureGroup, 2026-11-02) — also clears ones half-cleared before.
      for (const row of data) for (const g of featureGroup(row.item_id)) next[g] = true;
      setSeenNew(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  // Batch Yield Data (2026-12-09): New! when the morning sync added a batch
  // this person hasn't seen yet (seen = opened that batch's year page, which
  // records "batch-yield-new:<id>" in sidebar_new_seen).
  const canBatchYield = hasSection(role, sections, "batch_yield", isSuperAdmin);
  useEffect(() => {
    if (!canBatchYield) return;
    let cancelled = false;
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      const { data: newest } = await supabase
        .from("batch_yield")
        .select("id, brew_date")
        .eq("source", "ekos")
        .order("added_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1);
      const row = (newest as { id: number; brew_date: string }[] | null)?.[0];
      if (!row || cancelled) return;
      const id = `batch-yield-new:${row.id}`;
      const { data: seen } = await supabase
        .from("sidebar_new_seen")
        .select("item_id")
        .eq("user_id", user.id)
        .eq("item_id", id)
        .limit(1);
      if (cancelled || seen?.length) return;
      setBatchYieldNew({ id, href: `/analytics/batch-yield/${row.brew_date.slice(0, 4)}` });
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [supabase, canBatchYield]);

  // A new button/feature inside a page (lib/newFeatures.ts) being clicked
  // clears its trail here immediately, without a reload.
  useEffect(() => {
    const onSeen = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (typeof id === "string") setSeenNew((prev) => ({ ...prev, [id]: true as const }));
    };
    window.addEventListener(NEW_SEEN_EVENT, onSeen);
    return () => window.removeEventListener(NEW_SEEN_EVENT, onSeen);
  }, []);

  // Whether a "New!" badge should currently show for this id — flagged in
  // NEW_SIDEBAR_IDS above and not yet clicked by this person, OR (added
  // 2026-09-23, the "chain" per Chad) this is a page link and that page
  // has a new in-page button/feature (lib/newFeatures.ts) this person
  // hasn't clicked yet. Clicking the page link itself doesn't clear the
  // feature part — only clicking the new button does — so the trail
  // (section → page → button) stays lit until they actually find it.
  // Parent sections pick this up automatically via sectionShowsNew().
  // Ekos sync status card: only for people with the Ekos Sync page (since
  // 2026-10-29 that's Administrators, or a Manager granted it).
  const canSeeEkos = hasSection(role, sections, "ekos_sync", isSuperAdmin);
  useEffect(() => {
    if (!canSeeEkos) return;
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase
          .from("sync_runs")
          .select("source, status, started_at")
          .like("source", "ekos_%")
          .order("started_at", { ascending: false })
          .limit(10);
        if (cancelled || error || !data || data.length === 0) return;
        // Latest run of each Ekos source.
        const latest = new Map<string, { status: string; started_at: string }>();
        for (const r of data as { source: string; status: string; started_at: string }[]) {
          if (!latest.has(r.source)) latest.set(r.source, r);
        }
        const runs = [...latest.values()];
        const newest = runs.reduce((a, b) => (a.started_at > b.started_at ? a : b));
        const when = new Date(newest.started_at).toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        });
        const failed = runs.some((r) => r.status === "failed");
        const issues = runs.some((r) => r.status === "issues");
        setEkosStatus(
          failed
            ? { title: "Ekos sync failed", detail: `Last run ${when}. Open Ekos Sync for details.`, color: "#f87171" }
            : issues
              ? { title: "Ekos sync needs a look", detail: `Last run ${when}. Open Ekos Sync for details.`, color: "#ffc266" }
              : { title: "Ekos sync healthy", detail: `Last run ${when}. Runs weekdays 4–5am.`, color: "var(--fcb-accent)" },
        );
      } catch {
        // No status card if it can't be read — never breaks the sidebar.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canSeeEkos, supabase]);

  // Email reply alerts (2026-11-25, per Chad: notified "in the app"): a red
  // number on Email Studio and on each distributor with replies nobody has
  // marked handled yet (sql/email_replies.sql → email_open_reply_counts).
  // Refreshes every 5 minutes, when the window comes back, and right after
  // someone marks a reply handled ("fcb-replies-changed").
  const [replyCounts, setReplyCounts] = useState<{ total: number; studio: boolean; byDist: Record<string, number> }>({
    total: 0,
    studio: false,
    byDist: {},
  });
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const { data, error } = await supabase.rpc("email_open_reply_counts");
        if (cancelled || error || !data) return;
        const d = data as { total?: number; studio?: boolean; by_dist?: Record<string, number> };
        setReplyCounts({ total: d.total ?? 0, studio: !!d.studio, byDist: d.by_dist ?? {} });
      } catch {
        // No badge if it can't be read — never breaks the sidebar.
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 5 * 60000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    window.addEventListener("fcb-replies-changed", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("fcb-replies-changed", onFocus);
    };
  }, [supabase]);
  // Chains Dashboard (2026-12-03, per Chad: "a notification if there is a new
  // email to the chains thread"): red number = conversations with a new email
  // this person hasn't seen (sql/chains_dashboard_mail.sql). Same refresh rhythm.
  const [chainNew, setChainNew] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const { data, error } = await supabase.rpc("chains_new_email_count");
        if (!cancelled && !error) setChainNew(Number(data) || 0);
      } catch {
        // No badge if it can't be read.
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 5 * 60000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    window.addEventListener("fcb-chains-seen", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("fcb-chains-seen", onFocus);
    };
  }, [supabase]);
  // Tanks (2026-12-08, per Chad: "if there are overdue items, for example 2, i
  // want a red 2 next to the Tanks name in the sidebar"): red number = overdue
  // tank tasks, the same count as the Action items box on the Tanks page
  // (lib/tankOverdue.ts). Tanks access only. Same refresh rhythm as above.
  const canSeeTanks = hasSection(role, sections, "tanks", isSuperAdmin);
  const [tankOverdue, setTankOverdue] = useState(0);
  useEffect(() => {
    if (!canSeeTanks) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/tanks/overdue-count", { cache: "no-store" });
        if (!res.ok) return;
        const d = (await res.json()) as { count?: number };
        if (!cancelled) setTankOverdue(Number(d.count) || 0);
      } catch {
        // No badge if it can't be read.
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 5 * 60000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [canSeeTanks]);
  // Ernie AI → Projects (2026-12-08, per Chad: "if someone adds someone to a
  // project … there also needs to be a notification and a trace" — "lets try
  // green"): green number = Projects this person was added to and hasn't
  // opened yet (sql/ernie_project_added_notify.sql). Same refresh rhythm,
  // plus right away when a Project is opened ("fcb-ernie-projects-seen").
  const [ernieNewProjects, setErnieNewProjects] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const { data, error } = await supabase.rpc("ernie_new_projects");
        if (!cancelled && !error) setErnieNewProjects(Array.isArray(data) ? data.length : 0);
      } catch {
        // No number if it can't be read.
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 5 * 60000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    window.addEventListener("fcb-ernie-projects-seen", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("fcb-ernie-projects-seen", onFocus);
    };
  }, [supabase]);
  // Soft green circle with the number (the app's green highlight, not solid green).
  const greenBadge = (n: number, title: string, inGroup = false) =>
    n > 0 ? (
      <span
        className={`${inGroup ? "" : "ml-auto "}inline-flex min-w-[1.25rem] items-center justify-center rounded-full border border-[rgba(106,188,70,0.6)] bg-[rgba(106,188,70,0.25)] px-1.5 text-[11px] font-bold leading-5 text-[#d6f5c6] shadow-[0_0_10px_rgba(106,188,70,0.35)]`}
        title={title}
      >
        {n}
      </span>
    ) : null;
  const newProjectsTitle = `Added to ${ernieNewProjects} new Project${ernieNewProjects === 1 ? "" : "s"}`;

  // Hidden for the pages in HIDE_EMAIL_SHEET_BUTTONS (temporary, 2026-12-04).
  const distReplyCount = (label: string) => (HIDE_EMAIL_SHEET_BUTTONS.includes(label) ? 0 : (replyCounts.byDist[label] ?? 0));
  const replyBadge = (n: number) =>
    n > 0 ? (
      <span
        className="ml-auto inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold leading-5 text-white"
        title={`${n} email repl${n === 1 ? "y" : "ies"} waiting`}
      >
        {n}
      </span>
    ) : null;

  function showsNew(id: string) {
    if (NEW_SIDEBAR_IDS.includes(id) && !seenNew[id]) return true;
    return featureIdsOnPage(id).some((featureId) => !seenNew[featureId]);
  }

  // First click on a flagged item retires its badge for good — recorded
  // against this person's account, so it stays gone on every device/
  // browser they sign in from, not just this one.
  function dismissNew(id: string) {
    if (!NEW_SIDEBAR_IDS.includes(id) || seenNew[id]) return;
    setSeenNew((prev) => ({ ...prev, [id]: true as const }));
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      await supabase.from("sidebar_new_seen").upsert(
        { user_id: user.id, item_id: id },
        { onConflict: "user_id,item_id", ignoreDuplicates: true },
      );
    })();
  }

  // A parent section/tree also shows New! automatically whenever anything
  // still-unseen is nested inside it — added 2026-09-05 per Chad, after
  // Operations shipped Labels' Oobli/Ugly Fresca and the whole UPC's tree
  // without its own button ever lighting up: "operations didnt tell me
  // something new was added inside it... i can see the new next to all
  // the new things [but not on Operations itself]." Root cause was that a
  // parent's badge only ever showed if I remembered to separately add
  // "section:<name>" to NEW_SIDEBAR_IDS by hand — easy to forget, and
  // exactly what happened here. This replaces that manual step: pass every
  // descendant id (including nested parent ids, so it recurses through
  // Labels/UPC's brand trees too) and it returns true if the parent's own
  // id happens to be flagged+unseen OR any descendant still is. Going
  // forward, adding a new sub-item only ever needs its own id added to
  // NEW_SIDEBAR_IDS — every ancestor picks it up automatically, nothing
  // else to remember.
  function sectionShowsNew(id: string, descendantIds: string[] = []) {
    if (showsNew(id)) return true;
    return descendantIds.some((childId) => showsNew(childId));
  }

  // Accordion behavior for the four top-level sections — added 2026-09-05
  // per Chad: "if i click out of a section... and go to a different
  // section, i want the last one to collapse as well." Opening any one of
  // Operations/Sales/POS/Calendars now closes the other three, so at most
  // one is ever expanded at a time. Closing the section you're currently
  // in still just closes it, same as before — this only kicks in when a
  // section is being opened.
  function closeOtherTopLevelSections(except: TopLevelCategory) {
    if (except !== "admin") {
      setAdminExpanded(false);
      localStorage.setItem(ADMIN_STORAGE_KEY, "false");
    }
    if (except !== "ernie") {
      setErnieExpanded(false);
      localStorage.setItem(ERNIE_STORAGE_KEY, "false");
    }
    if (except !== "finance") {
      setFinanceExpanded(false);
      localStorage.setItem(FINANCE_STORAGE_KEY, "false");
    }
    if (except !== "operations") {
      setOperationsExpanded(false);
      localStorage.setItem(OPERATIONS_STORAGE_KEY, "false");
    }
    if (except !== "sales") {
      setSalesExpanded(false);
      localStorage.setItem(SALES_STORAGE_KEY, "false");
    }
    if (except !== "marketing") {
      setMarketingExpanded(false);
      localStorage.setItem(MARKETING_STORAGE_KEY, "false");
    }
    if (except !== "calendars") {
      setCalendarsExpanded(false);
      localStorage.setItem(CALENDARS_STORAGE_KEY, "false");
    }
  }

  function toggleAdmin() {
    setAdminExpanded((prev) => {
      const next = !prev;
      localStorage.setItem(ADMIN_STORAGE_KEY, String(next));
      if (next) closeOtherTopLevelSections("admin");
      return next;
    });
  }

  function toggleErnie() {
    setErnieExpanded((prev) => {
      const next = !prev;
      localStorage.setItem(ERNIE_STORAGE_KEY, String(next));
      if (next) closeOtherTopLevelSections("ernie");
      return next;
    });
  }

  function toggleFinance() {
    setFinanceExpanded((prev) => {
      const next = !prev;
      localStorage.setItem(FINANCE_STORAGE_KEY, String(next));
      if (next) closeOtherTopLevelSections("finance");
      return next;
    });
  }

  function toggleOperations() {
    setOperationsExpanded((prev) => {
      const next = !prev;
      localStorage.setItem(OPERATIONS_STORAGE_KEY, String(next));
      if (next) closeOtherTopLevelSections("operations");
      return next;
    });
  }

  function toggleSales() {
    setSalesExpanded((prev) => {
      const next = !prev;
      localStorage.setItem(SALES_STORAGE_KEY, String(next));
      if (next) closeOtherTopLevelSections("sales");
      return next;
    });
  }

  function toggleCalendars() {
    setCalendarsExpanded((prev) => {
      const next = !prev;
      localStorage.setItem(CALENDARS_STORAGE_KEY, String(next));
      if (next) closeOtherTopLevelSections("calendars");
      return next;
    });
  }

  function toggleMarketing() {
    setMarketingExpanded((prev) => {
      const next = !prev;
      localStorage.setItem(MARKETING_STORAGE_KEY, String(next));
      if (next) closeOtherTopLevelSections("marketing");
      return next;
    });
  }

  function toggleTwilio() {
    setTwilioExpanded((prev) => {
      const next = !prev;
      localStorage.setItem(TWILIO_STORAGE_KEY, String(next));
      return next;
    });
  }

  function togglePosTree(key: string) {
    setPosTreeExpanded((prev) => {
      let next = { ...prev, [key]: !prev[key] };
      // Opening the top-level Labels/UPC's tree always starts every brand
      // row collapsed underneath it — clicking "Labels" should only ever
      // reveal the 5 brand names, never whichever ones happened to be left
      // open from earlier in this same browsing session.
      if (key === "pos-labels" && next[key]) {
        for (const b of POS_LABEL_BRANDS) next = { ...next, [b.treeKey]: false };
      }
      if (key === "upcs" && next[key]) {
        for (const b of UPC_BRANDS) next = { ...next, [b.treeKey]: false };
      }
      // Only persist the top-level Labels/UPC's open-closed state — brand
      // rows (e.g. "pos-labels-fcb") stay in-memory only for this page
      // load, so they never carry over and cascade open next time.
      if (PERSISTED_POS_TREE_KEYS.includes(key)) {
        const toPersist: Record<string, boolean> = {};
        for (const k of PERSISTED_POS_TREE_KEYS) {
          if (k in next) toPersist[k] = next[k];
        }
        localStorage.setItem(POS_TREE_STORAGE_KEY, JSON.stringify(toPersist));
      }
      return next;
    });
  }

  function isActive(href: string) {
    return pathname === href;
  }

  function can(section: SectionKey | typeof ERNIE_SECTION) {
    return hasSection(role, sections, section, isSuperAdmin);
  }

  // Facelift (2026-10-03, per Chad — "the sidebar looks great, lets lock
  // that in"): the floating rounded panel from the Hynex reference. Same
  // links, same access rules, same expand/collapse and New! logic as before
  // — only the look changed. The current page gets the soft green highlight
  // (top-level links) or a green left bar (links inside a section). Styles:
  // the .fcb-* classes in app/globals.css.
  const topLinkClass = (href: string) => `fcb-nav-item ${isActive(href) ? "is-active" : ""}`;
  const linkClass = (href: string) => `fcb-nav-sub ${isActive(href) ? "is-active" : ""}`;
  const parentClass = (open: boolean) => `fcb-nav-item ${open ? "text-neutral-100" : ""}`;

  if (hidden) {
    return (
      <div className="shrink-0 p-3">
        <button
          type="button"
          onClick={() => setHidden(false)}
          aria-label="Show menu"
          title="Show menu"
          className="fcb-sidebar flex h-11 w-11 items-center justify-center text-neutral-300 hover:text-white"
        >
          <IconChevrons dir="right" />
        </button>
      </div>
    );
  }

  const visibleFinance = FINANCE_LINKS.filter((link) => can(link.section));
  const visibleOperations = OPERATIONS_LINKS.filter((link) => can(link.section));
  // Labels renders just below Weeks within Operations (see the "Labels"
  // block in the JSX below) — split here so it can be interleaved between
  // the two halves of OPERATIONS_LINKS rather than only ever appended.
  const weeksIndex = visibleOperations.findIndex((link) => link.href === "/admin/weeks");
  const opsBeforeLabels = weeksIndex === -1 ? visibleOperations : visibleOperations.slice(0, weeksIndex + 1);
  const opsAfterLabels = weeksIndex === -1 ? [] : visibleOperations.slice(weeksIndex + 1);
  const visibleSales = SALES_LINKS.filter((link) => can(link.section));
  // Distributors: only the pages this person has (each its own checkbox).
  const visibleDistributors = DISTRIBUTOR_LINKS.filter((link) => can(link.section));
  const showPosTree = can("pos_labels");
  const showUpcTree = can("upcs");
  // VIP Item Codes (2026-11-06): only the brand pages this person has.
  const visibleVipCodes = VIP_CODE_LINKS.filter((link) => can(link.section));
  const visibleCalendars = CALENDARS_LINKS.filter((link) => can(link.section));
  const visiblePos = POS_LINKS.filter((link) => can(link.section));
  const visibleTwilio = TWILIO_LINKS.filter((link) => can(link.section));
  // Marketing (2026-12-08) = the Twilio sub-category + Email Studio.
  const visibleMarketing = MARKETING_LINKS.filter((link) => can(link.section));
  const showMarketing = visibleTwilio.length > 0 || visibleMarketing.length > 0;
  const marketingDescendantIds = [
    ...(visibleTwilio.length ? ["section:twilio", ...visibleTwilio.map((link) => link.href)] : []),
    ...visibleMarketing.map((link) => link.href),
  ];
  const showStudioReplies = replyCounts.studio && visibleMarketing.some((link) => link.href === "/admin/email");
  // Batch Yield Data (2026-12-09) — its own "batch_yield" access.
  const visibleBatchYield = batchYieldLinks().filter((link) => can(link.section));
  const batchYieldNewHref = batchYieldNew && !seenNew[batchYieldNew.id] ? batchYieldNew.href : null;
  // Analytics (was Admin → Data until 2026-12-09): same access checkboxes as when these lived in Sales.
  const visibleData = DATA_LINKS.filter((link) => can(link.section));
  // Margin Analysis is a folder (2026-12-10): the Margin Analysis page + its sub-pages.
  const MARGIN_HREF = "/sales/margin-analysis";
  const visibleMarginSubs = visibleData.some((link) => link.href === MARGIN_HREF)
    ? MARGIN_ANALYSIS_SUB_LINKS.filter((link) => can(link.section))
    : [];
  // Sales holds its own links plus Distributors, POS and UPC's (2026-10-28).
  const showSalesSection =
    visibleSales.length > 0 || visibleDistributors.length > 0 || visiblePos.length > 0 || showUpcTree || visibleVipCodes.length > 0;
  // Totals for closed headers (2026-12-11, per Chad: everything opens closed,
  // so the red/green numbers also show on the main category names — "so we
  // can follow the path"). A closed header or sub-category shows the total of
  // the numbers inside it; opening it hides the total and the numbers show on
  // the rows inside. Only counts this person can already see are added.
  // Analytics and Admin have no numbers inside today, so they show none.
  const distRepliesTotal = visibleDistributors.reduce((t, l) => t + distReplyCount(l.label), 0);
  const mainRedTotal = (can("chains_dashboard") ? chainNew : 0) + (canSeeTanks ? tankOverdue : 0);
  const departmentsRedTotal =
    (showSalesSection ? distRepliesTotal : 0) + (showMarketing && showStudioReplies ? replyCounts.total : 0);
  const headerTotal = (n: number) =>
    n > 0 ? (
      <span
        className="inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold leading-5 text-white"
        title={`${n} item${n === 1 ? "" : "s"} waiting inside`}
      >
        {n}
      </span>
    ) : null;
  const showErnie = can(ERNIE_SECTION);
  const showTasks = can("tasks");
  const showAuditLog = can("audit_log");
  // Users and Ekos Sync are admins-only (same rule Users always had); Audit
  // Log follows its own "audit_log" section grant.
  // Every Admin page has its own section since 2026-10-29 (per Chad:
  // "managers should not see anything in admin period, only admins, or if
  // an admin grants them access") — see ADMIN_PAGE_SECTIONS.
  const visibleAdmin = ADMIN_LINKS.filter((link) => (link.section ? can(link.section) : role === "admin" && !!isSuperAdmin));
  // Admin's rows in order. (Twilio and Email Studio moved to Departments →
  // Marketing on 2026-12-08.)
  // (Data moved out of Admin into its own Analytics group on 2026-12-09.)
  const adminRows = [...visibleAdmin];

  const nothingVisible =
    role !== "admin" &&
    !showErnie &&
    !showTasks &&
    !can("beer_finder") &&
    !showAuditLog &&
    !can("tanks") &&
    !can("brew_planner") &&
    !can("sales_dashboard") &&
    !can("chains_dashboard") &&
    visibleFinance.length === 0 &&
    visibleOperations.length === 0 &&
    visibleSales.length === 0 &&
    visibleDistributors.length === 0 &&
    !showPosTree &&
    !showUpcTree &&
    visibleVipCodes.length === 0 &&
    visibleCalendars.length === 0 &&
    visibleTwilio.length === 0 &&
    visibleMarketing.length === 0 &&
    visibleData.length === 0 &&
    visibleBatchYield.length === 0 &&
    visibleAdmin.length === 0 &&
    visiblePos.length === 0;

  // Every id nested under Operations — everything sectionShowsNew() checks
  // to decide whether the Operations button itself should show New!.
  const operationsDescendantIds = [
    ...visibleOperations.map((link) => link.href),
    ...(showPosTree ? ["section:pos-labels", ...labelsDescendantIds()] : []),
  ];
  // Same for Sales — its links plus the Distributors / POS / UPC's sub-categories.
  const salesDescendantIds = [
    ...visibleSales.map((link) => link.href),
    ...(visibleDistributors.length ? ["section:distributors", ...visibleDistributors.map((link) => link.href)] : []),
    ...(visiblePos.length ? ["section:pos", ...visiblePos.map((link) => link.href)] : []),
    ...(showUpcTree ? ["section:upcs", UPC_BARCODES_NEW_ID, ...upcDescendantIds()] : []),
    ...(visibleVipCodes.length ? ["section:vip-codes", ...visibleVipCodes.map((link) => link.href)] : []),
  ];

  const showMainGroup =
    role === "admin" || showTasks || can("beer_finder") || can("tanks") || can("brew_planner") || can("sales_dashboard") || can("chains_dashboard");
  const showDepartments =
    visibleFinance.length > 0 ||
    visibleOperations.length > 0 ||
    showPosTree ||
    showSalesSection ||
    showMarketing ||
    visibleCalendars.length > 0;

  // Right side of a parent row: its New! tag (if any) + the open/closed arrow.
  const parentRight = (isNew: boolean, open: boolean, count?: ReactNode) => (
    <span className="ml-auto flex items-center gap-2">
      {count}
      {isNew && <NewBadge inline />}
      <IconChevron open={open} />
    </span>
  );

  // One brand -> sizes branch of the Labels / UPC's trees.
  const brandTree = (brands: { treeKey: string; label: string; sizes: { href: string; label: string }[] }[]) =>
    brands.map((brand) => (
      <div key={brand.treeKey} className="flex flex-col">
        <button
          type="button"
          onClick={() => {
            togglePosTree(brand.treeKey);
            dismissNew(`section:${brand.treeKey}`);
          }}
          className="fcb-nav-sub"
        >
          {brand.label}
          {parentRight(
            sectionShowsNew(`section:${brand.treeKey}`, brand.sizes.map((s) => s.href)),
            !!posTreeExpanded[brand.treeKey],
          )}
        </button>
        {posTreeExpanded[brand.treeKey] && (
          <div className="fcb-nav-sub-group">
            {brand.sizes.map((s) => (
              <Link key={s.href} href={s.href} className={linkClass(s.href)} onClick={() => dismissNew(s.href)}>
                {s.label}
                {showsNew(s.href) && <NewBadge />}
              </Link>
            ))}
          </div>
        )}
      </div>
    ));

  return (
    <div className="flex w-[17rem] shrink-0 flex-col p-3 pr-0">
      <div className="fcb-sidebar flex flex-1 flex-col gap-5 px-3.5 py-4">
        <div className="flex items-center justify-between gap-2 pl-2 pr-1">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-[34px] w-[34px] items-center justify-center rounded-[11px] border"
              style={{
                background: "color-mix(in srgb, var(--fcb-accent) 16%, transparent)",
                borderColor: "color-mix(in srgb, var(--fcb-accent) 35%, transparent)",
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="text-brand" aria-hidden="true">
                <circle cx="12" cy="12" r="8" />
                <path d="M12 4a8 8 0 0 1 8 8" />
              </svg>
            </div>
            <div className="flex flex-col leading-tight">
              <span className="text-base font-bold tracking-tight text-neutral-100">FCB Data</span>
              <span className="text-[11px] text-neutral-500">Full Circle Brewing</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setHidden(true)}
            aria-label="Hide menu"
            title="Hide menu"
            className="flex h-[30px] w-[30px] items-center justify-center rounded-[10px] border border-white/10 bg-white/[0.03] text-neutral-400 hover:text-white"
          >
            <IconChevrons dir="left" />
          </button>
        </div>

        <nav className="flex flex-col gap-5">
          {/* Ernie AI — its own item at the very top, above Main (2026-10-26,
              per Chad: "move Ernie AI out of the Main area, and above Main,
              so its its own thing"). No group label. */}
          {showErnie && (
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => {
                  toggleErnie();
                  dismissNew("section:ernie");
                }}
                className={`fcb-nav-item fcb-nav-button ${pathname?.startsWith("/ernie") ? "is-active" : ""}`}
              >
                <IconSparkle />
                Ernie AI
                <span className="ml-auto flex items-center gap-2">
                  {greenBadge(ernieNewProjects, newProjectsTitle, true)}
                  {sectionShowsNew(
                    "section:ernie",
                    ERNIE_LINKS.map((link) => link.href),
                  ) && <NewBadge inline />}
                  <IconChevron open={ernieExpanded} />
                </span>
              </button>
              {ernieExpanded && (
                <div className="fcb-nav-sub-group">
                  {ERNIE_LINKS.map((link) => (
                    <Link
                      key={link.href}
                      href={link.href}
                      className={linkClass(link.href)}
                      onClick={() => dismissNew(link.href)}
                    >
                      {link.label}
                      {showsNew(link.href) && <NewBadge />}
                      {link.href === "/ernie/projects" && greenBadge(ernieNewProjects, newProjectsTitle)}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}

          {showMainGroup && (
            <div className="flex flex-col gap-1.5">
              <button type="button" onClick={() => setMainOpen((v) => !v)} className="fcb-nav-label">
                <span>Main</span>
                <span className="flex items-center gap-2">
                  {!mainOpen && headerTotal(mainRedTotal)}
                  <IconChevron open={mainOpen} small />
                </span>
              </button>
              {mainOpen && (
                <>
                  {/* These Main links are also listed in MAIN_LINKS
                      (lib/appPages.ts) for Ernie — add/change one there too. */}
                  {role === "admin" && (
                    <Link href="/dashboard" className={topLinkClass("/dashboard")} onClick={() => dismissNew("/dashboard")}>
                      <IconHome />
                      {/* Renamed from "Dashboard" 2026-10-22, per Chad; address stays /dashboard. */}
                      Operations Dashboard
                      {showsNew("/dashboard") && <NewBadge />}
                    </Link>
                  )}

                  {/* Sales Dashboard (2026-10-08) — gap report by chain /
                      distributor, chain setup, turn accounts off / on.
                      Gated by its own "Sales Dashboard" access. */}
                  {can("sales_dashboard") && (
                    <Link href="/sales-dashboard" className={topLinkClass("/sales-dashboard")} onClick={() => dismissNew("/sales-dashboard")}>
                      <IconChart />
                      Sales Dashboard
                      {showsNew("/sales-dashboard") && <NewBadge />}
                    </Link>
                  )}

                  {/* Chains Dashboard (2026-12-03) — simple chains-only page for
                      the sales manager. Its own "Chains Dashboard" access
                      (Admin → Users) since 2026-12-04. */}
                  {can("chains_dashboard") && (
                    <Link href="/chains-dashboard" className={topLinkClass("/chains-dashboard")} onClick={() => dismissNew("/chains-dashboard")}>
                      <IconChart />
                      Chains Dashboard
                      {showsNew("/chains-dashboard") && <NewBadge />}
                      {chainNew > 0 && (
                        <span
                          className="ml-auto inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold leading-5 text-white"
                          title={`${chainNew} chain conversation${chainNew === 1 ? "" : "s"} with a new email`}
                        >
                          {chainNew}
                        </span>
                      )}
                    </Link>
                  )}

                  {/* Tanks (2026-10-03) — 3D x-ray view of every unitank.
                      Gated by its own "Tanks" access (Admin → Users), same
                      as every other section. Moved below Sales Dashboard
                      2026-10-22, per Chad. */}
                  {can("tanks") && (
                    <Link href="/tanks" className={topLinkClass("/tanks")} onClick={() => dismissNew("/tanks")}>
                      <IconTank />
                      Tanks
                      {showsNew("/tanks") && <NewBadge />}
                      {tankOverdue > 0 && (
                        <span
                          className="ml-auto inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold leading-5 text-white"
                          title={`${tankOverdue} overdue tank task${tankOverdue === 1 ? "" : "s"}`}
                        >
                          {tankOverdue}
                        </span>
                      )}
                    </Link>
                  )}

                  {/* Brew Planner (2026-10-23, per Chad) — EXPERIMENTAL. What to
                      brew and how much. Its own "Brew Planner" access (Admin →
                      Users). Below Tanks, above Distributors. */}
                  {can("brew_planner") && (
                    <Link href="/brew-planner" className={topLinkClass("/brew-planner")} onClick={() => dismissNew("/brew-planner")}>
                      <IconLayers />
                      Brew Planner
                      {showsNew("/brew-planner") && <NewBadge />}
                    </Link>
                  )}

                  {/* Tasks (formerly "Projects") — the company-wide
                      action/directive tracker, gated by the "tasks" section. */}
                  {showTasks && (
                    <Link href="/tasks" className={topLinkClass("/tasks")} onClick={() => dismissNew("/tasks")}>
                      <IconCheck />
                      Tasks
                      {showsNew("/tasks") && <NewBadge />}
                    </Link>
                  )}

                  {/* Beer Finder (2026-11-04, per Chad: "lets add this below
                      Tasks") — the "find our beer" map + its Control tab. Its
                      own "Beer Finder" access (Admin → Users). */}
                  {can("beer_finder") && (
                    <Link href="/beer-finder/manage" className={topLinkClass("/beer-finder/manage")} onClick={() => dismissNew("/beer-finder")}>
                      <IconPin />
                      Beer Finder
                      {showsNew("/beer-finder") && <NewBadge />}
                    </Link>
                  )}
                </>
              )}
            </div>
          )}

          {showDepartments && (
            <div className="flex flex-col gap-1.5">
              <button type="button" onClick={() => setDepartmentsOpen((v) => !v)} className="fcb-nav-label">
                <span>Departments</span>
                <span className="flex items-center gap-2">
                  {!departmentsOpen && headerTotal(departmentsRedTotal)}
                  <IconChevron open={departmentsOpen} small />
                </span>
              </button>
              {departmentsOpen && (
                <>
                  {/* Order: Operations, Sales, Finance, Marketing, Calendars (2026-11-03; Marketing added 2026-12-08, per Chad). */}
                  {(visibleOperations.length > 0 || showPosTree) && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          toggleOperations();
                          dismissNew("section:operations");
                        }}
                        className={parentClass(operationsExpanded)}
                      >
                        <IconLayers />
                        Operations
                        {parentRight(sectionShowsNew("section:operations", operationsDescendantIds), operationsExpanded)}
                      </button>
                      {operationsExpanded && (
                        <div className="fcb-nav-sub-group">
                          {opsBeforeLabels.map((link) => (
                            <Link
                              key={link.href}
                              href={link.href}
                              className={linkClass(link.href)}
                              onClick={() => dismissNew(link.href)}
                            >
                              {link.label}
                              {showsNew(link.href) && <NewBadge />}
                            </Link>
                          ))}

                          {/* Labels — a sub-category of Operations (moved
                              from POS 2026-09-05, per Chad), gated by the
                              'pos_labels' section. */}
                          {showPosTree && (
                            <div className="flex flex-col">
                              <button
                                type="button"
                                onClick={() => {
                                  togglePosTree("pos-labels");
                                  dismissNew("section:pos-labels");
                                }}
                                className="fcb-nav-sub is-parent"
                              >
                                Labels
                                {parentRight(
                                  sectionShowsNew("section:pos-labels", labelsDescendantIds()),
                                  !!posTreeExpanded["pos-labels"],
                                )}
                              </button>
                              {posTreeExpanded["pos-labels"] && (
                                <div className="fcb-nav-sub-group">{brandTree(POS_LABEL_BRANDS)}</div>
                              )}
                            </div>
                          )}

                          {opsAfterLabels.map((link) => (
                            <Link
                              key={link.href}
                              href={link.href}
                              className={linkClass(link.href)}
                              onClick={() => dismissNew(link.href)}
                            >
                              {link.label}
                              {showsNew(link.href) && <NewBadge />}
                            </Link>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  {showSalesSection && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          toggleSales();
                          dismissNew("section:sales");
                        }}
                        className={parentClass(salesExpanded)}
                      >
                        <IconCart />
                        Sales
                        {parentRight(
                          sectionShowsNew("section:sales", salesDescendantIds),
                          salesExpanded,
                          !salesExpanded && headerTotal(distRepliesTotal),
                        )}
                      </button>
                      {salesExpanded && (
                        <div className="fcb-nav-sub-group">
                          {/* Distributors first in Sales (2026-11-03, per Chad). */}
                          {/* Distributors, POS and UPC's — sub-categories of Sales
                              (2026-10-28, per Chad: "move distributors, into the
                              sales section as a sub category … POS … UPC's").
                              Same pages, addresses and access as before; each
                              distributor page is still its own checkbox. */}
                          {visibleDistributors.length > 0 && (
                            <div className="flex flex-col">
                              <button
                                type="button"
                                onClick={() => {
                                  togglePosTree("distributors");
                                  dismissNew("section:distributors");
                                }}
                                className="fcb-nav-sub is-parent"
                              >
                                Distributors
                                {!posTreeExpanded["distributors"] && replyBadge(distRepliesTotal)}
                                {parentRight(
                                  sectionShowsNew("section:distributors", visibleDistributors.map((link) => link.href)),
                                  !!posTreeExpanded["distributors"],
                                )}
                              </button>
                              {posTreeExpanded["distributors"] && (
                                <div className="fcb-nav-sub-group">
                                  {visibleDistributors.map((link) => (
                                    <Link
                                      key={link.href}
                                      href={link.href}
                                      className={linkClass(link.href)}
                                      onClick={() => dismissNew(link.href)}
                                    >
                                      {link.label}
                                      {showsNew(link.href) && <NewBadge />}
                                      {replyBadge(distReplyCount(link.label))}
                                    </Link>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {visibleSales.map((link) => (
                            <Link
                              key={link.href}
                              href={link.href}
                              className={linkClass(link.href)}
                              onClick={() => dismissNew(link.href)}
                            >
                              {link.label}
                              {showsNew(link.href) && <NewBadge />}
                            </Link>
                          ))}

                          {visiblePos.length > 0 && (
                            <div className="flex flex-col">
                              <button
                                type="button"
                                onClick={() => {
                                  togglePosTree("pos");
                                  dismissNew("section:pos");
                                }}
                                className="fcb-nav-sub is-parent"
                              >
                                POS
                                {parentRight(
                                  sectionShowsNew("section:pos", visiblePos.map((link) => link.href)),
                                  !!posTreeExpanded["pos"],
                                )}
                              </button>
                              {posTreeExpanded["pos"] && (
                                <div className="fcb-nav-sub-group">
                                  {visiblePos.map((link) => (
                                    <Link
                                      key={link.href}
                                      href={link.href}
                                      className={linkClass(link.href)}
                                      onClick={() => dismissNew(link.href)}
                                    >
                                      {link.label}
                                      {showsNew(link.href) && <NewBadge />}
                                    </Link>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {/* UPC's — brand -> size tree set up exactly like
                              Labels (2026-09-05, per Chad). Moved from
                              Operations into Sales 2026-10-28, per Chad. */}
                          {showUpcTree && (
                            <div className="flex flex-col">
                              <button
                                type="button"
                                onClick={() => {
                                  togglePosTree("upcs");
                                  dismissNew("section:upcs");
                                  dismissNew(UPC_BARCODES_NEW_ID);
                                }}
                                className="fcb-nav-sub is-parent"
                              >
                                UPC&apos;s
                                {parentRight(
                                  sectionShowsNew("section:upcs", [UPC_BARCODES_NEW_ID, ...upcDescendantIds()]),
                                  !!posTreeExpanded["upcs"],
                                )}
                              </button>
                              {posTreeExpanded["upcs"] && <div className="fcb-nav-sub-group">{brandTree(UPC_BRANDS)}</div>}
                            </div>
                          )}

                          {/* VIP Item Codes — right below UPC's, one page per
                              brand (2026-11-06, per Chad). */}
                          {visibleVipCodes.length > 0 && (
                            <div className="flex flex-col">
                              <button
                                type="button"
                                onClick={() => {
                                  togglePosTree("vip-codes");
                                  dismissNew("section:vip-codes");
                                }}
                                className="fcb-nav-sub is-parent"
                              >
                                VIP Item Codes
                                {parentRight(
                                  sectionShowsNew("section:vip-codes", visibleVipCodes.map((link) => link.href)),
                                  !!posTreeExpanded["vip-codes"],
                                )}
                              </button>
                              {posTreeExpanded["vip-codes"] && (
                                <div className="fcb-nav-sub-group">
                                  {visibleVipCodes.map((link) => (
                                    <Link
                                      key={link.href}
                                      href={link.href}
                                      className={linkClass(link.href)}
                                      onClick={() => dismissNew(link.href)}
                                    >
                                      {link.label}
                                      {showsNew(link.href) && <NewBadge />}
                                    </Link>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                        </div>
                      )}
                    </>
                  )}

                  {visibleFinance.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          toggleFinance();
                          dismissNew("section:finance");
                        }}
                        className={parentClass(financeExpanded)}
                      >
                        <IconChart />
                        Finance
                        {parentRight(
                          sectionShowsNew("section:finance", visibleFinance.map((link) => link.href)),
                          financeExpanded,
                        )}
                      </button>
                      {financeExpanded && (
                        <div className="fcb-nav-sub-group">
                          {visibleFinance.map((link) => (
                            <Link
                              key={link.href}
                              href={link.href}
                              className={linkClass(link.href)}
                              onClick={() => dismissNew(link.href)}
                            >
                              {link.label}
                              {showsNew(link.href) && <NewBadge />}
                            </Link>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  {/* Marketing (2026-12-08, per Chad) — Twilio + Email Studio,
                      moved here from Admin. Right before Calendars. */}
                  {showMarketing && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          toggleMarketing();
                          dismissNew("section:marketing");
                        }}
                        className={parentClass(marketingExpanded)}
                      >
                        <IconMegaphone />
                        Marketing
                        <span className="ml-auto flex items-center gap-2">
                          {!marketingExpanded && showStudioReplies && replyBadge(replyCounts.total)}
                          {sectionShowsNew("section:marketing", marketingDescendantIds) && <NewBadge inline />}
                          <IconChevron open={marketingExpanded} />
                        </span>
                      </button>
                      {marketingExpanded && (
                        <div className="fcb-nav-sub-group">
                          {visibleTwilio.length > 0 && (
                            <div className="flex flex-col">
                              <button
                                type="button"
                                onClick={() => {
                                  toggleTwilio();
                                  dismissNew("section:twilio");
                                }}
                                className="fcb-nav-sub is-parent"
                              >
                                Twilio
                                {parentRight(
                                  sectionShowsNew("section:twilio", visibleTwilio.map((link) => link.href)),
                                  twilioExpanded,
                                )}
                              </button>
                              {twilioExpanded && (
                                <div className="fcb-nav-sub-group">
                                  {visibleTwilio.map((link) => (
                                    <Link
                                      key={link.href}
                                      href={link.href}
                                      className={linkClass(link.href)}
                                      onClick={() => dismissNew(link.href)}
                                    >
                                      {link.label}
                                      {showsNew(link.href) && <NewBadge />}
                                    </Link>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                          {visibleMarketing.map((link) => (
                            <Link
                              key={link.href}
                              href={link.href}
                              className={linkClass(link.href)}
                              onClick={() => dismissNew(link.href)}
                            >
                              {link.label}
                              {showsNew(link.href) && <NewBadge />}
                              {link.href === "/admin/email" && showStudioReplies && replyBadge(replyCounts.total)}
                            </Link>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  {visibleCalendars.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          toggleCalendars();
                          dismissNew("section:calendars");
                        }}
                        className={parentClass(calendarsExpanded)}
                      >
                        <IconCalendar />
                        Calendars
                        {parentRight(
                          sectionShowsNew("section:calendars", visibleCalendars.map((link) => link.href)),
                          calendarsExpanded,
                        )}
                      </button>
                      {calendarsExpanded && (
                        <div className="fcb-nav-sub-group">
                          {visibleCalendars.map((link) => (
                            <Link
                              key={link.href}
                              href={link.href}
                              className={linkClass(link.href)}
                              onClick={() => dismissNew(link.href)}
                            >
                              {link.label}
                              {showsNew(link.href) && <NewBadge />}
                            </Link>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {/* Analytics — added 2026-12-09, per Chad: "a new main category on
              the left called Analytics, it will go after departments, it will
              replace the data sub category". Margin Analysis, Cost Per Case and
              Contribution Margin (DATA_LINKS) — same pages and access as before. */}
          {(visibleData.length > 0 || visibleBatchYield.length > 0) && (
            <div className="flex flex-col gap-1.5">
              <button type="button" onClick={() => setAnalyticsOpen((v) => !v)} className="fcb-nav-label">
                <span>Analytics</span>
                <IconChevron open={analyticsOpen} small />
              </button>
              {analyticsOpen &&
                visibleData.map((link) =>
                  link.href === MARGIN_HREF && visibleMarginSubs.length > 0 ? (
                    // Margin Analysis folder (2026-12-10, per Chad): the Margin
                    // Analysis page + Proposed Price Changes underneath it.
                    <div key={link.href} className="flex flex-col">
                      <button
                        type="button"
                        onClick={() => setMarginOpen((v) => !v)}
                        className={parentClass(marginOpen)}
                      >
                        <IconChart />
                        {link.label}
                        {parentRight(
                          sectionShowsNew("section:margin-analysis", [
                            link.href,
                            ...visibleMarginSubs.map((sub) => sub.href),
                          ]),
                          marginOpen,
                        )}
                      </button>
                      {marginOpen && (
                        <div className="fcb-nav-sub-group">
                          {[link, ...visibleMarginSubs].map((sub) => (
                            <Link
                              key={sub.href}
                              href={sub.href}
                              className={linkClass(sub.href)}
                              onClick={() => dismissNew(sub.href)}
                            >
                              {sub.label}
                              {showsNew(sub.href) && <NewBadge />}
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <Link
                      key={link.href}
                      href={link.href}
                      className={topLinkClass(link.href)}
                      onClick={() => dismissNew(link.href)}
                    >
                      <IconChart />
                      {link.label}
                      {showsNew(link.href) && <NewBadge />}
                    </Link>
                  ),
                )}
              {/* Batch Yield Data (2026-12-09, per Chad) — one page per year, newest first. */}
              {analyticsOpen && visibleBatchYield.length > 0 && (
                <div className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => {
                      setBatchYieldOpen((v) => !v);
                      dismissNew("section:batch-yield");
                    }}
                    className={parentClass(batchYieldOpen)}
                  >
                    <IconChart />
                    Batch Yield Data
                    {parentRight(
                      !!batchYieldNewHref ||
                        sectionShowsNew("section:batch-yield", visibleBatchYield.map((link) => link.href)),
                      batchYieldOpen,
                    )}
                  </button>
                  {batchYieldOpen && (
                    <div className="fcb-nav-sub-group">
                      {visibleBatchYield.map((link) => (
                        <Link
                          key={link.href}
                          href={link.href}
                          className={linkClass(link.href)}
                          onClick={() => dismissNew(link.href)}
                        >
                          {link.label}
                          {(showsNew(link.href) || batchYieldNewHref === link.href) && <NewBadge />}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Admin — added 2026-10-03, per Chad (Users, Audit Log, Ekos
              Sync). The section label is its open/close switch. */}
          {visibleAdmin.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => {
                  toggleAdmin();
                  dismissNew("section:admin");
                }}
                className="fcb-nav-label"
              >
                <span>Admin</span>
                <span className="flex items-center gap-2">
                  {sectionShowsNew("section:admin", visibleAdmin.map((link) => link.href)) && <NewBadge inline />}
                  <IconChevron open={adminExpanded} small />
                </span>
              </button>
              {adminExpanded &&
                adminRows.map((row) => (
                  <Link
                    key={row.href}
                    href={row.href}
                    className={topLinkClass(row.href)}
                    onClick={() => dismissNew(row.href)}
                  >
                    <AdminIcon href={row.href} />
                    {row.label}
                    {showsNew(row.href) && <NewBadge />}
                  </Link>
                ))}
            </div>
          )}

          {nothingVisible && (
            <p className="px-3 text-xs leading-relaxed text-neutral-600">
              No sections granted yet — ask an admin to give you access from Users.
            </p>
          )}
        </nav>

        {canSeeEkos && ekosStatus && (
          <Link
            href="/admin/ekos-sync"
            className="mt-auto flex flex-col gap-1.5 rounded-[18px] border p-3.5"
            style={{
              background:
                "linear-gradient(160deg, color-mix(in srgb, var(--fcb-accent) 16%, transparent), color-mix(in srgb, var(--fcb-accent) 3%, transparent))",
              borderColor: "color-mix(in srgb, var(--fcb-accent) 22%, transparent)",
            }}
          >
            <span className="flex items-center gap-2 text-[13px] font-semibold text-neutral-100">
              <span
                className="h-2 w-2 rounded-full"
                style={{ background: ekosStatus.color, boxShadow: `0 0 10px ${ekosStatus.color}` }}
              />
              {ekosStatus.title}
            </span>
            <span className="text-xs leading-snug text-neutral-400">{ekosStatus.detail}</span>
          </Link>
        )}
      </div>
    </div>
  );
}

// --- Sidebar icons (thin line icons, facelift 2026-10-03) -------------------

function NavIcon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="fcb-nav-icon shrink-0"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
function IconHome() {
  return (
    <NavIcon>
      <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
    </NavIcon>
  );
}
function IconTank() {
  return (
    <NavIcon>
      <path d="M8 3h8M7 6a5 3 0 0 1 10 0v8l-5 5-5-5z" />
      <path d="M8.5 21v-2.5M15.5 21v-2.5" />
    </NavIcon>
  );
}
function IconSparkle() {
  return (
    <NavIcon>
      <path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4z" />
      <path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
    </NavIcon>
  );
}
function IconCheck() {
  return (
    <NavIcon>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M8.5 12l2.5 2.5 4.5-5" />
    </NavIcon>
  );
}
function IconPin() {
  return (
    <NavIcon>
      <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
      <circle cx="12" cy="10" r="2.4" />
    </NavIcon>
  );
}
function IconChart() {
  return (
    <NavIcon>
      <path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-6" />
    </NavIcon>
  );
}
function IconLayers() {
  return (
    <NavIcon>
      <path d="M3 7l9-4 9 4-9 4z" />
      <path d="M3 12l9 4 9-4M3 17l9 4 9-4" />
    </NavIcon>
  );
}
function IconCart() {
  return (
    <NavIcon>
      <path d="M3 3h2l2.4 12.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 7H6" />
      <circle cx="9" cy="20" r="1.3" />
      <circle cx="17" cy="20" r="1.3" />
    </NavIcon>
  );
}

function IconCalendar() {
  return (
    <NavIcon>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </NavIcon>
  );
}
// Marketing (2026-12-08) — a megaphone.
function IconMegaphone() {
  return (
    <NavIcon>
      <path d="M3 10v4a1 1 0 0 0 1 1h2l5 4V5L6 9H4a1 1 0 0 0-1 1z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
    </NavIcon>
  );
}

function AdminIcon({ href }: { href: string }) {
  if (href.startsWith("/admin/users")) {
    return (
      <NavIcon>
        <circle cx="9" cy="8" r="3.5" />
        <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6" />
      </NavIcon>
    );
  }
  if (href.startsWith("/admin/email")) {
    return (
      <NavIcon>
        <rect x="3" y="5" width="18" height="14" rx="2.5" />
        <path d="M3.5 7l8.5 6 8.5-6" />
      </NavIcon>
    );
  }
  if (href.startsWith("/admin/age-check")) {
    return (
      <NavIcon>
        <path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z" />
        <path d="M9 12.5l2 2 4-4.5" />
      </NavIcon>
    );
  }
  if (href.startsWith("/admin/ekos-sync")) {
    return (
      <NavIcon>
        <path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3" />
        <path d="M18 3v4h-4M6 21v-4h4" />
      </NavIcon>
    );
  }
  return (
    <NavIcon>
      <path d="M7 3h7l5 5v13H7z" />
      <path d="M14 3v5h5M10 13h6M10 17h6" />
    </NavIcon>
  );
}
function IconChevron({ open, small = false }: { open: boolean; small?: boolean }) {
  return (
    <svg
      width={small ? 12 : 13}
      height={small ? 12 : 13}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      className={`shrink-0 text-neutral-500 transition-transform ${open ? "" : "-rotate-90"}`}
      aria-hidden="true"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}
function IconChevrons({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d={dir === "left" ? "M11 17l-5-5 5-5M18 17l-5-5 5-5" : "M13 17l5-5-5-5M6 17l5-5-5-5"} />
    </svg>
  );
}
