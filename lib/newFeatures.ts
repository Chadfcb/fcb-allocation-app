"use client";

// "New!" badges for buttons/features INSIDE a page (added 2026-09-23).
//
// Per Chad: every new thing added anywhere in the app should show New! for
// everyone until they click it for the first time — and it has to be a
// CHAIN: the top-level sidebar section shows New!, the page link under it
// shows New!, and on that page the new button itself shows New!. Clicking
// the button clears the whole trail for that person (on every device).
//
// STANDING RULE (see claude/deployment-workflow.md in the project): whenever
// a new button/feature is added to an existing page, add one entry to
// NEW_FEATURES below and render <NewBadge /> on it via useNewFeature(id).
// Brand-new PAGES still go in NEW_SIDEBAR_IDS in components/Sidebar.tsx.
// Sidebar.tsx reads this list too, so the page link and its section light up
// automatically — nothing else to remember.
//
// Seen state lives in the same per-person table the sidebar badges already
// use (sidebar_new_seen: user_id + item_id), so no new SQL. Once a feature
// has been out a while, just delete its entry.

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { DISTRIBUTOR_PAGES, NO_ACCOUNT_SLUGS, distributorHref } from "@/lib/distributorPages";

export interface NewFeature {
  id: string; // unique, prefixed "feature:"
  page: string; // the sidebar href of the page it lives on
  label: string; // what it is (for humans reading this file)
  added: string; // YYYY-MM-DD
  // Pages with tabs (2026-12-08, per Chad: "how is someone supposto know where
  // the new feature is in this section?"): the tab it's under, so the tab shows
  // New! too. Read with useNewOnTab(page, tab).
  tab?: string;
  // Inside something you open from that tab (e.g. "designer" = the email
  // editor, opened with each email's Open link), so that link shows New! too.
  inside?: string;
}

