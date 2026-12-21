import type { SupabaseClient } from "@supabase/supabase-js";
import type { Role } from "@/lib/types/db";
import { DISTRIBUTOR_PAGES, type DistributorSectionKey } from "@/lib/distributorPages";
import { VIP_CODE_BRANDS, type VipCodesSectionKey } from "@/lib/vipItemCodes";

// Single source of truth for the per-user, per-section access system that
// replaces the old binary admin/basic split for anything that used to be
// "admin-only, full stop." Keep this list in sync with
// sql/user_section_access.sql's comment block — the section_key values here
// are exactly the strings stored in that table.
//
// Checking a section grants routine, everyday use of that page. It does
// NOT hand over the handful of structural/destructive actions that already
// sit apart from "can you see this page" today (adding/deleting
// distributors, products, dividers, or custom packaging/label items;
// starting or closing a week; undoing an audit log entry) — those stay
// hard admin-only regardless of any section grant, unchanged from how the
// app already works.
export type SectionKey =
  | "cashflow_dashboard"
  | "distributor_data"
  | "purchase_orders"
  | "inventory_allocation"
  | "distributor_inventory"
  | "build_orders"
  | "distributor_pricing"
  | "weeks"
  | "upcs"
  | "batch_ingredients"
  // Ingredient Inventory (2026-12-21) — Operations → Ingredient Inventory.
  | "ingredient_inventory"
  | "audit_log"
  | "price_list"
  | "margin_analysis"
  // Batch Yield Data (2026-12-09) — Analytics → Batch Yield Data → <year>.
  | "batch_yield"
  | "cost_per_case"
  | "contribution_margin"
  | "events_calendar"
  | "pos_labels"
  | "tasks"
  | "chain_authorizations"
  | "chain_mandates"
  | "accounts"
  | "football_pos"
  | "sales_sheets"
  // Black History Month POS (2026-11-17) — Sales → POS, like Football POS.
  | "bhm_pos"
  | "tanks"
  | "brew_planner"
  | "sales_dashboard"
  | "chains_dashboard"
  // Beer Finder (2026-11-04) — the "find our beer" map + its Control tab.
  | "beer_finder"
  // Twilio (2026-10-29) — texting accounts: setup/compliance + text sign-ups.
  | "twilio"
  // Email Studio (2026-10-29) — Eddie's email designer + Creative Library.
  | "email_studio"
  // Age Check (2026-10-30) — the 21+ birth-date check on FCB's websites
  // (fcbbrands.com, fullcirclebrewing.com): edit its look and wording.
  | "age_check"
  // Users and Ekos Sync pages (2026-10-29) — before this they had no key
  // (any admin, either tier, always had them). Now grantable, like the rest
  // of Admin — see ADMIN_PAGE_SECTIONS below.
  | "admin_users"
  | "ekos_sync"
  // Distributors (2026-10-22) — one key per distributor page, from
  // lib/distributorPages.ts (dist_matagrano, dist_guardian, …).
  | DistributorSectionKey
  // VIP Item Codes (2026-11-06) — one key per brand page, from
  // lib/vipItemCodes.ts (vip_codes_fcb, vip_codes_speakeasy, vip_codes_sonoma_cider).
  | VipCodesSectionKey;

// Ernie AI is deliberately its own grantable section, separate from every
// page section above — an admin may want someone to have, say, Purchase
// Orders access without Ernie, or vice versa.
export const ERNIE_SECTION = "ernie_ai" as const;
export type ErnieSectionKey = typeof ERNIE_SECTION;

export type AnySectionKey = SectionKey | ErnieSectionKey;

export interface SectionInfo {
  key: SectionKey;
  label: string;
}

