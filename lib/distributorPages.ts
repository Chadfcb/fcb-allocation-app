// Distributors (Departments → Distributors), added 2026-10-22, per Chad:
// one dashboard page per distributor (Matagrano first, for Steve), each
// gated on its own in Admin → Users → Edit access — "steve has access to the
// distributors button, but only sees the sub category of Matagrano." Replaces
// the 10/21 My Territory page. Plan: claude/rep-dashboard-plan.md.
//
// The section key for each page is "dist_" + the name in lower case with
// spaces as underscores (Valley Wide → dist_valley_wide). The database
// works it out the same way (dist_section() in sql/distributors.sql), so a
// page added here needs no SQL change for its access rule.
//
// Order = Chad's order, also the Sidebar and Users > Edit order.

export const DISTRIBUTOR_PAGES = [
  { slug: "matagrano", name: "Matagrano", section: "dist_matagrano" },
  { slug: "guardian", name: "Guardian", section: "dist_guardian" },
  { slug: "valley-wide", name: "Valley Wide", section: "dist_valley_wide" },
  { slug: "mussetter", name: "Mussetter", section: "dist_mussetter" },
  { slug: "markstein", name: "Markstein", section: "dist_markstein" },
  { slug: "superior", name: "Superior", section: "dist_superior" },
  { slug: "saccani", name: "Saccani", section: "dist_saccani" },
  { slug: "coast", name: "Coast", section: "dist_coast" },
  // The Localist (2026-11-09, per Chad) — a delivery service FCB self-distributes
  // through, set up as a distributor. No LilyPad/VIP accounts yet.
  { slug: "the-localist", name: "The Localist", section: "dist_the_localist" },
] as const;

export type DistributorPage = (typeof DISTRIBUTOR_PAGES)[number];
export type DistributorSectionKey = DistributorPage["section"];

// Distributor pages with no store accounts (nothing in LilyPad/VIP), so the
// account buttons (Buying accounts, Removed accounts, Search accounts) are hidden.
export const NO_ACCOUNT_SLUGS: string[] = ["coast", "superior", "the-localist"];

export const distributorHref = (slug: string) => `/distributors/${slug}`;

export function distributorBySlug(slug: string): DistributorPage | null {
  return DISTRIBUTOR_PAGES.find((d) => d.slug === slug) ?? null;
}

// Distributors whose weekly inventory comes in a file instead of Ekos (the
// Upload inventory button). Empty since 2026-10-30: Superior now reports
// through Ekos ("Superior Products - Willows"), so its Monday VIP file upload
// was retired (Chad: "now that they are reporting inventory we no longer need
// a manual import"). Kept for Coast if it ever sends a file. Coast sends no
// inventory at all yet (Chad, 2026-10-22: "a work in progress").
export const FILE_INVENTORY_DISTRIBUTORS: string[] = [];
export const NO_INVENTORY_DISTRIBUTORS = ["Coast"];

// Distributors whose page hides check-ins (the Check-ins block and the rep's
// check-ins tile in "at a glance"). Added 2026-11-30, per Chad: Mussetter's
// rep Lance is gone, so no check-ins until a new rep is set up. To turn
// check-ins back on, take the name out of this list.
export const CHECKINS_OFF_DISTRIBUTORS: string[] = ["Mussetter"];

// Distributors whose "CEs sold by month" chart starts the month they started
// with us, with no last-year comparison (2026-11-30, per Chad: "the CE's month
// chart for mussetter needs to start when mussetter came online, its confusing
// with the comparison"). Mussetter's first LilyPad sales: September 2026.
export const SALES_START_BY_DIST: Record<string, string> = { Mussetter: "2026-09" };

// TEMPORARY (2026-12-04, per Chad — Mark presents the app to the distributors
// on 12/4; "we will add it back later tomorrow evening"): these distributor
// pages hide the Sales Sheets / Emails sent / Replies buttons, and the sidebar
// hides their red reply numbers. To put everything back, empty this list.
export const HIDE_EMAIL_SHEET_BUTTONS: string[] = ["Matagrano", "Markstein", "Mussetter"];