export const NEW_FEATURES: NewFeature[] = [
  {
    // Ingredient Inventory → What We Can Brew (2026-12-22, per Chad: "select 15
    // bbls of big daddy, and see what we would be short on").
    id: "feature:ingredient-short-on",
    page: "/ingredient-inventory",
    tab: "brew",
    label: "Ingredient Inventory → What We Can Brew: pick a beer and a batch size, see what we'd be short on",
    added: "2026-12-22",
  },
  {
    // Facelift 2 (2026-12-21, per Chad: "up top, next to the customize button,
    // i want a button that switches from blue to green"). Header, every page.
    id: "feature:tech-color-switch",
    page: "header",
    label: "Blue / Green switch in the top header, next to Customize (flips the whole site's color, just for you)",
    added: "2026-12-21",
  },
  {
    // Email Studio → Sent: click the Recipients number for the list + Export (2026-12-10, per Chad).
    id: "feature:email-studio-recipients-list",
    page: "/admin/email",
    label: "Email Studio → Sent: click a Recipients number to see every account that email went to, with Export",
    added: "2026-12-10",
    tab: "sent",
  },
  // Margin Analysis rebuild (2026-12-09, per Chad — claude/margin-analysis-sliders-plan.md).
  {
    // Replaces feature:margin-company-add (the inline Add a brand box is gone).
    id: "feature:margin-add-brand-popup",
    page: "/sales/margin-analysis",
    label: "Margin Analysis: brands split by company; Add Brand button opens a pop-up (whose product it is, then the name)",
    added: "2026-12-09",
  },
  {
    // The New! on the brand cards — cleared by opening any one brand.
    id: "feature:margin-brand-cards",
    page: "/sales/margin-analysis",
    label: "Margin Analysis: new things inside each brand page (open any brand)",
    added: "2026-12-09",
  },
  {
    id: "feature:margin-posted-now",
    page: "/sales/margin-analysis",
    label: "Margin Analysis brand page: What's posted now (our CA ABC posted price, each distributor's price to stores, margins)",
    added: "2026-12-09",
    inside: "brand",
  },
  {
    id: "feature:margin-by-package",
    page: "/sales/margin-analysis",
    label: "Margin Analysis brand page: Margins by package table (our / distributor / store margins, shelf price)",
    added: "2026-12-09",
    inside: "brand",
  },
  {
    id: "feature:margin-try-numbers",
    page: "/sales/margin-analysis",
    label: "Margin Analysis brand page: Try different numbers sliders (our price, distributor margin, store margin)",
    added: "2026-12-09",
    inside: "brand",
  },
  {
    id: "feature:margin-targets",
    page: "/sales/margin-analysis",
    label: "Margin Analysis brand page: Margin targets + Set prices to hit these targets",
    added: "2026-12-09",
    inside: "brand",
  },
  {
    // 2026-12-10, per Chad: Try different numbers is live — everyone on the
    // same brand sees slider / price changes as they happen. Moving a margin
    // slider holds the shelf price. Shown on the Try different numbers heading.
    id: "feature:margin-live",
    page: "/sales/margin-analysis",
    label: "Margin Analysis brand page: Try different numbers is live — work on the numbers together and see each other's changes; moving a margin slider keeps the shelf price where it is",
    added: "2026-12-10",
    inside: "brand",
  },
  {
    // Brand cards' New! for the live release (the first card gate,
    // feature:margin-brand-cards, was already cleared by most people).
    id: "feature:margin-brand-cards-live",
    page: "/sales/margin-analysis",
    label: "Margin Analysis: brand cards show New! for what's new inside",
    added: "2026-12-10",
  },
  {
    id: "feature:margin-cost-details",
    page: "/sales/margin-analysis",
    label: "Margin Analysis brand page: click Batch cost, Packaging cost per case or Labor for the details",
    added: "2026-12-09",
    inside: "brand",
  },
  {
    id: "feature:margin-shelf-price",
    page: "/sales/margin-analysis",
    label: "Margin Analysis brand page: Shelf price you want (works back to our price to the distributor)",
    added: "2026-12-09",
    inside: "brand",
  },
  {
    id: "feature:margin-ekos-cost",
    page: "/sales/margin-analysis",
    label: "Margin Analysis brand page: Pull latest batch cost from Ekos (scaled to a 30 BBL batch)",
    added: "2026-12-09",
    inside: "brand",
  },
  {
    // Email Studio → Sent: click the Unsubscribed count to see who (2026-12-08, per Chad).
    id: "feature:email-studio-unsub-list",
    page: "/admin/email",
    label: "Email Studio → Sent: click an Unsubscribed number to see who unsubscribed from that email",
    added: "2026-12-08",
    tab: "sent",
  },
  {
    // Email designer: Undo / Redo / History (2026-12-08, Eddie's ask).
    id: "feature:email-studio-undo-history",
    page: "/admin/email",
    label: "Email Studio designer: ↶ Undo / ↷ Redo buttons and History (list of steps, click one to go back)",
    added: "2026-12-08",
    tab: "emails",
    inside: "designer",
  },
  {
    // Email designer: Sent status (2026-12-08, Eddie's ask).
    id: "feature:email-studio-sent-status",
    page: "/admin/email",
    label: "Email Studio designer: Sent status (next to Draft / Ready; set by itself when an email is sent to a list)",
    added: "2026-12-08",
    tab: "emails",
    inside: "designer",
  },
  {
    // Chains Dashboard: Chain Mandates / Chain Authorizations buttons + chains search bar (2026-12-08, per Chad).
    id: "feature:chains-dashboard-mandates",
    page: "/chains-dashboard",
    label: "Chains Dashboard: Chain Mandates button — every current distributor's chain stores with must-carry items, buying / missing, Export",
    added: "2026-12-08",
  },
  {
    id: "feature:chains-dashboard-authorizations",
    page: "/chains-dashboard",
    label: "Chains Dashboard: Chain Authorizations button — every current distributor's chain stores with authorized items, buying / missing, Export",
    added: "2026-12-08",
  },
  {
    // Changed 2026-12-08 (same day): the search bar now finds chain stores, so a new id (everyone sees New! again).
    id: "feature:chains-dashboard-store-search",
    page: "/chains-dashboard",
    label: "Chains Dashboard: search bar above Chain Conversations — type a chain name (e.g. BevMo) → its stores, buying / not buying, last buy; click a store → its account pop-up",
    added: "2026-12-08",
  },
  {
    // Text Sign-ups: "Contact requests" (2026-12-04, after Twilio's forced-consent rejection).
    id: "feature:twilio-contact-requests",
    page: "/twilio/sign-ups",
    label: "Twilio → Text Sign-ups: Contact requests (people who sent the sign-up form without checking the text box; rep follow-up, never texted)",
    added: "2026-12-04",
  },
  {
    // Mussetter: Saccani stores not buying from Mussetter (2026-11-30, per Chad).
    id: "feature:mussetter-saccani-lists",
    page: "/distributors/mussetter",
    label: "Distributors → Mussetter: Today's priorities — (Saccani) Slipping now + (Saccani) Must win back: Saccani stores in Mussetter's area that haven't bought from Mussetter, with all-time history in the account pop-up, Export",
    added: "2026-11-30",
  },
  {
    // Ernie → Chat tab in the email designer (2026-11-20, Eddie's ask via Chad).
    id: "feature:email-studio-ernie-chat",
    page: "/admin/email",
    label: "Email Studio designer: Ernie Chat tab (chat about the open email; Ernie can change it and make pictures)",
    added: "2026-11-20",
    tab: "emails",
    inside: "designer",
  },
  {
    // Completed POs add to Packaging / Label Inventory (2026-11-20, per Chad — received cans still showed short).
    id: "feature:po-adds-inventory",
    page: "/purchase-orders",
    label: "Purchase Orders: completing a PO adds its packaging/labels to inventory + Needs a decision box",
    added: "2026-11-20",
  },
  {
    // Distributor pages: ✉️ Emails sent + 💬 Replies (2026-11-25, per Chad) — first sends went to these two.
    id: "feature:dist-emails-markstein",
    page: "/distributors/markstein",
    label: "Distributors → Markstein: Emails sent (which accounts got our emails) + Replies (what they said, with the account's info)",
    added: "2026-11-25",
  },
  {
    id: "feature:dist-emails-matagrano",
    page: "/distributors/matagrano",
    label: "Distributors → Matagrano: Emails sent (which accounts got our emails) + Replies (what they said, with the account's info)",
    added: "2026-11-25",
  },
  {
    // Email Studio → Replies tab + red number in the menu (2026-11-25, per Chad).
    id: "feature:email-studio-replies",
    page: "/admin/email",
    label: "Email Studio: Replies — replies to our emails, checked once an hour, with a red number in the menu",
    added: "2026-11-25",
    tab: "replies",
  },
  {
    // {{Account Name}} — each account's own name filled into the email (2026-11-25, per Chad).
    id: "feature:email-studio-account-name",
    page: "/admin/email",
    label: "Email Studio: {{Account Name}} fills in each account's name when the email goes out",
    added: "2026-11-25",
    tab: "emails",
    inside: "designer",
  },
  {
    // "↔ Make wider" in the email designer's top bar (2026-11-17, per Chad — emails were too narrow).
    id: "feature:email-studio-wider",
    page: "/admin/email",
    label: "Email Studio designer: Make wider (older 600px emails → 700px) + Phone view button",
    added: "2026-11-17",
    tab: "emails",
    inside: "designer",
  },
  {
    // Export button on each email card and in the email designer (2026-11-16, Eddie's ask via Chad).
    id: "feature:email-studio-export",
    page: "/admin/email",
    label: "Email Studio: Export an email (zip with pictures, or HTML only) to hand to an outside company",
    added: "2026-11-16",
    tab: "emails",
  },
  {
    // "+ New folder" on Sales → POS → Sales Sheets (2026-11-11, Eddie's ask).
    id: "feature:sales-sheets-folders",
    page: "/pos/sales-sheets",
    label: "Sales Sheets: Folders (e.g. Distributors, Chains) shared by FCB, Speakeasy and Sonoma Cider",
    added: "2026-11-11",
  },
  {
    // "+ New folder" on Email Studio's Emails and Creative Library tabs.
    id: "feature:email-studio-folders",
    page: "/admin/email",
    label: "Email Studio: Folders on the Emails and Creative Library tabs (e.g. all the Oobli emails in one folder)",
    added: "2026-11-06",
    tab: "emails",
  },
  {
    // Shows on the ✨ Ernie button in the email designer and on the panel's
    // "Edit email" tab; clicking the tab clears it.
    id: "feature:email-studio-ernie-edit-email",
    page: "/admin/email",
    label: "Email Studio designer: Ernie → Edit email (Ernie rewrites/fixes the email itself, or rebuilds a picture as an editable email)",
    added: "2026-11-05",
    tab: "emails",
    inside: "designer",
  },
  {
    // One id for every distributor column's button, so clicking any one clears them all.
    id: "feature:inventory-download-order",
    page: "/inventory",
    label: "Inventory & Allocation: Download order button by each distributor's name — that week's order as an Excel file to email for approval",
    added: "2026-11-02",
  },
  {
    // In the account pop-up, which opens from many pages (every distributor
    // page, Account Finder, Distributor Inventory) — no single sidebar page,
    // so no sidebar trail; the badge is on the button only.
    id: "feature:remove-from-lists",
    page: "popup",
    label: "Account pop-up: Remove from lists — anyone with access takes a closed / won't-carry / duplicate account off every list (put back any time; comes back on its own if it orders again)",
    added: "2026-11-02",
  },
  {
    id: "feature:build-orders-beer-total",
    page: "/build-orders",
    label: "Build Orders: Beer Total column — every package of the same beer (cans and kegs) added up in barrels",
    added: "2026-10-29",
  },
  {
    id: "feature:build-orders-total-bbls",
    page: "/build-orders",
    label: "Build Orders: Total BBLs column — every distributor's Rec. Order per product added up in barrels, with a grand total",
    added: "2026-10-29",
  },
  {
    id: "feature:james-unvisited-buyers",
    page: "/distributors/markstein",
    label: "Markstein Direction: Buying accounts not visited — ordered in the last 90 days, never visited, with what they buy and don't carry yet",
    added: "2026-10-29",
  },
  {
    id: "feature:james-direction",
    page: "/distributors/markstein",
    label: "Distributors → Markstein: Direction — chase commitments, get the reorder, targets, win back lapsed buyers, stop spending time here, what's working",
    added: "2026-10-29",
  },
  {
    id: "feature:dist-contacts-matagrano",
    page: "/distributors/matagrano",
    label: "Distributors → Matagrano: Contacts button — Matagrano's own people (add / edit / remove), then every contact on Matagrano's accounts, searchable, Export",
    added: "2026-11-24",
  },
  {
    id: "feature:dist-contacts-guardian",
    page: "/distributors/guardian",
    label: "Distributors → Guardian: Contacts button — Guardian's own people (add / edit / remove), then every contact on Guardian's accounts, searchable, Export",
    added: "2026-11-24",
  },
  {
    id: "feature:dist-contacts-valley-wide",
    page: "/distributors/valley-wide",
    label: "Distributors → Valley Wide: Contacts button — Valley Wide's own people (add / edit / remove), then every contact on Valley Wide's accounts, searchable, Export",
    added: "2026-11-24",
  },
  {
    id: "feature:dist-contacts-mussetter",
    page: "/distributors/mussetter",
    label: "Distributors → Mussetter: Contacts button — Mussetter's own people (add / edit / remove), then every contact on Mussetter's accounts, searchable, Export",
    added: "2026-11-24",
  },
  {
    id: "feature:dist-contacts-markstein",
    page: "/distributors/markstein",
    label: "Distributors → Markstein: Contacts button — Markstein's own people (add / edit / remove), then every contact on Markstein's accounts, searchable, Export",
    added: "2026-11-24",
  },
  {
    id: "feature:dist-contacts-superior",
    page: "/distributors/superior",
    label: "Distributors → Superior: Contacts button — Superior's own people (add / edit / remove), then every contact on Superior's accounts, searchable, Export",
    added: "2026-11-24",
  },
  {
    id: "feature:dist-contacts-saccani",
    page: "/distributors/saccani",
    label: "Distributors → Saccani: Contacts button — Saccani's own people (add / edit / remove), then every contact on Saccani's accounts, searchable, Export",
    added: "2026-11-24",
  },
  {
    id: "feature:dist-contacts-coast",
    page: "/distributors/coast",
    label: "Distributors → Coast: Contacts button — Coast's own people (add / edit / remove), then every contact on Coast's accounts, searchable, Export",
    added: "2026-11-24",
  },
  {
    id: "feature:dist-contacts-the-localist",
    page: "/distributors/the-localist",
    label: "Distributors → The Localist: Contacts button — The Localist's own people (add / edit / remove), then every contact on The Localist's accounts, searchable, Export",
    added: "2026-11-24",
  },
  {
    id: "feature:dist-hit-list-matagrano",
    page: "/distributors/matagrano",
    label: "Distributors → Matagrano: Today's priorities — SF Off-Prem hit list: SF + Santa Clara-area indie accounts to win back, with priority, why, and live status / last order / CEs; Won back tab; all-time history in the account pop-up; Export",
    added: "2026-11-24",
  },
  {
    id: "feature:dist-hit-list-valley-wide",
    page: "/distributors/valley-wide",
    label: "Distributors → Valley Wide: Today's priorities — Central Valley hit list: indie accounts to win back, with priority, why, and live status / last order / CEs; Won back tab; all-time history in the account pop-up; Export",
    added: "2026-11-24",
  },
  {
    id: "feature:dist-hit-list-mussetter",
    page: "/distributors/mussetter",
    label: "Distributors → Mussetter: Today's priorities — Central Valley hit list: indie accounts to win back, with priority, why, and live status / last order / CEs; Won back tab; all-time history in the account pop-up; Export",
    added: "2026-11-24",
  },
  {
    id: "feature:sales-rep-plan",
    page: "/sales-dashboard",
    label: "Sales Dashboard: Top 100 rep plan — each rep's (Steve, Eric; Mussetter and Valley Wide by distributor) best off-premise accounts to grow or win back, with the play, why, and live status / last order / CEs; Export",
    added: "2026-11-24",
  },
  {
    id: "feature:superior-top50",
    page: "/distributors/superior",
    label: "Distributors → Superior: Today's priorities — Top 100 we're in / not in: Superior's top 50 on-premise + top 50 off-premise craft accounts, split by whether they've ordered from Superior, with all-time history in the account pop-up, Export",
    added: "2026-11-13",
  },
  {
    id: "feature:superior-saccani-nonbuy",
    page: "/distributors/superior",
    label: "Distributors → Superior: Today's priorities — Superior non buy from Saccani accounts: accounts that bought from Saccani and haven't bought from Superior, with all-time history in the account pop-up, Export",
    added: "2026-11-13",
  },
  {
    id: "feature:markstein-old-bad-accounts",
    page: "/distributors/markstein",
    label: "Distributors → Markstein: Today's priorities — Old Bay Area Distributing accounts: accounts that bought from Bay Area Distributing and haven't bought from Markstein, with all-time history in the account pop-up, Export",
    added: "2026-11-12",
  },
  {
    id: "feature:james-not-bought",
    page: "/distributors/markstein",
    label: "Distributors → Markstein: Effectiveness — Actually bought and CEs bought are now all time since committing (30-day figure underneath), plus a Didn't buy button: commitments with no order since, click an account, Export",
    added: "2026-11-03",
  },
  {
    id: "feature:james-effectiveness",
    page: "/distributors/markstein",
    label: "Distributors → Markstein: Effectiveness block — one-line verdict, visits and commitments checked against actual sales, week by week, targets, before & after the first visit",
    added: "2026-10-29",
  },
  {
    id: "feature:markstein-on-hand-inventory",
    page: "/distributors/markstein",
    label: "Distributors → Markstein: Markstein On Hand Inventory button (the stock list moved into a pop-up with Export)",
    added: "2026-10-29",
  },
  {
    id: "feature:sales-dist-inventory",
    page: "/sales-dashboard",
    label: "Sales Dashboard: Distributor Inventory (quick link) — running low or out across every distributor, a card per distributor, click a product for its sales",
    added: "2026-10-28",
  },
  {
    id: "feature:sales-account-finder",
    page: "/sales-dashboard",
    label: "Sales Dashboard: Account Finder (quick link) — search every distributor's accounts, opens the account pop-up",
    added: "2026-10-28",
  },
  {
    // Chain Summary (2026-12-03, per Chad — for Mark: every chain per distributor).
    id: "feature:sales-chain-summary",
    page: "/sales-dashboard",
    label: "Sales Dashboard: Chain Summary (quick link) — every chain per distributor: stores, buying, buying now, CEs 12 months / all time; pick several distributors; Export one tab per distributor",
    added: "2026-12-03",
  },
  {
    id: "feature:sales-chain-class",
    page: "/sales-dashboard",
    label: "Sales Dashboard: Chain Classification (quick link) — chains by tier T1–T4 with touch-base schedule and their buyers' contacts, editable, Export",
    added: "2026-11-04",
  },
  {
    id: "feature:brew-planner-how-it-works",
    page: "/brew-planner",
    label: "Brew Planner: How this works button — plain-English guide to the whole page, with examples from today's numbers",
    added: "2026-10-30",
  },
  {
    id: "feature:brew-planner-why",
    page: "/brew-planner",
    label: "Brew Planner: Why this recommendation — plain-English write-up per base beer (click a row) + one-line reason in the table",
    added: "2026-10-26",
  },
  {
    id: "feature:brew-planner-units",
    page: "/brew-planner",
    label: "Brew Planner: units key above Base beers, (bbl) in every column, cases + kegs under each number, hover help on headers",
    added: "2026-10-26",
  },
  {
    id: "feature:inventory-record",
    page: "/inventory",
    label: "Inventory & Allocation: Our Inventory Record — Enter count, Other out, Labeled, Delivered, Count Differences, Activity",
    added: "2026-10-26",
  },
  {
    id: "feature:tanks-back-to-cellar",
    page: "/tanks",
    label: "Tanks: clicking a Status row zooms in to that tank's label; Back to cellar view button glides back",
    added: "2026-10-23",
  },
  {
    id: "feature:tanks-status",
    page: "/tanks",
    label: "Tanks: Status section at the top — action items, in progress, ready to package / packaging (click a row to find the tank)",
    added: "2026-10-23",
  },
  // Account search on every distributor page (one entry per page, so each
  // page's sidebar link lights up).
  // All Chain Mandates / Chain Authorizations buttons on every distributor page.
  ...DISTRIBUTOR_PAGES.map((d) => ({
    id: `feature:dist-chain-lists-${d.slug}`,
    page: distributorHref(d.slug),
    label: `${d.name} page: All Chain Mandates / Chain Authorizations buttons (stores, buying vs missing, export)`,
    added: "2026-10-22",
  })),
  // Files drop box on the Sales Dashboard (2026-11-12, per Chad).
  {
    id: "feature:sales-dashboard-files",
    page: "/sales-dashboard",
    label: "Sales Dashboard: Files box under the quick links — drag and drop files, then preview, download or delete them",
    added: "2026-11-12",
  },
  // Files drop box at the top of every distributor page (2026-11-12, per Chad).
  // Using it on one page clears all.
  ...DISTRIBUTOR_PAGES.map((d) => ({
    id: `feature:dist-files-${d.slug}`,
    page: distributorHref(d.slug),
    label: `${d.name} page: Files box at the top — drag and drop files for ${d.name}, then preview, download or delete them`,
    added: "2026-11-12",
  })),
  // Sales Sheets button at the top of every distributor page (2026-11-10, per
  // Chad) — opens Sales → POS → Sales Sheets. Clicking it on one page clears all.
  ...DISTRIBUTOR_PAGES.map((d) => ({
    id: `feature:dist-sales-sheets-${d.slug}`,
    page: distributorHref(d.slug),
    label: `${d.name} page: Sales Sheets button at the top — opens the FCB / Speakeasy / Sonoma Cider sales sheets`,
    added: "2026-11-10",
  })),
  // Par levels button next to Export in the On Hand block on every distributor
  // page (2026-11-09, per Chad). Markstein: inside the On Hand Inventory pop-up.
  ...DISTRIBUTOR_PAGES.map((d) => ({
    id: `feature:dist-par-levels-${d.slug}`,
    page: distributorHref(d.slug),
    label: `${d.name} page: Par levels button next to Export in the On Hand block — par level, on hand and how far short per product, export`,
    added: "2026-11-09",
  })),
  // Buying accounts (60 days) button on every distributor page (2026-11-04).
  // Not on Coast / Superior — no accounts, button not shown.
  ...DISTRIBUTOR_PAGES.filter((d) => !NO_ACCOUNT_SLUGS.includes(d.slug)).map((d) => ({
    id: `feature:dist-buying-accounts-${d.slug}`,
    page: distributorHref(d.slug),
    label: `${d.name} page: Buying accounts (60 days) button — every account that ordered in the last 60 days and what it bought (also opens from at a glance), export`,
    added: "2026-11-04",
  })),
  // Removed accounts button, far right of each distributor page's header
  // (2026-11-02). Not on Coast / Superior — no accounts, button not shown.
  ...DISTRIBUTOR_PAGES.filter((d) => !NO_ACCOUNT_SLUGS.includes(d.slug)).map((d) => ({
    id: `feature:dist-removed-accounts-${d.slug}`,
    page: distributorHref(d.slug),
    label: `${d.name} page: Removed accounts button — accounts taken off the lists, why, who and when, put back`,
    added: "2026-11-02",
  })),
  // Not on Coast or Superior (Chad, 2026-10-29): they have no accounts, so
  // there's nothing to pick in the search box and the badge could never clear.
  ...DISTRIBUTOR_PAGES.filter((d) => !NO_ACCOUNT_SLUGS.includes(d.slug)).map((d) => ({
    id: `feature:dist-account-search-${d.slug}`,
    page: distributorHref(d.slug),
    label: `${d.name} page: Search accounts box above the stock block (opens the account pop-up)`,
    added: "2026-10-22",
  })),
  {
    id: "feature:dashboard-po-popup",
    page: "/dashboard",
    label: "Dashboard > Open Purchase Orders: click a PO to see its items, amounts and comment",
    added: "2026-10-22",
  },
  {
    id: "feature:dashboard-order-popup",
    page: "/dashboard",
    label: "Dashboard > Distributor Order Values: click an order to see its items and amounts (delivered orders also show their delivery date)",
    added: "2026-10-22",
  },
  {
    id: "feature:rep-route-column",
    page: "/sales-dashboard",
    label: "Route column on Sales Dashboard > Rep activity (maintenance route: accounts checked in this two-month period out of the total)",
    added: "2026-10-22",
  },
  {
    id: "feature:sales-action-items",
    page: "/sales-dashboard",
    label: "Action Items tab on Sales Dashboard (every store missing a Mandate / must-carry item)",
    added: "2026-10-20",
  },
  {
    id: "feature:gap-report-help",
    page: "/sales-dashboard",
    label: "How to read this box on Sales Dashboard > Gap Report (what Carries, Gaps, Mandate, Flex and Not set mean)",
    added: "2026-10-20",
  },
  {
    id: "feature:accounts-export",
    page: "/sales/accounts",
    label: "Export report button on Sales > Accounts > Overview (every filtered account as a spreadsheet)",
    added: "2026-10-19",
  },
  {
    id: "feature:accounts-product-hide",
    page: "/sales/accounts",
    label: "Hide items / Unhide items buttons on Sales > Accounts > Product Lookup (shared list of products we don't make anymore)",
    added: "2026-10-08",
  },
  {
    id: "feature:accounts-product-lookup",
    page: "/sales/accounts",
    label: "Product Lookup tab on Sales > Accounts (cases by product, size, distributor, rep, account and month range)",
    added: "2026-10-08",
  },
  // "feature:ernie-customize" (the old Ernie-only Customize button) was
  // removed 2026-09-29 — that button is gone, replaced by the site-wide one
  // below. Leaving it here would light up the My Ernie AI link forever with
  // nothing on the page to click to clear it.
  {
    id: "feature:site-customize",
    // Lives in the top header on every page, not on one page — no sidebar
    // link matches this, so only the button itself shows New!.
    page: "header",
    label: "Customize button in the top header (per-person colors, text size, font for the whole site)",
    added: "2026-09-29",
  },
  {
    id: "feature:events-google-sync",
    page: "/events",
    label: "Google Calendar button on the Events Calendar (two-way Google sync)",
    added: "2026-09-23",
  },
];

