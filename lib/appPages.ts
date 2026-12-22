// The app's page list — ONE list, used by both the left Sidebar and Ernie
// (added 2026-10-16, per Chad — claude/ernie-live-data-map-plan.md).
//
// Before this, the Sidebar kept these links to itself and Ernie had no list
// of pages at all, so open_app_page only worked when Ernie already knew a
// page's address. Now Ernie gets every page this person can open (see
// pagesForErnie below), straight from the same arrays the Sidebar draws —
// add a page here and it shows up in both places. No other list to update.
//
// `about` is Ernie's one-line note on what the page shows / answers. The
// Sidebar ignores it. When you add a page, give it an `about`.
//
// Access rules in pagesForErnie() mirror the Sidebar's exactly (each
// link's own section, Users/Ekos Sync admin-only, Dashboard admin-only).

import type { Role } from "@/lib/types/db";
import { hasSection, ERNIE_SECTION, type AnySectionKey, type SectionKey } from "@/lib/permissions";
import { DISTRIBUTOR_PAGES, distributorHref } from "@/lib/distributorPages";
import { VIP_CODE_BRANDS, vipCodesHref } from "@/lib/vipItemCodes";

export type AppLink<S = SectionKey> = { href: string; label: string; section: S; about?: string };
export type BrandTree = {
  treeKey: string;
  label: string;
  sizes: { href: string; label: string }[];
};

// Main — drawn one by one in the Sidebar's JSX (each has its own icon), in
// this order. If you add or change one there, change it here too.
//   null section = admins only (Dashboard).
export const MAIN_LINKS: AppLink<SectionKey | typeof ERNIE_SECTION | null>[] = [
  { href: "/dashboard", label: "Operations Dashboard", section: null, about: "Operations Dashboard (the admin home page, at /dashboard): overview of the current week: inventory, orders, purchase orders and other live blocks." },
  { href: "/sales-dashboard", label: "Sales Dashboard", section: "sales_dashboard", about: "Opens on the dashboard home: live headline numbers for the last 30 / 90 days, year to date or custom dates vs the same dates last year (cases sold, buying accounts, new accounts, win backs, at-risk and lost accounts), cases by month, account health, distributor cards with each one's biggest immediate impacts, Needs attention (must-carry gaps, slipping accounts, big losses), Win backs, Top 100 rep plan (each rep's — Mussetter, Steve / Matagrano, Valley Wide, Eric / Guardian — best off-premise accounts to grow or win back, from the rep plan spreadsheet, with the play, why, and live status / last order / CEs), top brands, chain coverage and rep activity — lists export to Excel. Quick links under the title: Distributor Inventory (running low or out at every distributor, each distributor's stock, click a product for its sales there: cases vs last year, by month, accounts buying / stopped), Chain Gap Report, UPC's, POS (Football POS), Account Finder (search every distributor's accounts), Chain Classification (chains FCB classified into tiers T1–T4 with how often to touch base and each chain's buyers / corporate contacts — name, role, email, phone; editable). Tools: Action Items (every chain store not buying a Mandate / must-carry item, with rep, phone and last check-in), chain gap report (which chain stores carry / don't carry each product, by distributor), chain setup, turned-off accounts." },
  { href: "/chains-dashboard", label: "Chains Dashboard", section: "chains_dashboard", about: "Simple chains-only page for the sales manager (added 2026-12-03). Chains Drop Box (drop any files in; click to see / preview / download them; every Download Spreadsheet button can also Add to Drop Box). Chain Mandates and Chain Authorizations buttons (added 2026-12-08): pop-up of every chain store at a current distributor with items on that list — buying / listed (bought in the last 90 days), what is missing, Export. Chains search bar (added 2026-12-08, changed same day to find stores): type a chain name (e.g. BevMo) → every store of that chain at a current distributor with its distributor, Buying / Not buying (bought in the last 90 days) and last buy; click a store for its account pop-up (function chains_store_search). Chain Conversations: conversations with each classified chain from FCB's emails with the chains, by status — Behind, Needs follow-up, In progress, Completed — each with what happened, what is still to do, the main chain person's email and phone, Saved Notes (who - date - note, table sales_chain_conversation_notes), a notes box, Forward to me (sends the newest email in that conversation from the connected mailbox to the person who clicked) and a Done? button that moves it to Completed. New emails to/from the chains are found once an hour (red number on the sidebar link, New email tag on the card; table sales_chain_conversation_emails) (table sales_chain_conversations). Chain Summary: pick one distributor or All distributors → every chain with Stores, Buying (bought in 90 days), Authorized items (lines on its Chain Authorizations + Chain Mandates lists), Buying now (last 60 days), CEs last 12 months, CEs all time; sortable; Download Spreadsheet. One page per chain (/chains-dashboard?chain=NAME): who to call, its conversations, how we're doing by distributor, stores missing items, notes." },
  { href: "/tanks", label: "Tanks", section: "tanks", about: "3D view of every fermenter with its live Ekos batch, stage and temperature, plus pallets of kegs, cans, lids and label rolls on hand." },
  { href: "/brew-planner", label: "Brew Planner", section: "brew_planner", about: "EXPERIMENTAL. What to brew this 2-week cycle and how much, per base beer (Big Daddy + Capt. WC one brew; Capt. Hazy + Juicy + Mystic Haze + Mango Bomb one brew): selling rate, stock at each distributor, our warehouse, beer in tank, weeks of cover, run-out date (simple view by default; Show all numbers for the full table), brand split, and short warnings in each row." },
  { href: "/ernie", label: "My Ernie AI", section: ERNIE_SECTION, about: "This chat." },
  { href: "/ernie/projects", label: "Projects", section: ERNIE_SECTION, about: "Ernie Projects: shared rooms with their own file library." },
  { href: "/tasks", label: "Tasks", section: "tasks", about: "Company task tracker: tasks by category with status, due dates, assignees and comments." },
  { href: "/beer-finder/manage", label: "Beer Finder", section: "beer_finder", about: "Where customers can find our beer: a street map of every store and bar that bought a Full Circle / Speakeasy beer recently (default last 60 days, from LilyPad sales), with the beer, its can label and package, plus distributor, rep, last buy and CEs on each place; filters by beer, cans / draft, stores / bars & restaurants, city or zip, distance. Control tab: the days setting, which beers show and the name + POS label customers see, which distributors are included, each place's name / hide / always show / map pin, and addresses that couldn't be placed on the map. Updates itself after the weekday LilyPad sync. No taproom (FCB has none). The PUBLIC website version (no login, for fullcirclebrewing.com and fcbbrands.com — public info only: name, address, phone, beers + package, Directions) is www.fcb-data.com/beer-finder; the Control tab's Website finder card has its on/off switch, a preview link and the embed code." },
];