// Users > Edit toggle categories (Ernie AI is a fifth toggle handled
// separately below — it doesn't belong to any group of pages).
//
// SINGLE SOURCE OF TRUTH: this is the only place that decides which
// individual pages live under which Users > Edit toggle — GROUP_KEYS,
// GROUP_LABEL, GROUP_SECTIONS, ALL_SECTION_KEYS, and SECTION_LABEL below
// are all derived from this one array, on purpose, after an earlier
// version kept a separate parallel list for the toggles and it drifted
// out of sync with this one (that's the "Other" mix-up Chad caught —
// Events Calendar and POS Labels had been lumped into one category here
// that didn't match the real app sections).
//
// Per Chad: "it also needs to add new sections to it when we add new
// sections, because i have many more sections for us to eventually add."
// Going forward: to add a brand-new PAGE to an EXISTING category — say
// another Operations report — add one SectionKey to that group's `items`
// below (plus the SectionKey union above, its RLS policy in sql/, and its
// Sidebar link); its Users > Edit toggle automatically covers it, no
// other list in this file needs to change. To add a whole NEW
// category/toggle, add a new literal to the GroupKey union just below
// AND a new `{ key, label, items }` entry here — those are the only two
// edits a new top-level category needs.
//
// Order here is also the display order in the Users > Edit checklist.
export type GroupKey =
  | "finance"
  | "operations"
  | "sales"
  | "vip_item_codes"
  | "events_calendar"
  | "pos_labels"
  | "tanks"
  | "brew_planner"
  | "sales_dashboard"
  | "chains_dashboard"
  | "distributors"
  | "tasks"
  | "beer_finder"
  | "admin";