// Fired whenever someone clicks a new feature, so the sidebar clears its
// trail immediately (no page reload).
export const NEW_SEEN_EVENT = "fcb:new-seen";

export function featureIdsOnPage(page: string): string[] {
  return NEW_FEATURES.filter((f) => f.page === page).map((f) => f.id);
}

/** Flagged features under one tab of a page (optionally only those inside, e.g., "designer"). */
export function featureIdsOnTab(page: string, tab: string, inside?: string): string[] {
  return NEW_FEATURES.filter((f) => f.page === page && f.tab === tab && (!inside || f.inside === inside)).map((f) => f.id);
}

// Features that live inside something opened from a page with no tabs (e.g.
// "brand" = a Margin Analysis brand page, opened from the brand cards), so the
// thing that opens it can show New! too (Chad, 2026-12-09: "you ahve put a new
// tag, with nowhere for anyone to know where the new thing is").
export function featureIdsInside(page: string, inside: string): string[] {
  return NEW_FEATURES.filter((f) => f.page === page && f.inside === inside).map((f) => f.id);
}

export function isFlaggedFeature(id: string): boolean {
  return NEW_FEATURES.some((f) => f.id === id);
}

// Distributors section only (2026-11-02, per Chad): "usually when we add
// something in this sub category, its happening to all of them" — the same
// new thing on every distributor page ("feature:dist-<name>-<slug>") clears
// on ALL distributor pages the first time it's clicked on any one of them.
// Returns every flagged id in the same group (just [id] for anything else).
export function featureGroup(id: string): string[] {
  if (!id.startsWith("feature:dist-")) return [id];
  const d = DISTRIBUTOR_PAGES.find((p) => id.endsWith(`-${p.slug}`));
  if (!d) return [id];
  const base = id.slice(0, id.length - d.slug.length);
  const group = DISTRIBUTOR_PAGES.map((p) => base + p.slug).filter(isFlaggedFeature);
  return group.length ? group : [id];
}