export const FINANCE_LINKS: AppLink[] = [
  { href: "/finance/cashflow-dashboard", label: "Cash Flow Dashboard", section: "cashflow_dashboard", about: "Cash flow: realized revenue from delivered distributor orders, vendor PO spend, projections." },
  { href: "/finance/distributor-data", label: "Distributor Data", section: "distributor_data", about: "Each distributor's payment terms and other distributor finance details." },
];

// Order matters to the Sidebar: it draws Labels / UPC's right after Weeks,
// so anything listed after Weeks (Batch Ingredients) lands below them.
export const OPERATIONS_LINKS: AppLink[] = [
  { href: "/purchase-orders", label: "Purchase Orders", section: "purchase_orders", about: "Supplier purchase orders synced from Ekos: items, costs, delivery dates, paid / unpaid. Completing a PO adds its cans, lids, trays, Pak-Techs, kegs and labels to Packaging / Label Inventory (open a PO to see what it added; unmatched items show in Needs a decision)." },
  { href: "/inventory", label: "Inventory & Allocation", section: "inventory_allocation", about: "This week's brewery inventory and what's allocated to each distributor (with PO numbers, status flags and order value), plus the Packaging Inventory and Label Inventory panels with Consumed / Remaining (negative = short). Pick another week in the dropdown." },
  { href: "/distributor-inventory", label: "Distributor Inventory", section: "distributor_inventory", about: "What each distributor reports on hand in their warehouse, daily rate of sale and projected days on hand, per product." },
  { href: "/build-orders", label: "Build Orders", section: "build_orders", about: "Recommended order per distributor from par level vs. their on hand, with the total barrels needed per product and per beer (cans and kegs combined)." },
  { href: "/pricing", label: "Distributor Pricing", section: "distributor_pricing", about: "Price FCB charges each distributor for each product." },
  { href: "/admin/weeks", label: "Weeks", section: "weeks", about: "List of delivery weeks; open a week to see its history." },
  { href: "/batch-ingredients", label: "Batch Ingredients", section: "batch_ingredients", about: "Each brand's batch recipe (ingredients per BBL) and ingredient costs." },
  { href: "/ingredient-inventory", label: "Ingredient Inventory", section: "ingredient_inventory", about: "Grain, hops and yeast on hand, straight from Ekos (Home → Ingredients, read every weekday morning by the Ekos sync), one tab each. What We Can Brew tab: pick a beer and a batch size (15 / 30 / 45 / 60 BBL) to see the grain, hops and yeast it needs, what is on hand and what we would be short on (from its latest Ekos batch; fruit and flavorings not included). Below that, for each beer, the most BBL we could brew with the grain on hand if we brewed only that beer (rounded down to 15 / 30 / 45 / 60 BBL batches) and the malt that runs out first; click a beer for its grain bill per 30 BBL batch (from its latest Ekos batch) vs on hand." },
];