export const SECTION_GROUPS: { key: GroupKey; label: string; items: SectionInfo[] }[] = [
  {
    // New top-level category, added 2026-09-09 per Chad — sits above
    // Operations. Distributor Data (added same day) holds each
    // distributor's payment terms and any other distributor-level finance
    // data that comes up later — Chad's call that this kind of setting
    // belongs in Finance, not Operations or Sales.
    key: "finance",
    label: "Finance",
    items: [
      { key: "cashflow_dashboard", label: "Cash Flow Dashboard" },
      { key: "distributor_data", label: "Distributor Data" },
    ],
  },
  {
    key: "operations",
    label: "Operations",
    items: [
      { key: "purchase_orders", label: "Purchase Orders" },
      { key: "inventory_allocation", label: "Inventory & Allocation" },
      { key: "distributor_inventory", label: "Distributor Inventory" },
      { key: "build_orders", label: "Build Orders" },
      { key: "distributor_pricing", label: "Distributor Pricing" },
      { key: "weeks", label: "Weeks" },
      // Moved here from the "POS" category, just below Weeks — per Chad,
      // 2026-09-05: "Labels needs to be a sub category of Operations...
      // remove it from POS." The underlying SectionKey value is still
      // "pos_labels" (unchanged in the database/RLS/Sidebar), only which
      // top-level Users > Edit toggle grants it has changed — checking
      // Operations now also grants this page.
      { key: "pos_labels", label: "Labels" },
      // Added 2026-09-05, just above where Audit Log used to sit — per
      // Chad, right before he asked to move Audit Log out of Operations
      // entirely (see the new "audit_log" group below).
      { key: "upcs", label: "UPC's" },
      // Batch Ingredients — new standalone page added 2026-09-16, per
      // Chad: a sub-category of Operations, positioned right below UPC's.
      // Full CRUD on each brand's recipe (previously only a read-only tab
      // on Sales > Cost Per Case, which stays in place unchanged).
      { key: "batch_ingredients", label: "Batch Ingredients" },
      // Ingredient Inventory — added 2026-12-21, per Chad: grain, hops and
      // yeast on hand from Ekos + What We Can Brew. Below Batch Ingredients.
      { key: "ingredient_inventory", label: "Ingredient Inventory" },
    ],
  },
  {
    key: "sales",
    label: "Sales",
    items: [
      { key: "price_list", label: "Price List" },
      { key: "margin_analysis", label: "Margin Analysis" },
      { key: "batch_yield", label: "Batch Yield Data" },
      { key: "cost_per_case", label: "Cost Per Case" },
      { key: "contribution_margin", label: "Contribution Margin" },
      // Added 2026-09-05, per Chad — imported from a chain
      // authorizations/mandates spreadsheet. Not their own Users > Edit
      // toggle, they just ride along with Sales, same as every other
      // item in this group.
      { key: "chain_authorizations", label: "Chain Authorizations" },
      { key: "chain_mandates", label: "Chain Mandates" },
      // Accounts — added 2026-10-07, per Chad + Art (sales system Feature 1:
      // every account, its stage, rep, purchase history and contacts). Rides
      // along with Sales access like the chain pages. RLS:
      // has_section(auth.uid(), 'accounts') in sql/sales_accounts.sql.
      { key: "accounts", label: "Accounts" },
    ],
  },
  {
    // VIP Item Codes (Sales → VIP Item Codes, below UPC's) — added
    // 2026-11-06 per Chad: one page per brand (Full Circle, Speakeasy,
    // Sonoma Cider), each its own checkbox like Distributors. RLS:
    // has_section(auth.uid(), <brand's key>) in sql/vip_item_codes.sql.
    key: "vip_item_codes",
    label: "VIP Item Codes",
    items: VIP_CODE_BRANDS.map((b) => ({ key: b.section, label: b.name })),
  },
  {
    key: "events_calendar",
    // Category label shown in Users > Edit access — changed 2026-09-05
    // per Chad: "change the category from Events Calendar to Calendar in
    // the users section." Note the underlying key/SectionKey value stays
    // "events_calendar" (renaming that would mean a data migration across
    // user_section_access) — only the displayed label changed, and now
    // covers Events Calendar, Chain Calendar, and Social Media Calendar
    // together anyway, so "Calendar" reads better than the old
    // Events-Calendar-specific name.
    label: "Calendar",
    items: [{ key: "events_calendar", label: "Calendar" }],
  },
  {
    key: "pos_labels",
    // Was left empty per Chad, 2026-09-05: "remove it from POS and leave
    // POS empty for now" — Labels had moved to Operations. Now has its
    // first real item: Football POS (2026-09-05), a flat file library of
    // football-season point-of-sale art (posters, table tents, stickers,
    // distributor strips), set up just like POS > Labels' file cards
    // (preview + download) but with no brand/size nesting — it's one
    // shared pool, not per-brand artwork.
    label: "POS",
    // Sales Sheets added 2026-11-10, per Chad (FCB / Speakeasy / Sonoma Cider).
    items: [
      { key: "football_pos", label: "Football POS" },
      { key: "sales_sheets", label: "Sales Sheets" },
      // Black History Month added 2026-11-17, per Chad (same as Football POS).
      { key: "bhm_pos", label: "Black History Month" },
    ],
  },
  {
    // Tanks (3D tank view under MAIN) — its own Users > Edit toggle, added
    // 2026-10-03 per Chad: "who has access to Tank? It needs to be gated as
    // well." Before this it was admins-only with no checkbox. No SQL needed:
    // user_section_access has no list of allowed keys, and Tanks has no
    // table of its own yet (when the Ekos tank sync adds one, its RLS policy
    // should use has_section(auth.uid(), 'tanks')).
    key: "tanks",
    label: "Tanks",
    items: [{ key: "tanks", label: "Tanks" }],
  },
  {
    // Brew Planner (under MAIN, below Tanks, above Distributors) — its own
    // Users > Edit toggle, added 2026-10-23 per Chad. EXPERIMENTAL. Read-only
    // page; reads its data on the server after the access check, so no
    // table / RLS of its own (lib/brewPlanner.ts).
    key: "brew_planner",
    label: "Brew Planner",
    items: [{ key: "brew_planner", label: "Brew Planner" }],
  },
  {
    // Sales Dashboard (under MAIN, below Tanks) — its own Users > Edit toggle,
    // added 2026-10-08 per Chad: gap report by chain / distributor, chain
    // setup, and turning accounts off / back on. Admins always have it. RLS
    // and report functions: has_section(..., 'sales_dashboard') in
    // sql/sales_dashboard.sql.
    key: "sales_dashboard",
    label: "Sales Dashboard",
    items: [{ key: "sales_dashboard", label: "Sales Dashboard" }],
  },
  {
    // Chains Dashboard (under MAIN, below Sales Dashboard) — its own Users >
    // Edit toggle, added 2026-12-04 per Chad: "i need the ability to give
    // access to the dashboards to members if i want ... specificalaly chains
    // dashboard". Was tied to Sales Dashboard until then; everyone who had
    // Sales Dashboard was given it once (sql/chains_dashboard_access.sql).
    // Admins always have it. The data it reads also accepts this key.
    key: "chains_dashboard",
    label: "Chains Dashboard",
    items: [{ key: "chains_dashboard", label: "Chains Dashboard" }],
  },
  {
    // Distributors (Departments → Distributors) — one dashboard page per
    // distributor, added 2026-10-22 per Chad (replaces the 10/21 My
    // Territory page). Unlike every other category, each page here has its
    // own checkbox in Users > Edit access — Chad: "steve has access to the
    // distributors button, but only sees the sub category of Matagrano. I
    // need to be able to edit that access." Checking the category itself
    // still grants all of them. Report functions check sales_can_see() in
    // sql/distributors.sql.
    key: "distributors",
    label: "Distributors",
    items: DISTRIBUTOR_PAGES.map((d) => ({ key: d.section, label: d.name })),
  },
  {
    key: "tasks",
    label: "Tasks",
    items: [{ key: "tasks", label: "Tasks" }],
  },
  {
    // Beer Finder (Main, below Tasks) — added 2026-11-04 per Chad: the
    // "find our beer" map (internal, with sales detail) and the Control tab
    // that decides what the public website finder shows. Admins always have
    // it. RLS + functions: has_section(..., 'beer_finder') in
    // sql/beer_finder.sql.
    key: "beer_finder",
    label: "Beer Finder",
    items: [{ key: "beer_finder", label: "Beer Finder" }],
  },
  {
    // Admin — one category for every page in the sidebar's Admin section,
    // each page its own checkbox (like Distributors). Per Chad, 2026-10-29:
    // "managers should not see anything in admin period, only admins, or if
    // an admin grants them access to that section." So every page here is
    // on ADMIN_RESTRICTED_SECTIONS: only an Administrator has them
    // automatically and only an Administrator can grant them (Users >
    // Edit). Replaces the separate Audit Log / Twilio / Email Studio
    // toggles — the underlying section keys (and everyone's existing
    // grants) are unchanged.
    //   Users and Ekos Sync can only go to a Manager (their pages write to
    //   admin-only tables); Audit Log, Twilio and Email Studio can go to
    //   anyone — Email Studio is how Eddie gets in with nothing else.
    //   Age Check (2026-10-30) can go to anyone too.
    // RLS: has_section(...) in sql/admin_section_access.sql plus each
    // feature's own SQL (audit, twilio_sms, email_studio).
    key: "admin",
    label: "Admin",
    items: [
      { key: "admin_users", label: "Users" },
      { key: "audit_log", label: "Audit Log" },
      { key: "twilio", label: "Twilio" },
      { key: "email_studio", label: "Email Studio" },
      { key: "age_check", label: "Age Check" },
      { key: "ekos_sync", label: "Ekos Sync" },
    ],
  },
];