// For a button on a page: is it still new for this person, and a dismiss()
// to call from the button's onClick.
export function useNewFeature(id: string): { isNew: boolean; dismiss: () => void } {
  const supabase = useMemo(() => createClient(), []);
  const flagged = isFlaggedFeature(id);
  // Start hidden until we know, so a badge never flashes for someone who
  // already clicked it.
  const [seen, setSeen] = useState<boolean>(true);

  useEffect(() => {
    if (!flagged) return;
    let cancelled = false;
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      // Seen on any distributor page = seen on all of them (featureGroup).
      const { data } = await supabase
        .from("sidebar_new_seen")
        .select("item_id")
        .eq("user_id", user.id)
        .in("item_id", featureGroup(id))
        .limit(1);
      if (!cancelled) setSeen(!!data?.length);
    })().catch(() => {});
    const group = featureGroup(id);
    const onSeen = (e: Event) => {
      if (group.includes((e as CustomEvent<string>).detail)) setSeen(true);
    };
    window.addEventListener(NEW_SEEN_EVENT, onSeen);
    return () => {
      cancelled = true;
      window.removeEventListener(NEW_SEEN_EVENT, onSeen);
    };
  }, [supabase, id, flagged]);

  function dismiss() {
    if (!flagged || seen) return;
    setSeen(true);
    const group = featureGroup(id);
    for (const g of group) window.dispatchEvent(new CustomEvent(NEW_SEEN_EVENT, { detail: g }));
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      await supabase
        .from("sidebar_new_seen")
        .upsert(
          group.map((g) => ({ user_id: user.id, item_id: g })),
          { onConflict: "user_id,item_id", ignoreDuplicates: true },
        );
    })().catch(() => {});
  }

  return { isNew: flagged && !seen, dismiss };
}