// Accounts first — it's the base the rest of the sales system builds on.
export const SALES_LINKS: AppLink[] = [
  { href: "/sales/accounts", label: "Accounts", section: "accounts", about: "Every retail account (bar / store) by distributor: stage, last buy, purchase history by product and month, contacts, rep check-ins, classification. The Product Lookup tab answers \"how much of product X did distributor Y sell, to which accounts, in which months\"." },
  { href: "/sales/pricing", label: "Price List", section: "price_list", about: "What FCB charges per brand per package." },
  { href: "/sales/chain-authorizations", label: "Chain Authorizations", section: "chain_authorizations", about: "Which items each grocery / retail chain has authorized." },
  { href: "/sales/chain-mandates", label: "Chain Mandates", section: "chain_mandates", about: "Products chains have mandated, and which stores each applies to." },
];

// Distributors (2026-10-22) — one page per distributor, each its own access
// checkbox (lib/distributorPages.ts). Drawn right below Sales.
export const DISTRIBUTOR_LINKS: AppLink[] = DISTRIBUTOR_PAGES.map((d) => ({
  href: distributorHref(d.slug),
  label: d.name,
  section: d.section,
  about: `${d.name}'s daily dashboard: Top Priorities (stores missing must-carry items, accounts slipping, big losses to win back), ${d.name}'s inventory (on hand, weeks of supply, when it was last updated), check-ins (overall, maintenance route progress for the current two-month period, accounts checked in with notes, route accounts not yet visited), recent win backs and new accounts, cases vs last year, cases by month and top brands — for the last 30 / 90 days, year to date or custom dates. Click any account for its details (store phone, contacts, what they buy, last check-ins with who the rep spoke with). Contacts button: ${d.name}'s own people (name, title, phone, email — anyone with the page can add / edit / remove), then every contact on ${d.name}'s accounts, searchable, Export. Emails sent button (shows once an email has gone to ${d.name}'s accounts): which accounts got our Email Studio emails, to which address, when, and whether they opened, clicked or replied — searchable, Export. Replies button: accounts that replied to our emails (Ernie's inbox is checked once an hour), what they said, the account's info (address, phone, last buy, cases, last check-in, best day), Mark handled (shows who handled it), and Open full account card; a red number shows replies nobody has handled yet.${d.name === "Matagrano" ? " Top Priorities also has the SF Off-Prem hit list (SF + Santa Clara-area indie accounts to win back, from the 6/2026 re-engagement spreadsheets, with live status and a Won back tab)." : d.name === "Valley Wide" || d.name === "Mussetter" ? " Top Priorities also has the Central Valley hit list (indie accounts to win back, from the 6/2026 re-engagement spreadsheet, with live status and a Won back tab)." : ""}`,
}));

// VIP Item Codes (2026-11-06) — Sales → VIP Item Codes, right below UPC's.
// One page per brand, each its own access checkbox (lib/vipItemCodes.ts).
export const VIP_CODE_LINKS: AppLink[] = VIP_CODE_BRANDS.map((b) => ({
  href: vipCodesHref(b.slug),
  label: b.name,
  section: b.section,
  about: `${b.name} VIP item codes: every current ${b.name} item with FCB's Supplier Item Code and VIP Item ID (the codes set up in VIP's Item Catalog), plus a Download button (Excel).`,
}));