// Sections that a plain admin (Manager tier — role='admin', is_super_admin
// false) does NOT get automatically, unlike every other section — only an
// Administrator (role='admin' AND is_super_admin) always has these; a
// Manager needs the matching row in user_section_access same as an
// Employee would. Added 2026-09-09, per Chad: "just because you are an
// admin, doesnt mean you get access [to Finance]... We dont want all our
// admins to see it." Keep this in sync with has_section()'s restricted-key
// list in sql/is_super_admin.sql.
//
// 2026-10-29, per Chad: every Admin page joined this list ("managers should
// not see anything in admin period, only admins, or if an admin grants them
// access to that section").
export const ADMIN_PAGE_SECTIONS: SectionKey[] = ["admin_users", "audit_log", "twilio", "email_studio", "age_check", "ekos_sync"];
// Admin pages that can only be granted to a Manager, never an Employee —
// their pages write to tables only admins (either tier) can change.
export const MANAGER_ONLY_ADMIN_SECTIONS: SectionKey[] = ["admin_users", "ekos_sync"];
export const ADMIN_RESTRICTED_SECTIONS: AnySectionKey[] = [
  "cashflow_dashboard",
  "distributor_data",
  ...ADMIN_PAGE_SECTIONS,
];

// Categories whose pages can be granted one by one in Users > Edit access
// (every other category is all-or-nothing).
export const PER_PAGE_GROUPS: GroupKey[] = ["distributors", "vip_item_codes", "admin"];

export const GROUP_KEYS: GroupKey[] = SECTION_GROUPS.map((g) => g.key);

export const GROUP_LABEL: Record<GroupKey, string> = Object.fromEntries(
  SECTION_GROUPS.map((g) => [g.key, g.label]),
) as Record<GroupKey, string>;