// For a TAB (or a link that opens something) on a page: shows New! while any
// feature under it is still new for this person (2026-12-08). It clears by
// itself once every one of those features has been clicked — clicking the
// tab alone doesn't clear it, same as the sidebar page links.
export function useAnyNewFeature(ids: string[]): boolean {
  const supabase = useMemo(() => createClient(), []);
  const key = ids.join("|");
  const [unseen, setUnseen] = useState<string[]>([]);
  useEffect(() => {
    const list = key ? key.split("|").filter(isFlaggedFeature) : [];
    if (!list.length) return;
    let cancelled = false;
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase
        .from("sidebar_new_seen")
        .select("item_id")
        .eq("user_id", user.id)
        .in("item_id", list.flatMap(featureGroup));
      const seen = new Set((data ?? []).map((r: { item_id: string }) => r.item_id));
      if (!cancelled) setUnseen(list.filter((id) => !featureGroup(id).some((g) => seen.has(g))));
    })().catch(() => {});
    const onSeen = (e: Event) => {
      const d = (e as CustomEvent<string>).detail;
      setUnseen((u) => u.filter((id) => !featureGroup(id).includes(d)));
    };
    window.addEventListener(NEW_SEEN_EVENT, onSeen);
    return () => {
      cancelled = true;
      window.removeEventListener(NEW_SEEN_EVENT, onSeen);
    };
  }, [supabase, key]);
  return unseen.length > 0;
}

/** Tab New!: true while anything flagged under page + tab is still new. */
export function useNewOnTab(page: string, tab: string, inside?: string): boolean {
  return useAnyNewFeature(featureIdsOnTab(page, tab, inside));
}