export const CALENDARS_LINKS: AppLink[] = [
  { href: "/events", label: "Events Calendar", section: "events_calendar", about: "Events: tastings, festivals, promos, with distributor and rep." },
  { href: "/chain-calendar", label: "Chain Calendar", section: "events_calendar", about: "Chain resets, promos and other chain activity." },
  { href: "/social-media-calendar", label: "Social Media Calendar", section: "events_calendar", about: "Planned social media posts." },
];

export const POS_LINKS: AppLink[] = [
  { href: "/pos/football", label: "Football POS", section: "football_pos", about: "Football-season POS artwork library." },
  { href: "/pos/black-history-month", label: "Black History Month", section: "bhm_pos", about: "Black History Month POS artwork library (posters, tap hangers, shelf strips, sales sheets), with previews and downloads." },
  { href: "/pos/sales-sheets", label: "Sales Sheets", section: "sales_sheets", about: "Sales sheets for FCB, Speakeasy and Sonoma Cider, with previews and downloads." },
];

// Data (2026-11-03, per Chad: "pull margin analysis, cost per case, contribution
// margin out of sales, and add it under the ADMIN section, in a new sub category
// called data"). Same pages, addresses (/sales/...) and access checkboxes as
// before — only where they show in the sidebar changed. Drawn as a sub-category
// at the top of Admin.
// 2026-12-09 (per Chad: "i want a new main category on the left called
// Analytics, it will go after departments, it will replace the data sub
// category we have now"): these three are now the ANALYTICS group in the
// sidebar (after Departments, before Admin). Same pages, addresses, access.
export const DATA_LINKS: AppLink[] = [
  { href: "/sales/margin-analysis", label: "Margin Analysis", section: "margin_analysis", about: "Margins per brand and package, brands grouped by company (Full Circle Brewing / Speakeasy / Sonoma Cider): our cost, our price to distributor, our profit and margin, distributor's price to store and margin, store margin, shelf price. Based on a 30 BBL batch − 5 BBL loss = 25 BBL packaged. At the top of each brand: What's posted now — our CA ABC posted price to distributors, our saved price, each distributor's posted price to stores (Matagrano, Markstein, Mussetter, Valley Wide, Superior, Guardian), distributor margin and our margin (a snapshot). Try different numbers (live — everyone on the same brand sees each other's changes as they happen; Reset to saved numbers resets it for everyone): set our price by our margin target or by the shelf price, distributor and store margin sliders (moving them keeps the shelf price where it is and changes our price to the distributor), a button that pulls the latest Ekos batch cost (scaled to 30 BBL), and pop-ups with the details behind batch cost, packaging cost per case (each part) and labor (brewing: beer 9 hrs / cider 6 hrs by John or Juan at $25/hr; canning: 1 hr setup + crew of 3 for 6 hrs + 1 hr breakdown at the $23.33 average; kegging: 1 person 8 hrs at $23.33)." },
  { href: "/sales/cost-per-case", label: "Cost Per Case", section: "cost_per_case", about: "Full cost to make one case / keg of each brand: ingredients, packaging, labor." },
  { href: "/sales/contribution-margin", label: "Contribution Margin", section: "contribution_margin", about: "Contribution margin per brand and package (revenue per case-equivalent minus cost)." },
];

// Margin Analysis sub-pages (2026-12-10, per Chad: "i want to build another sub
// category of margin analysis"). In the sidebar, Analytics → Margin Analysis
// opens to the Margin Analysis page (DATA_LINKS above) + these. Same access as
// Margin Analysis (the margin-analysis layout gates every page under it).
export const MARGIN_ANALYSIS_SUB_LINKS: AppLink[] = [
  { href: "/sales/margin-analysis/proposed-price-changes", label: "Proposed Price Changes", section: "margin_analysis", about: "Line pricing: one block per can size (12oz 6pk, 16oz 4pk, 19.2oz Single). CURRENT PRICING (grey): each product's current PTD (our price to distributor, per case, saved in Margin Analysis), current margin, and current estimated shelf price (PTR 28% + PTC 32.5%). PROPOSED PRICING CHANGES: type one shelf price per can size (starts 12oz $12.99 / 16oz $16.99 / 19.2oz $3.99; Nectarine has its own, $17.99) and every product in that size gets that shelf price, the proposed PTD that lands on it (shelf × units × 0.72 × 0.675), our new margin and the percent change in margin (new − current, in points). The shelf price boxes are kept (saved and shared live) — this page is a test bed, not the decision; ABC Price Changes holds the prices we're going with." },
  { href: "/sales/margin-analysis/abc-price-changes", label: "ABC Price Changes", section: "margin_analysis", about: "Which products need a new price posted on the CA ABC portal. One block per can size (12oz 6pk, 16oz 4pk, 19.2oz Single). Type the shelf price we're going with (one box per can size = the line price; Nectarine has its own) and each product's New PTD (our price to distributors, per case) is figured from it (shelf × units × 0.72 × 0.675, PTR 28% + PTC 32.5%). Columns: Product, Current ABC posted PTD (our current CA ABC posting, per case), New shelf price, New PTD, Change (new − posted), Done. Rows whose New PTD differs from the posting are highlighted green — they need a change on the ABC portal; whoever posts it checks Done (greys the row). If the shelf price changes again after Done, the row needs a change again. Shelf prices and Done checks are saved and shared live (margin_shelf_prices page abc, abc_price_change_done)." },
];