export const GROUP_SECTIONS: Record<GroupKey, SectionKey[]> = Object.fromEntries(
  SECTION_GROUPS.map((g) => [g.key, g.items.map((i) => i.key)]),
) as Record<GroupKey, SectionKey[]>;

export const ALL_SECTION_KEYS: SectionKey[] = SECTION_GROUPS.flatMap((g) =>
  g.items.map((i) => i.key),
);

export const SECTION_LABEL: Record<SectionKey, string> = Object.fromEntries(
  SECTION_GROUPS.flatMap((g) => g.items.map((i) => [i.key, i.label] as const)),
) as Record<SectionKey, string>;

// True if this person can use the given section — an Administrator
// (role='admin' AND isSuperAdmin) always can; a Manager (role='admin',
// isSuperAdmin false/omitted) can too, UNLESS the section is on
// ADMIN_RESTRICTED_SECTIONS (today just Finance's cashflow_dashboard), in
// which case a Manager needs the matching row same as an Employee would.
// isSuperAdmin defaults to false — every pre-existing call site (written
// before the Administrator/Manager/Employee tiering existed) that only
// ever passed 3 args keeps behaving exactly as before for every ordinary
// section; only a restricted section's check actually changes.
// Sections switched off site-wide for now (2026-12-08, per Chad: "lets also
// remove the task manager from the website for now, we may bring it back at a
// later date"). A hidden section reads as "no access" for EVERYONE, admins
// included — so its sidebar link, its page, Ernie's tools for it and his page
// list all go away from this one switch. Nothing is deleted: the data, the
// code and everyone's access rows (user_section_access) stay as they are, and
// the Users screen keeps them untouched. To bring Tasks back, empty this list.
// (The task due-date reminder emails check this list too.)
export const HIDDEN_SECTIONS: AnySectionKey[] = ["tasks"];

export function hasSection(
  role: Role | undefined,
  sections: AnySectionKey[] | undefined,
  key: AnySectionKey,
  isSuperAdmin = false,
): boolean {
  if (HIDDEN_SECTIONS.includes(key)) return false;
  if (role === "admin") {
    if (ADMIN_RESTRICTED_SECTIONS.includes(key) && !isSuperAdmin) {
      return !!sections?.includes(key);
    }
    return true;
  }
  return !!sections?.includes(key);
}

// True if this person can use ANY of the given sections — for the handful
// of pages/tools backed by data shared across more than one section. Same
// isSuperAdmin/ADMIN_RESTRICTED_SECTIONS behavior as hasSection() above.
export function hasAnySection(
  role: Role | undefined,
  sections: AnySectionKey[] | undefined,
  keys: AnySectionKey[],
  isSuperAdmin = false,
): boolean {
  return keys.some((k) => hasSection(role, sections, k, isSuperAdmin));
}

// Users > Edit only offers whole-category toggles (see SECTION_GROUPS
// above) plus Ernie AI — checking a category grants every page underneath
// it in one shot, per Chad: "if a user is given access to a main section,
// they auto get the sub section... we don't need to also give permissions
// for sub sections." The individual SectionKey values above are unchanged
// underneath (RLS, the Sidebar, and Ernie's tool gating all still key off
// them exactly as before) — this is purely a Users-page UX simplification:
// checking "Operations" writes all 7 of its underlying section_key rows at
// once instead of asking an admin to check each page individually.
//
// True if every page under this category is granted — the checkbox state
// for a category toggle. Admins always read as true (hasSection already
// short-circuits per-page, so this stays consistent with that).
export function hasGroup(
  role: Role | undefined,
  sections: AnySectionKey[] | undefined,
  group: GroupKey,
  isSuperAdmin = false,
): boolean {
  return GROUP_SECTIONS[group].every((k) => hasSection(role, sections, k, isSuperAdmin));
}

// Fetches one user's granted section keys (Ernie included, since it's a row
// in the same table). Returns [] for an admin — admins don't need rows,
// hasSection()/hasAnySection() already short-circuit true for them.
export async function getUserSections(
  supabase: SupabaseClient,
  userId: string,
): Promise<AnySectionKey[]> {
  const { data } = await supabase
    .from("user_section_access")
    .select("section_key")
    .eq("user_id", userId);

  return (data ?? []).map((row) => row.section_key as AnySectionKey);
}