// Batch Yield Data (2026-12-09, per Chad: "a new sub category of the Analytics
// category, called Batch Yield data … sub categories for it, for each year,
// current year at the top"). One page per year from 2023 to this year, newest
// first. Data: batch_yield (sql/batch_yield.sql); new closed Ekos batches are
// added by the morning sync (lib/syncs/batchYield.ts).
export const BATCH_YIELD_FIRST_YEAR = 2023;
export function batchYieldHref(year: number): string {
  return `/analytics/batch-yield/${year}`;
}
export function batchYieldLinks(now: Date = new Date()): AppLink[] {
  const out: AppLink[] = [];
  for (let y = now.getFullYear(); y >= BATCH_YIELD_FIRST_YEAR; y--) {
    out.push({
      href: batchYieldHref(y),
      label: String(y),
      section: "batch_yield",
      about: `Batch Yield Data for ${y}: per product — batches brewed, total BBLs brewed, average ingredient batch cost, average CM per CE, average margin %; then every batch brewed in ${y}, newest first — product, batch #, brew date, FV, KO BBL, cases/kegs packaged (19.2oz, 16oz, 12oz, 1/2, 1/6), yield BBL / loss / yield %, our price to distributors, inventory value, batch cost, labor, packaging, excise, total cost, contribution margin, cost / revenue / CM per CE, margin %, comments.`,
    });
  }
  return out;
}

// Twilio (2026-10-29) — texting accounts about new items. Since 2026-12-08
// (per Chad) a sub-category of Departments → Marketing (was inside Admin).
export const TWILIO_LINKS: AppLink[] = [
  { href: "/twilio/setup", label: "Setup & Compliance", section: "twilio", about: "FCB's Twilio texting setup: the texting number (559) 478-0269, messaging service, brand and campaign registration status, text-to-join keyword and wording, and links to the public Privacy Policy, Terms and text sign-up pages." },
  { href: "/twilio/sign-ups", label: "Text Sign-ups", section: "twilio", about: "Everyone who agreed to get FCB new-item texts (texted JOIN or used the sign-up page): cell, name, business, linked account, rep, when they joined, anyone who opted out with STOP, and contact requests (sent the sign-up form without checking the text box: rep follow-up, never texted)." },
  { href: "/twilio/how-it-works", label: "How It Works", section: "twilio", about: "Plain-English explanation of FCB new-item texts from the customer's point of view: signing up (text JOIN to (559) 478-0269 or the web form), what texts they get, replies going to their sales rep, STOP to opt out, where setup stands, and cost." },
];

// Marketing (2026-12-08, per Chad: "add a new Department, Marketing, and sub
// categories of Twilio, and Email Studio") — Departments → Marketing holds the
// Twilio sub-category (TWILIO_LINKS above) and Email Studio. Both moved here
// out of Admin; same pages, addresses and access checkboxes as before (the
// Users screen still lists them under Admin). Age Check joined them on
// 2026-12-09 (per Chad: "we need to move age check into the marketing section").
export const MARKETING_LINKS: AppLink[] = [
  { href: "/admin/email", label: "Email Studio", section: "email_studio", about: "Email Studio: FCB's drag-and-drop email designer (saved email designs with subject, preview, send a test, status Draft / Ready / Sent, Undo / Redo / History of edits; Ernie panel with a Chat tab — one chat per email — plus Edit email, Create, Edit picture, Animate) and the Creative Library of images, GIFs, PSDs and other files used in emails." },
  { href: "/admin/age-check", label: "Age Check", section: "age_check", about: "Age Check: the 21+ birth-date screen visitors must pass on FCB's websites (fcbbrands.com and fullcirclebrewing.com) — edit its logos, background, wording and colors; changes show on both sites within a minute." },
];

// Every Admin page has its own section (2026-10-29): Administrators always
// have them; Managers and Employees only if an Administrator grants them.
export const ADMIN_LINKS: AppLink<SectionKey | undefined>[] = [
  { href: "/admin/users", label: "Users", section: "admin_users", about: "App users and what each can access." },
  { href: "/admin/audit", label: "Audit Log", section: "audit_log", about: "Every change made in the app: who, when, old and new value." },
  { href: "/admin/ekos-sync", label: "Ekos Sync", section: "ekos_sync", about: "Automatic Ekos sync: sources, last runs, errors." },
];

// Ernie AI sub-links (drawn under "Ernie AI" in Main).
export const ERNIE_LINKS = MAIN_LINKS.filter((l) => l.href.startsWith("/ernie")).map(({ href, label }) => ({ href, label }));

export const POS_LABEL_BRANDS: BrandTree[] = [
  {
    treeKey: "pos-labels-fcb",
    label: "FCB",
    sizes: [
      { href: "/pos/labels/fcb/19-2oz", label: "19.2 oz Labels" },
      { href: "/pos/labels/fcb/16oz", label: "16 oz Labels" },
      { href: "/pos/labels/fcb/12oz", label: "12 oz Labels" },
    ],
  },
  {
    treeKey: "pos-labels-speakeasy",
    label: "Speakeasy",
    sizes: [
      { href: "/pos/labels/speakeasy/19-2oz", label: "19.2 oz Labels" },
      { href: "/pos/labels/speakeasy/16oz", label: "16 oz Labels" },
      { href: "/pos/labels/speakeasy/12oz", label: "12 oz Labels" },
    ],
  },
  {
    treeKey: "pos-labels-sonoma-cider",
    label: "Sonoma Cider",
    sizes: [
      { href: "/pos/labels/sonoma-cider/19-2oz", label: "19.2 oz Labels" },
      { href: "/pos/labels/sonoma-cider/16oz", label: "16 oz Labels" },
      { href: "/pos/labels/sonoma-cider/12oz", label: "12 oz Labels" },
    ],
  },
  // Oobli and Ugly Fresca — added 2026-09-05, flagged New! below since
  // they're brand new to everyone (see NEW_SIDEBAR_IDS at the top of this
  // file).
  {
    // Oobli only ships in 16oz, per Chad 2026-09-05 — no 19.2oz/12oz sizes.
    treeKey: "pos-labels-oobli",
    label: "Oobli",
    sizes: [{ href: "/pos/labels/oobli/16oz", label: "16 oz Labels" }],
  },
  {
    treeKey: "pos-labels-ugly-fresca",
    label: "Ugly Fresca",
    sizes: [
      { href: "/pos/labels/ugly-fresca/19-2oz", label: "19.2 oz Labels" },
      { href: "/pos/labels/ugly-fresca/16oz", label: "16 oz Labels" },
      { href: "/pos/labels/ugly-fresca/12oz", label: "12 oz Labels" },
    ],
  },
  {
    // Catch-all for one-off custom labels that aren't one of FCB's own
    // brands (e.g. Spartan Ale, made for San Jose State University) — added
    // 2026-09-05, per Chad: "add a new sub category called Other, put the
    // spartan ale in there." Only a 12oz bucket, since there's no reason to
    // expect other sizes of a one-off label.
    treeKey: "pos-labels-other",
    label: "Other",
    sizes: [{ href: "/pos/labels/other/12oz", label: "12 oz Labels" }],
  },
];

export const UPC_BRANDS: BrandTree[] = [
  {
    treeKey: "upc-fcb",
    label: "FCB",
    sizes: [
      { href: "/upcs/fcb/19-2oz", label: "19.2 oz UPC's" },
      { href: "/upcs/fcb/16oz", label: "16 oz UPC's" },
      { href: "/upcs/fcb/12oz", label: "12 oz UPC's" },
    ],
  },
  {
    treeKey: "upc-speakeasy",
    label: "Speakeasy",
    sizes: [
      { href: "/upcs/speakeasy/19-2oz", label: "19.2 oz UPC's" },
      { href: "/upcs/speakeasy/16oz", label: "16 oz UPC's" },
      { href: "/upcs/speakeasy/12oz", label: "12 oz UPC's" },
    ],
  },
  {
    treeKey: "upc-sonoma-cider",
    label: "Sonoma Cider",
    sizes: [
      { href: "/upcs/sonoma-cider/19-2oz", label: "19.2 oz UPC's" },
      { href: "/upcs/sonoma-cider/16oz", label: "16 oz UPC's" },
      { href: "/upcs/sonoma-cider/12oz", label: "12 oz UPC's" },
    ],
  },
  {
    // Oobli only ships in 16oz, per Chad 2026-09-05 — no 19.2oz/12oz sizes.
    treeKey: "upc-oobli",
    label: "Oobli",
    sizes: [{ href: "/upcs/oobli/16oz", label: "16 oz UPC's" }],
  },
  {
    treeKey: "upc-ugly-fresca",
    label: "Ugly Fresca",
    sizes: [
      { href: "/upcs/ugly-fresca/19-2oz", label: "19.2 oz UPC's" },
      { href: "/upcs/ugly-fresca/16oz", label: "16 oz UPC's" },
      { href: "/upcs/ugly-fresca/12oz", label: "12 oz UPC's" },
    ],
  },
];

/** One line per page this person can open — what Ernie gets as his page map. */
export function pagesForErnie(role: Role | undefined, sections: AnySectionKey[], isSuperAdmin = false): string[] {
  const can = (s: SectionKey | typeof ERNIE_SECTION) => hasSection(role, sections, s, isSuperAdmin);
  const line = (group: string, l: { href: string; label: string; about?: string }) =>
    `${l.href} — ${group}${l.label}${l.about ? `: ${l.about}` : ""}`;
  const out: string[] = [];
  for (const l of MAIN_LINKS) {
    if (l.section === null ? role === "admin" : can(l.section)) out.push(line("", l));
  }
  for (const l of FINANCE_LINKS) if (can(l.section)) out.push(line("Finance > ", l));
  for (const l of OPERATIONS_LINKS) if (can(l.section)) out.push(line("Operations > ", l));
  if (can("pos_labels")) {
    out.push(
      `/pos/labels/<brand>/<size> — Operations > Labels: label artwork files. ` +
        POS_LABEL_BRANDS.map((b) => `${b.label}: ${b.sizes.map((s) => s.href).join(", ")}`).join("; "),
    );
  }
  if (can("upcs")) {
    out.push(
      `/upcs/<brand>/<size> — Sales > UPC's: UPC codes per product, each with its barcode (preview + PNG / SVG download). ` +
        UPC_BRANDS.map((b) => `${b.label}: ${b.sizes.map((s) => s.href).join(", ")}`).join("; "),
    );
  }
  for (const l of VIP_CODE_LINKS) if (can(l.section)) out.push(line("Sales > VIP Item Codes > ", l));
  for (const l of SALES_LINKS) if (can(l.section)) out.push(line("Sales > ", l));
  for (const l of DISTRIBUTOR_LINKS) if (can(l.section)) out.push(line("Sales > Distributors > ", l));
  for (const l of CALENDARS_LINKS) if (can(l.section)) out.push(line("Calendars > ", l));
  for (const l of POS_LINKS) if (can(l.section)) out.push(line("Sales > POS > ", l));
  for (const l of DATA_LINKS) if (can(l.section)) out.push(line("Analytics > ", l));
  for (const l of MARGIN_ANALYSIS_SUB_LINKS) if (can(l.section)) out.push(line("Analytics > Margin Analysis > ", l));
  for (const l of batchYieldLinks()) if (can(l.section)) out.push(line("Analytics > Batch Yield Data > ", l));
  for (const l of TWILIO_LINKS) if (can(l.section)) out.push(line("Marketing > Twilio > ", l));
  for (const l of MARKETING_LINKS) if (can(l.section)) out.push(line("Marketing > ", l));
  for (const l of ADMIN_LINKS) {
    if (l.section ? can(l.section) : role === "admin") out.push(line("Admin > ", l));
  }
  return out;
}
