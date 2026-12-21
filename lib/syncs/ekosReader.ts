import type { Browser, Frame, HTTPRequest, Page } from "puppeteer-core";
import { launchBrowser } from "@/lib/ernie/browser";
import type { EkosPurchaseOrder, EkosPoItem } from "@/lib/syncs/ekosPurchaseOrders";
import type { EkosInventoryRow } from "@/lib/syncs/ekosNameMap";
import type { EkosBatch, EkosBatchTask, EkosBomRow, EkosTankMapItem, EkosTaskInputs, EkosTanksRead } from "@/lib/syncs/ekosTanks";
import type { EkosClosedBatch, EkosPackagingRead, EkosPackagingRun } from "@/lib/syncs/ekosPackaging";
import type { EkosIngredientItem } from "@/lib/syncs/ekosIngredients";
import { snap, watchPage } from "@/lib/syncs/snapshots";

// Ekos reader for the Automatic Syncs (Admin → Ekos Sync) — added
// 2026-10-03, Phase 2 of claude/ekos-auto-sync-plan.md.
//
// The app's own server opens a hidden Chromium (same one Ernie's browser
// uses), signs into Ekos with EKOS_USERNAME / EKOS_PASSWORD (set by Chad in
// Vercel — never stored anywhere else), and READS two things:
//   1. Open Purchase Orders (+ each PO's comments and line items)
//   2. Distributor Inventory (every page of the report)
//   3. Tanks (added 2026-10-05): the tank map, the In-Progress batch list,
//      and each in-tank batch's tasks + Fermentation Log readings
//   4. Packaging (added 2026-10-26): every packaging run on each In-Progress
//      batch and each recently Completed batch (lib/syncs/ekosPackaging.ts)
//   5. Ingredient Inventory (added 2026-12-21): Home → Ingredients, every
//      ingredient item's on hand (lib/syncs/ekosIngredients.ts)
// Page layout was read from Ekos on 2026-10-03 (with Chad signed in, read
// only) and is written down in claude/ekos-sync-reference.md. If Ekos
// changes its pages, this stops with a clear error and Chad gets an email —
// it never writes partial data.
//
// READ-ONLY IN EKOS, enforced here: the only request that isn't a plain
// page/data read is the sign-in itself. After sign-in, every non-GET
// request to Ekos is blocked unless it's a data lookup (get/search/list/
// layout); the reader never clicks Edit/Delete/Save, only page arrows.

const EKOS_ORIGIN = "https://app.goekos.com";
const OPEN_PO_LIST_URL = `${EKOS_ORIGIN}/03.00/Purchase_Order?filter=b3a0331c-1e9d-4304-93c0-e2950d2e362b`;
const PO_DETAIL_URL = (guid: string) => `${EKOS_ORIGIN}/03.00/Purchase_Order/${guid}`;
const DISTRIBUTOR_INVENTORY_URL = `${EKOS_ORIGIN}/03.00/distributor_inventory`;
const FACILITY_VIEW_URL = `${EKOS_ORIGIN}/03.00/?tab=Facility%20View`;
// Home → "Ingredients" (read 2026-12-21 in Chad's Chrome, read-only).
const INGREDIENTS_URL = `${EKOS_ORIGIN}/03.00/Item?filter=0012c225-f5c0-e311-ab85-d4ae5266e0c4&layout=ee7aa81d-32c8-ea11-b489-d4ae5266e0c4`;
const NAV_TIMEOUT_MS = 45_000;

interface EkosSession {
  browser: Browser;
  page: Page;
}

// What went wrong inside the hidden browser — added to a "Timed out"
// error so a failed run says WHY (first live run 2026-10-03 timed out with
// no clue). Only page paths, never query strings or cookies.
const diag = { errors: [] as string[], blocked: [] as string[], httpErrors: [] as string[] };
function pushDiag(list: string[], item: string) {
  if (list.length < 8 && !list.includes(item)) list.push(item);
}

// A normal desktop Chrome identity — some sites refuse to draw their pages
// for a browser that announces itself as "HeadlessChrome".
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36";

let current: Promise<EkosSession> | null = null;


// One signed-in browser shared by both Ekos sources in a run.
export function getEkosSession(): Promise<EkosSession> {
  // A failed sign-in is remembered for the rest of the run (not retried by
  // the second source) so a wrong password can't trigger repeated attempts.
  if (!current) current = openSession();
  return current;
}

export async function closeEkosSession(): Promise<void> {
  const s = current;
  current = null;
  if (!s) return;
  try {
    (await s).browser.close().catch(() => {});
  } catch {
    // never opened — nothing to close
  }
}

async function openSession(): Promise<EkosSession> {
  const username = process.env.EKOS_USERNAME?.trim();
  const password = process.env.EKOS_PASSWORD;
  if (!username || !password) {
    throw new Error("Ekos sign-in isn't set up: EKOS_USERNAME and EKOS_PASSWORD need to be added in Vercel.");
  }

  const browser = await launchBrowser();
  try {
    const page = (await browser.pages())[0] ?? (await browser.newPage());
    page.setDefaultNavigationTimeout(NAV_TIMEOUT_MS);
    page.setDefaultTimeout(NAV_TIMEOUT_MS);

    await page.setUserAgent(USER_AGENT);
    // ROOT CAUSE of the PO-items failures (found from the snapshot run,
    // 2026-10-03): Ekos's sign-in page records the screen size and platform
    // (hidden fields hidScreenWidth / hidScreenHeight / hidPlatform), and
    // Ekos then serves its older screens in a small-screen "card" layout —
    // the PO Items list had no header row, one card per item. A hidden
    // browser reports a small screen and a Linux platform. Report a normal
    // 1920×1080 Windows desktop, the same as Chad's Chrome sends.
    // Screen size via Chrome's own device settings (applies to every frame);
    // platform via a small script that runs before Ekos's own scripts.
    const cdp = await page.createCDPSession();
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1568,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
      screenWidth: 1920,
      screenHeight: 1080,
    });
    await page.evaluateOnNewDocument(
      "try{Object.defineProperty(navigator,'platform',{get:()=>'Win32'});Object.defineProperty(navigator,'maxTouchPoints',{get:()=>0});}catch(e){}",
    );
    diag.errors.length = 0;
    diag.blocked.length = 0;
    diag.httpErrors.length = 0;

    let signedIn = false;
    await page.setRequestInterception(true);
    page.on("request", (req: HTTPRequest) => {
      if (!isAllowedRequest(req, signedIn)) {
        try {
          const u = new URL(req.url());
          if (isEkosHost(u.hostname)) pushDiag(diag.blocked, `${req.method()} ${u.hostname}${safePath(u.pathname)}`);
        } catch {
          // ignore
        }
        req.abort("blockedbyclient").catch(() => {});
        return;
      }
      req.continue().catch(() => {});
    });
    page.on("pageerror", (err) => pushDiag(diag.errors, String((err as Error)?.message ?? err).slice(0, 160)));
    page.on("response", (res) => {
      try {
        const u = new URL(res.url());
        if (res.status() >= 400 && isEkosHost(u.hostname)) pushDiag(diag.httpErrors, `${res.status()} ${safePath(u.pathname)}`);
      } catch {
        // ignore
      }
    });
    page.on("dialog", (d) => d.dismiss().catch(() => {}));

    watchPage(page);
    await page.goto(`${EKOS_ORIGIN}/`, { waitUntil: "networkidle2" });
    await snap(page, "Ekos sign-in page");
    const hasForm = await page.$("#txtUsername");
    if (!hasForm || !(await page.$("#txtPassword")) || !(await page.$("#btnLogin"))) {
      throw new Error("Ekos's sign-in page looks different than expected — the reader needs an update.");
    }
    await page.$eval("#txtUsername", (el) => ((el as HTMLInputElement).value = ""));
    await page.type("#txtUsername", username);
    await page.type("#txtPassword", password);
    await Promise.all([
      page.waitForNavigation({ waitUntil: "networkidle2" }).catch(() => null),
      page.click("#btnLogin"),
    ]);
    // Give a slow sign-in a few more seconds to land on the app.
    for (let i = 0; i < 20 && !page.url().includes("/03.00/"); i++) await sleep(500);
    if (!page.url().includes("/03.00/")) {
      const stillLogin = await page.$("#txtPassword");
      throw new Error(
        stillLogin
          ? "Ekos sign-in failed — check EKOS_USERNAME / EKOS_PASSWORD in Vercel (password changed?)."
          : `Ekos sign-in landed somewhere unexpected (${new URL(page.url()).pathname}) — the reader needs an update.`,
      );
    }
    signedIn = true;
    // Sign-in is only finished once Ekos's app has its session key (the
    // "token" cookie) — wait for it so the first page read isn't bounced
    // back to the sign-in page.
    const tokenDeadline = Date.now() + 25_000;
    while (Date.now() < tokenDeadline) {
      const cookies = await page.cookies().catch(() => []);
      if (cookies.some((c) => c.name === "token" && c.value)) break;
      await sleep(500);
    }
    if (!(await page.cookies().catch(() => [])).some((c) => c.name === "token" && c.value)) {
      throw new Error(`Ekos sign-in didn't finish (no session from Ekos).${await describePage(page)}`);
    }
    await snap(page, "Signed in");
    return { browser, page };
  } catch (err) {
    const page = (await browser.pages().catch(() => []))[0];
    if (page) await snap(page, `Sign-in FAILED: ${err instanceof Error ? err.message.slice(0, 120) : ""}`);
    await browser.close().catch(() => {});
    throw err;
  }
}

function isAllowedRequest(req: HTTPRequest, signedIn: boolean): boolean {
  let url: URL;
  try {
    url = new URL(req.url());
  } catch {
    return false;
  }
  if (url.protocol === "data:" || url.protocol === "blob:") return true;
  const method = req.method().toUpperCase();
  const isRead = method === "GET" || method === "HEAD" || method === "OPTIONS";
  // Ekos's pages load scripts from other sites (analytics, help widget) and
  // break if those are missing, so plain loads from anywhere are allowed.
  // Anything that SENDS data elsewhere (tracking beacons) is not.
  if (!isEkosHost(url.hostname)) return isRead;
  if (isRead) return true;
  // Finishing sign-in: right after the sign-in page, Ekos's app trades a
  // one-time code for its session key (POST /API/api/Auth/Code/...). Found
  // from the first live run 2026-10-03 — blocking it left the reader signed
  // out. It's part of signing in, not a change to Ekos data.
  if (url.hostname === "app.goekos.com" && /^\/api\/api\/auth\//i.test(url.pathname)) return true;
  // The sign-in post itself (before signing in only).
  if (!signedIn && url.hostname === "app.goekos.com" && (url.pathname === "/" || /default|login/i.test(url.pathname))) {
    return true;
  }
  // Data lookups some Ekos screens make with POST.
  if (signedIn && /(get|search|list|query|layout|report|filter)/i.test(url.pathname)) return true;
  // Ekos's older screens look data up through "_processors/*.ashx?action=…Get"
  // (e.g. the batch list's projectListGet) — only actions that end in "get".
  if (
    signedIn &&
    /\/_processors\/[a-z_]+\.ashx$/i.test(url.pathname) &&
    /get$/i.test(url.searchParams.get("action") ?? "")
  ) {
    return true;
  }
  // The tank map (Facility View) loads its drawing with an EMPTY POST to
  // "_processors/custom/floorplan.ashx?floorplan=<id>" (and "?action=floorplans"
  // for the list) — found from the first Run now, 2026-10-05, which blocked it
  // and timed out. Only those two, and only with nothing sent.
  if (
    signedIn &&
    /\/_processors\/custom\/floorplan\.ashx$/i.test(url.pathname) &&
    !(req.postData() ?? "").trim() &&
    ([...url.searchParams.keys()].every((k) => k === "floorplan" || /^\d+$/.test(k)) ||
      url.searchParams.get("action") === "floorplans")
  ) {
    return true;
  }
  return false;
}

// Hide one-time sign-in codes from anything written to the run log.
function safePath(path: string): string {
  return /\/auth\//i.test(path) ? path.replace(/(\/auth\/[^/]+\/).*/i, "$1…") : path;
}

function isEkosHost(host: string): boolean {
  return host === "app.goekos.com" || host.endsWith(".goekos-tech.net") || host.endsWith(".goekos.com");
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function num(text: string | null | undefined): number {
  const t = (text ?? "").replace(/[$,\s]/g, "");
  if (!t || t === "-") return 0;
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
}

function datePart(v: unknown): string | null {
  return typeof v === "string" && v.length >= 10 ? v.slice(0, 10) : null;
}

// ---------------------------------------------------------------------------
// Open Purchase Orders
// ---------------------------------------------------------------------------

interface PoListRecord {
  Number?: string;
  PODate?: string;
  ExpectedDeliveryDate?: string;
  TotalCost?: number;
  RowGUID?: string;
  Status?: { DefaultField?: string };
  Vendor?: { DefaultField?: string; Name?: string };
  LastModifiedByID?: { DefaultField?: string };
}

interface PoListPayload {
  totalCount?: number;
  records?: PoListRecord[];
}

export async function readEkosOpenPurchaseOrders(): Promise<EkosPurchaseOrder[]> {
  const { page } = await getEkosSession();

  // The list's data comes from Ekos's own API (GET /API/api/Purchase_Order).
  // The same address serves "All" and "Open", so keep every reply and pick
  // the one that matches what the Open list actually shows on screen.
  const payloads: PoListPayload[] = [];
  const onResponse = async (res: import("puppeteer-core").HTTPResponse) => {
    try {
      const u = new URL(res.url());
      if (u.pathname.toLowerCase() !== "/api/api/purchase_order" || res.status() !== 200) return;
      const body = (await res.json()) as { success?: boolean; responseObject?: PoListPayload };
      if (body?.success && Array.isArray(body.responseObject?.records)) payloads.push(body.responseObject!);
    } catch {
      // not JSON / body unavailable — ignore
    }
  };
  page.on("response", onResponse);
  try {
    await page.goto(OPEN_PO_LIST_URL, { waitUntil: "networkidle2" });
    await snap(page, "Open PO list — just opened");
    // An empty Open list (2026-11-17, per Chad: "there are no open PO's")
    // shows "No Records Found" and no "1-4 of 4" count — it only counts as
    // ready once Ekos's own data for the Open list also says 0.
    await waitFor(async () => {
      const s = await shownPoNumbers(page);
      if (s === null) return false;
      if (s.total === 0) return payloads.some(emptyPayload);
      return true;
    }, "the Open Purchase Orders list");
    await snap(page, "Open PO list — ready");
    // Empty: look once more after a moment, so a list that was still loading
    // is never taken for "no open POs" (that would move every PO to Holding).
    if (((await shownPoNumbers(page)) ?? { total: -1 }).total === 0) await sleep(2000);
  } finally {
    page.off("response", onResponse);
  }

  const shown = (await shownPoNumbers(page)) ?? { numbers: [], total: -1 };
  if (shown.total === 0) {
    if (payloads.some(emptyPayload)) {
      // Confirmed: no open POs in Ekos. The sync moves any PO still open in
      // the app to Holding (same as a PO closing in Ekos).
      return [];
    }
    throw new Error("Ekos showed no open purchase orders but its data didn't confirm it — nothing was changed.");
  }
  if (shown.total < 0) throw new Error("Couldn't read the Open Purchase Orders list in Ekos — nothing was changed.");
  const match = payloads.find(
    (p) => (p.totalCount ?? -1) === shown.total && shown.numbers.every((n) => p.records!.some((r) => r.Number === n)),
  );
  if (!match) throw new Error("Couldn't match Ekos's Open Purchase Orders data to the list on screen — the reader needs an update.");
  const records = match.records ?? [];
  if (records.length !== shown.total) {
    throw new Error(
      `Ekos has ${shown.total} open POs but only ${records.length} came through in one page — nothing was changed (the reader needs paging added).`,
    );
  }

  const out: EkosPurchaseOrder[] = [];
  for (const r of records) {
    if (!r.Number || !r.RowGUID) throw new Error("An Ekos PO came through without a number — nothing was changed.");
    const detail = await readPoDetail(page, r.RowGUID, r.Number);
    out.push({
      ekosPoNumber: r.Number,
      supplier: r.Vendor?.Name || r.Vendor?.DefaultField || detail.fields["Supplier"] || "",
      poDate: datePart(r.PODate),
      expectedDeliveryDate: datePart(r.ExpectedDeliveryDate),
      totalCost: typeof r.TotalCost === "number" ? r.TotalCost : num(detail.fields["Total Cost"]),
      status: r.Status?.DefaultField ?? detail.fields["Status"] ?? null,
      ekosLastModifiedBy: r.LastModifiedByID?.DefaultField ?? null,
      comments: detail.fields["Comments"]?.trim() || null,
      items: detail.items,
    });
  }
  return out;
}

// Numbers visible in the Open list + its "1-4 of 4" total. (On the PO list
// that count is a <span>; on Distributor Inventory it is a <p> — read both.)
// Ekos's data for an empty list: total 0, no records.
function emptyPayload(p: PoListPayload): boolean {
  return (p.records?.length ?? 0) === 0 && (p.totalCount ?? 0) === 0;
}

async function shownPoNumbers(page: Page): Promise<{ numbers: string[]; total: number } | null> {
  return page.evaluate(() => {
    const range = [...document.querySelectorAll("p, span")]
      .map((p) => (p.textContent || "").trim())
      .find((t) => /^\d+-\d+ of \d+$/.test(t) || /^0 of 0$/.test(t));
    const table = document.querySelector("table");
    if (!table) return null;
    // Empty list (2026-11-17): Ekos shows "No Records Found" (a span under
    // the table, checked in Chad's Chrome) and no count.
    if (!range) {
      const empty = [...document.querySelectorAll("td, div, p, span")].some(
        (e) => e.children.length === 0 && (e.textContent || "").trim() === "No Records Found",
      );
      return empty ? { numbers: [], total: 0 } : null;
    }
    const numbers = [...table.querySelectorAll("tbody tr")]
      .map((tr) => ((tr as HTMLTableRowElement).cells[0]?.textContent || "").trim())
      .filter(Boolean);
    return { numbers, total: Number(range.split(" of ")[1]) };
  });
}

// A PO's own page shows Ekos's older ("classic") screen inside a frame:
// label/value rows (Supplier, Comments, Status…) and the PO Items table.
async function readPoDetail(
  page: Page,
  guid: string,
  number: string,
): Promise<{ fields: Record<string, string>; items: EkosPoItem[] }> {
  await page.goto(PO_DETAIL_URL(guid), { waitUntil: "networkidle2" });
  await snap(page, `PO ${number} — just opened`);
  let frame: Frame | undefined;
  await waitFor(async () => {
    frame = page
      .frames()
      .find((f) => /default\.aspx/i.test(f.url()) && f.url().toLowerCase().includes(guid.toLowerCase()));
    if (!frame) return false;
    // Ekos fills the PO Items list in after the page appears — wait until its
    // header row (Item / Quantity Ordered / Total Item Cost) is actually there.
    const state = await frame
      .evaluate(() => {
        const t = document.querySelector("table[id*='po_items']") as HTMLTableElement | null;
        if (!t || !t.rows.length) return "waiting";
        const h = [...t.rows[0].cells].map((c) => (c.textContent || "").replace(/\s+/g, " ").trim().toUpperCase());
        if (h.includes("ITEM") && h.includes("QUANTITY ORDERED") && h.includes("TOTAL ITEM COST")) return "ready";
        // Small-screen "card" layout: one cell per item, labels inside.
        if (t.rows[0].cells.length === 1 && /Item Number/i.test(t.rows[0].textContent || "")) return "cards";
        return "waiting";
      })
      .catch(() => "waiting");
    if (state === "cards") {
      throw new StopWaiting(
        `Ekos showed PO ${number}'s items in its small-screen layout, which the reader can't read — nothing was changed.`,
      );
    }
    return state === "ready";
  }, `PO ${number}'s item list`);

  await snap(page, `PO ${number} — items ready`);
  const data = await frame!.evaluate(() => {
    const fields: Record<string, string> = {};
    for (const tr of document.querySelectorAll("tr")) {
      const cells = (tr as HTMLTableRowElement).cells;
      if (cells.length === 2 && !cells[0].querySelector("table")) {
        const label = (cells[0].textContent || "").replace(/\s+/g, " ").replace(/[:*]/g, "").trim();
        const full = (cells[1].innerText || "").trim();
        // Dates show a helper line under them ("Yesterday") — keep the first
        // line only; Comments keep every line.
        if (label && !(label in fields)) fields[label] = label === "Comments" ? full : full.split("\n")[0].trim();
      }
    }
    const table = document.querySelector("table[id*='po_items']") as HTMLTableElement | null;
    const headers = table
      ? [...table.rows[0].cells].map((c) => (c.textContent || "").replace(/\s+/g, " ").trim().toUpperCase())
      : [];
    const rows = table ? [...table.rows].slice(1).map((r) => [...r.cells].map((c) => (c.textContent || "").trim())) : [];
    const countText = (document.body.innerText.match(/\((\d+) items?\)/) || [])[1] ?? null;
    return { fields, headers, rows, itemCount: countText === null ? null : Number(countText) };
  });

  const col = (name: string) => data.headers.indexOf(name);
  const iItem = col("ITEM");
  const iQty = col("QUANTITY ORDERED");
  const iTotal = col("TOTAL ITEM COST");
  if (iItem < 0 || iQty < 0 || iTotal < 0) {
    throw new Error(
      `PO ${number}'s item list looks different than expected — the reader needs an update. Nothing was changed. [Details: columns seen: ${data.headers.join(" | ") || "none"}]`,
    );
  }
  const rows = data.rows.filter((r) => r.length > iTotal && r[iItem]);
  if (data.itemCount !== null && data.itemCount !== rows.length) {
    throw new Error(
      `PO ${number} has ${data.itemCount} items but only ${rows.length} were readable (more than one page) — nothing was changed.`,
    );
  }
  const items: EkosPoItem[] = rows.map((r) => {
    const quantity = num(r[iQty]);
    const lineTotal = num(r[iTotal]);
    return {
      itemName: r[iItem],
      quantity,
      lineTotal,
      unitCost: quantity > 0 ? Math.round((lineTotal / quantity) * 10000) / 10000 : null,
    };
  });
  return { fields: data.fields, items };
}

// ---------------------------------------------------------------------------
// Distributor Inventory (Sales & Distribution → Distributor Inventory)
// ---------------------------------------------------------------------------

export async function readEkosDistributorInventory(): Promise<EkosInventoryRow[]> {
  const { page } = await getEkosSession();
  await page.goto(DISTRIBUTOR_INVENTORY_URL, { waitUntil: "networkidle2" });
  await snap(page, "Distributor Inventory — just opened");
  let range = await waitForInventoryPage(page, null, "the Distributor Inventory report");

  // The report remembers the last page viewed — go back to page 1 first.
  for (let i = 0; i < 50; i++) {
    const moved = await page.evaluate(clickPager, "prev");
    if (!moved) break;
    range = await waitForInventoryPage(page, range, "the previous page of the Distributor Inventory report");
  }

  const all: string[][] = [];
  let headers: string[] = [];
  let total = 0;
  for (let i = 0; i < 100; i++) {
    const pageData = await page.evaluate(() => {
      const table = document.querySelector("table") as HTMLTableElement;
      const headers = [...table.querySelectorAll("thead th")].map((th) => (th.textContent || "").trim());
      const rows = [...table.querySelectorAll("tbody tr")].map((r) =>
        [...(r as HTMLTableRowElement).cells].map((c) => (c as HTMLElement).innerText.trim()),
      );
      const range = [...document.querySelectorAll("p, span")]
        .map((p) => (p.textContent || "").trim())
        .filter((t) => /^\d+-\d+ of \d+$/.test(t))
        .pop();
      return { headers, rows, range: range ?? "" };
    });
    headers = pageData.headers;
    total = Number(pageData.range.split(" of ")[1] || 0);
    all.push(...pageData.rows);
    const moved = await page.evaluate(clickPager, "next");
    if (!moved) break;
    range = await waitForInventoryPage(page, range, "the next page of the Distributor Inventory report");
  }

  const iDist = headers.indexOf("Distributor");
  const iItem = headers.indexOf("Item");
  const iOnHand = headers.indexOf("On Hand");
  const iRate = headers.indexOf("Projected Daily Rate of Sales");
  if (iDist < 0 || iItem < 0 || iOnHand < 0 || iRate < 0) {
    throw new Error("Ekos's Distributor Inventory report columns look different than expected — the reader needs an update.");
  }
  if (total === 0 || all.length !== total) {
    throw new Error(`Read ${all.length} of ${total} Distributor Inventory rows from Ekos — nothing was changed.`);
  }
  return all.map((r) => ({
    distributor: r[iDist],
    item: r[iItem],
    onHand: num(r[iOnHand]),
    rateOfSale: num(r[iRate]),
  }));
}

// ---------------------------------------------------------------------------
// Ingredient Inventory (Home → Ingredients) — added 2026-12-21
// ---------------------------------------------------------------------------
// The list's data comes from Ekos's own API (GET /API/api/Item — checked in
// Chad's Chrome: a plain GET, 25 rows per page, "1-25 of 235"). Each page's
// reply has page, totalCount and records (Title, ItemNumber,
// InventoryQuantity, QuantityReserved, QuantityAvailable, UOM.DefaultField,
// IngredientCategory.DefaultField). Every page is read with the arrows, and
// the run stops (nothing changed) unless every item came through.

interface ItemListRecord {
  Title?: string;
  ItemNumber?: string;
  InventoryQuantity?: number | null;
  QuantityReserved?: number | null;
  QuantityAvailable?: number | null;
  UOM?: { DefaultField?: string } | null;
  IngredientCategory?: { DefaultField?: string } | null;
}

interface ItemListPayload {
  page?: number;
  totalCount?: number;
  records?: ItemListRecord[];
}

export async function readEkosIngredients(): Promise<EkosIngredientItem[]> {
  const { page } = await getEkosSession();

  const byPage = new Map<number, ItemListRecord[]>();
  let totalCount = -1;
  const onResponse = async (res: import("puppeteer-core").HTTPResponse) => {
    try {
      const u = new URL(res.url());
      if (u.pathname.toLowerCase() !== "/api/api/item" || res.status() !== 200) return;
      const body = (await res.json()) as { success?: boolean; responseObject?: ItemListPayload };
      const p = body?.responseObject;
      if (body?.success && p && Array.isArray(p.records) && typeof p.page === "number") {
        byPage.set(p.page, p.records);
        if (typeof p.totalCount === "number") totalCount = p.totalCount;
      }
    } catch {
      // not JSON / body unavailable — ignore
    }
  };
  page.on("response", onResponse);
  try {
    await page.goto(INGREDIENTS_URL, { waitUntil: "networkidle2" });
    await snap(page, "Ingredients — just opened");
    let range = await waitForInventoryPage(page, null, "the Ingredients list");

    // The list can remember the last page viewed — go back to page 1 first.
    for (let i = 0; i < 50; i++) {
      const moved = await page.evaluate(clickPager, "prev");
      if (!moved) break;
      range = await waitForInventoryPage(page, range, "the previous page of the Ingredients list");
    }
    for (let i = 0; i < 100; i++) {
      const moved = await page.evaluate(clickPager, "next");
      if (!moved) break;
      range = await waitForInventoryPage(page, range, "the next page of the Ingredients list");
    }
    // The last page's data can land a moment after its rows are drawn.
    const shownTotal = Number(range.split(" of ")[1] || 0);
    await waitFor(
      async () => [...byPage.values()].reduce((n, r) => n + r.length, 0) >= shownTotal,
      "the Ingredients list data",
      15_000,
    );
    await snap(page, "Ingredients — all pages read");
  } finally {
    page.off("response", onResponse);
  }

  const records = [...byPage.values()].flat();
  if (totalCount <= 0 || records.length !== totalCount) {
    throw new Error(`Read ${records.length} of ${totalCount} Ekos ingredient items — nothing was changed.`);
  }

  // Same item name twice (shouldn't happen) → one row, amounts added together.
  const out = new Map<string, EkosIngredientItem>();
  for (const r of records) {
    const name = (r.Title ?? "").trim();
    if (!name) continue;
    const prev = out.get(name);
    const item: EkosIngredientItem = {
      itemName: name,
      itemNumber: r.ItemNumber?.trim() || null,
      category: r.IngredientCategory?.DefaultField?.trim() || null,
      uom: r.UOM?.DefaultField?.trim() || null,
      onHand: Number(r.InventoryQuantity) || 0,
      reserved: Number(r.QuantityReserved) || 0,
      available: Number(r.QuantityAvailable) || 0,
    };
    if (prev) {
      prev.onHand += item.onHand;
      prev.reserved += item.reserved;
      prev.available += item.available;
    } else {
      out.set(name, item);
    }
  }
  return [...out.values()];
}

// Waits until a Distributor Inventory page has really finished drawing.
// After an arrow click Ekos shows a 1-row "loading" table with no
// "26-50 of 97" label for about a second. The old fixed 0.8 s pause read
// that loading row on a slow morning → "Read 26 of 0" (2026-10-15). Now:
// wait until the label is back, shows a different page than before
// (`notRange`), and the number of rows matches it (e.g. 26-50 → 25 rows).
async function waitForInventoryPage(page: Page, notRange: string | null, what: string): Promise<string> {
  let ready = "";
  await waitFor(async () => {
    const state = await page.evaluate(() => {
      const range =
        [...document.querySelectorAll("p, span")]
          .map((p) => (p.textContent || "").trim())
          .filter((t) => /^\d+-\d+ of \d+$/.test(t))
          .pop() ?? "";
      return { range, rows: document.querySelectorAll("table tbody tr").length };
    });
    if (!state.range || state.range === notRange) return false;
    const m = state.range.match(/^(\d+)-(\d+) of (\d+)$/);
    if (!m || state.rows !== Number(m[2]) - Number(m[1]) + 1) return false;
    ready = state.range;
    return true;
  }, what);
  return ready;
}

// ---------------------------------------------------------------------------
// Tanks (added 2026-10-05) — claude/tank-sync-plan.md
// ---------------------------------------------------------------------------

export async function readEkosTanks(): Promise<EkosTanksRead> {
  const { page } = await getEkosSession();
  const { map, frame } = await readTankMap(page);
  const batches = await readInProgressBatches(frame, map);
  return { map, batches };
}

// Home → Facility View: Ekos's tank map, drawn in its older screen (a frame).
// Each spot: title (FV16), then lines like "18.662471 bbl", "NPT", "1295".
// (Its red dashed border is read too, but the Tanks page works out overdue
// from task due dates instead — Chad, 2026-10-05.)
async function readTankMap(page: Page): Promise<{ map: EkosTankMapItem[]; frame: Frame }> {
  await page.goto(FACILITY_VIEW_URL, { waitUntil: "networkidle2" });
  await snap(page, "Tank map — just opened");
  // Ekos draws the map in two steps: the rooms (SILO, Cold Storage #1, BK,
  // MT…) about a second before the FV tanks. Reading as soon as a few spots
  // showed up sometimes caught only the rooms → "didn't show any FV tanks"
  // (2026-10-14 11:11, 2026-10-15 4:40). Now: wait until the map has FV
  // tanks AND its spot count is the same on two checks in a row.
  let frame: Frame | undefined;
  let lastCount = -1;
  await waitFor(async () => {
    for (const f of page.frames()) {
      const s = await f
        .evaluate(() => {
          const items = [...document.querySelectorAll(".floorplanItemOuter")];
          const fv = items.filter((el) =>
            /^FV/i.test((el.querySelector(".floorplanItemTitle")?.textContent || "").trim()),
          ).length;
          return { n: items.length, fv };
        })
        .catch(() => ({ n: 0, fv: 0 }));
      if (s.n >= 5 && s.fv > 0) {
        const steady = s.n === lastCount;
        lastCount = s.n;
        if (steady) {
          frame = f;
          return true;
        }
        return false;
      }
    }
    return false;
  }, "the tank map (Facility View) to finish drawing");
  await snap(page, "Tank map — ready");

  const raw = await frame!.evaluate(() =>
    [...document.querySelectorAll(".floorplanItemOuter")].map((el) => {
      const titleEl = el.querySelector("div.floorplanItemTitle") ?? el.querySelector(".floorplanItemTitle");
      const lines = [...el.querySelectorAll("p")].map((p) => (p.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean);
      const border = el.querySelector(".floorplanItemBorder") as HTMLElement | null;
      const bs = border ? getComputedStyle(border) : null;
      return {
        title: (titleEl?.textContent || "").replace(/\s+/g, " ").trim(),
        lines,
        borderStyle: bs ? bs.borderTopStyle : "",
        borderColor: bs ? bs.borderTopColor : "",
        fill: bs ? bs.backgroundColor : "", // the circle's fill color lives on the border element
      };
    }),
  );

  const toHex = (rgb: string): string | null => {
    const m = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return null;
    return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("").toUpperCase();
  };

  const items: EkosTankMapItem[] = [];
  for (const r of raw) {
    // The title line can repeat inside the <p> list — drop it.
    const name = r.title || r.lines[0] || "";
    if (!name) continue;
    const rest = r.lines.filter((l) => l !== name && !/^empty$/i.test(l));
    const volLine = rest.find((l) => /^[\d.]+\s*bbl$/i.test(l));
    const after = volLine ? rest.slice(rest.indexOf(volLine) + 1) : [];
    items.push({
      name,
      volumeBbl: volLine ? num(volLine.replace(/bbl/i, "")) : 0,
      productCode: after[0] ?? null,
      batchTitle: after.slice(1).join(" ") || null,
      color: volLine ? toHex(r.fill) : null,
      overdue: r.borderStyle === "dashed" && /rgb\(255,\s*0,\s*0\)/.test(r.borderColor),
    });
  }
  if (!items.some((i) => /^FV/i.test(i.name))) {
    throw new Error("Ekos's tank map didn't show any FV tanks — the reader needs an update. Nothing was changed.");
  }
  return { map: items, frame: frame! };
}

interface ProjectListRecord {
  rowguid?: string;
  relatedObject?: string;
  relatedRecord?: string;
  title?: string;
  statusTitle?: string;
  productTitle?: string;
  startDate?: string;
  endDate?: string; // added 2026-10-26 (packaging: when a Completed batch was closed)
  locations?: string;
  units?: number;
}

// Production → Production Batches data, looked up straight from Ekos's
// older-screen frame (the tank map's), the same lookup Ekos's batch screen
// makes: POST _processors/projectdashboard.ashx?action=projectListGet.
// (The batch screen itself doesn't draw in the hidden browser — Ekos fails
// to send it one of its script files — found from Run now 2026-10-05.)
//   1. Sent "{}" → Ekos answers with Chad's saved filter (it shows Completed).
//   2. Same filter with only In-Progress (Non-Aging + Aging) ticked, up to 500
//      rows, sent the way Ekos's own screen sends it (form content type —
//      Ekos ignores the filter otherwise). Chad's saved filter isn't changed
//      (checked 2026-10-05).
async function readInProgressBatches(frame: Frame, map: EkosTankMapItem[]): Promise<EkosBatch[]> {
  const base = new URL(frame.url()).pathname.replace(/\/default\.aspx$/i, "");
  const call = async (method: "GET" | "POST", path: string, body?: string, form = false): Promise<unknown> => {
    const text = await frame.evaluate(
      async (url: string, m: string, b: string | null, f: boolean) => {
        const r = await fetch(url, {
          method: m,
          credentials: "include",
          ...(b !== null ? { body: b } : {}),
          ...(f ? { headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" } } : {}),
        });
        return r.ok ? r.text() : `__HTTP_${r.status}`;
      },
      `${base}/_processors/${path}${path.includes("?") ? "&" : "?"}${Math.floor(Math.random() * 1e5)}`,
      method,
      body ?? null,
      form,
    );
    if (text.startsWith("__HTTP_")) throw new Error(`Ekos refused a batch lookup (${text.slice(7)}) — nothing was changed.`);
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Ekos answered a batch lookup with something other than data — the reader needs an update. Nothing was changed.`);
    }
  };
  const getJson = (path: string) => call("GET", path);

  const LIST = "projectdashboard.ashx?action=projectListGet&sortKey=date&direction=desc";
  const saved = (await call("POST", LIST, "{}")) as { projectFilter?: { batchStatus?: { title?: string; isChecked?: boolean }[] } & Record<string, unknown> };
  const filter = saved?.projectFilter;
  if (!filter || !Array.isArray(filter.batchStatus) || !filter.batchStatus.some((s) => /^In-Progress/i.test(s.title ?? ""))) {
    throw new Error("Ekos's batch-list filter looks different than expected — the reader needs an update. Nothing was changed.");
  }
  for (const s of filter.batchStatus) s.isChecked = /^In-Progress/i.test(s.title ?? "");
  filter.rowIndex = 0;
  filter.rowsReturned = 500;
  filter.searchString = "";
  const reply = (await call("POST", LIST, JSON.stringify(filter), true)) as {
    projectList?: ProjectListRecord[];
    projectTotalCount?: { totalCount?: number } | number;
  };
  if (!Array.isArray(reply?.projectList)) {
    throw new Error("Ekos's In-Progress batch list came back in a shape the reader doesn't know — nothing was changed.");
  }
  const records = reply.projectList;
  const total = typeof reply.projectTotalCount === "number" ? reply.projectTotalCount : Number(reply.projectTotalCount?.totalCount ?? records.length);
  if (records.length !== total) {
    throw new Error(`Ekos has ${total} In-Progress batches but only ${records.length} came through — nothing was changed.`);
  }
  if (records.some((r) => !/^In-Progress/i.test(r.statusTitle ?? ""))) {
    throw new Error("Ekos's batch list didn't switch to In-Progress batches — the reader needs an update. Nothing was changed.");
  }
  const list = { records };

  // "See Batch Details" costs (2026-10-05): Ekos's "Batch - Bill of
  // Materials" report (Chad's choice), read once for every batch.
  const bom = await readBillOfMaterials(frame, base);

  const onMap = new Set(map.map((m) => m.name.toUpperCase()));
  const out: EkosBatch[] = [];
  for (const r of list.records) {
    const locations = (r.locations ?? "").split(",").map((l) => l.trim()).filter(Boolean);
    const inTank = locations.filter((l) => onMap.has(l.toUpperCase()));
    if (!inTank.length || !r.rowguid) continue; // not sitting in a tank (old/finished batches Ekos still lists)
    const g = encodeURIComponent(r.rowguid);
    const project = (await getJson(
      `project.ashx?action=project_get&projectguid=${g}&relatedobject=${encodeURIComponent(r.relatedObject ?? "")}&record=${encodeURIComponent(r.relatedRecord ?? "")}&task=null&filter=null`,
    )) as {
      tasks?: { rowguid?: string; title?: string; status_title?: string; start_date?: string; end_date?: string; is_overdue?: boolean; parent_task?: string }[];
    };
    if (!Array.isArray(project?.tasks)) {
      throw new Error(`Batch ${r.title}'s tasks came back in a shape the reader doesn't know — nothing was changed.`);
    }
    const logs = (await getJson(`projectOverview.ashx?action=fermentation_log_entries_get&project=${g}`)) as
      | { date?: string; temperature?: number | null; abv?: number | null }[]
      | null;
    const tasks: EkosBatchTask[] = project.tasks
      .filter((t) => !t.parent_task)
      .map((t) => ({
        title: (t.title ?? "").trim(),
        status: t.status_title ?? "",
        date: usDate(t.start_date) ?? usDate(t.end_date),
        due: usDate(t.end_date) ?? usDate(t.start_date),
        overdue: !!t.is_overdue,
      }))
      .filter((t) => t.title);
    const fermLogs = (Array.isArray(logs) ? logs : [])
      .map((l) => ({ at: usDateTime(l.date), tempF: typeof l.temperature === "number" ? l.temperature : null }))
      .sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));

    // Yield = every turn's Produced (bbl brewed). ABV = newest Fermentation
    // Log that has one (Ekos stores 0.0735 for 7.35 %).
    const turns = (await getJson(`projectOverview.ashx?action=turn_entries_get&project=${g}`)) as
      | { produced_units?: { value?: number | null } | null }[]
      | null;
    const produced = (Array.isArray(turns) ? turns : [])
      .map((t) => t?.produced_units?.value)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    const abvLog = (Array.isArray(logs) ? logs : [])
      .filter((l) => typeof l.abv === "number" && l.abv > 0)
      .sort((a, b) => (usDateTime(b.date) ?? "").localeCompare(usDateTime(a.date) ?? ""))[0];

    // What each task used — only to tell kettle/whirlpool hops (a Turn's
    // steps) from dry hops (later tasks). Log / package / close tasks skipped.
    const batchBom = bom.get(bomKey(r.title ?? "")) ?? null;
    const taskInputs: EkosTaskInputs[] = [];
    if (batchBom && batchBom.some((row) => /hop|pellet|cryo/i.test(row.item))) {
      const byId = new Map(project.tasks.map((t) => [t.rowguid ?? "", t]));
      const isTurn = (t?: { title?: string }) => /^\s*turn\b/i.test(t?.title ?? "");
      const wanted = project.tasks.filter(
        (t) => t.rowguid && !/\blog\b|^\s*package\s*:|^\s*close\s+batch|^\s*dump\b|^\s*transition\b|ready\s+(to|for)\s+packag/i.test(t.title ?? ""),
      );
      for (let i = 0; i < wanted.length; i += 8) {
        const chunk = wanted.slice(i, i + 8);
        const replies = await Promise.all(
          chunk.map(
            (t) =>
              getJson(`project.ashx?action=requirements_get&task=${encodeURIComponent(t.rowguid!)}`).catch(() => null) as Promise<{
                input_requirements?: { item_title?: string; units?: number; is_wip?: boolean }[];
              } | null>,
          ),
        );
        chunk.forEach((t, k) => {
          const inputs = (replies[k]?.input_requirements ?? [])
            .filter((x) => !x.is_wip && x.item_title && typeof x.units === "number")
            .map((x) => ({ item: x.item_title!.trim(), units: x.units! }));
          if (!inputs.length) return;
          const parent = t.parent_task ? byId.get(t.parent_task) : undefined;
          taskInputs.push({ kettle: isTurn(t) || isTurn(parent) || /kettle|whirlpool|boil/i.test(t.title ?? ""), inputs });
        });
      }
    }

    out.push({
      title: r.title ?? "",
      productName: r.productTitle ?? "",
      startDate: datePart(r.startDate),
      locations: inTank,
      volumeBbl: typeof r.units === "number" ? r.units : 0,
      tasks,
      fermLogs,
      yieldBbl: produced.length ? produced.reduce((a, v) => a + v, 0) : null,
      abv: abvLog ? Math.round((abvLog.abv as number) * 10000) / 100 : null,
      bom: batchBom,
      taskInputs,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Packaging (added 2026-10-26) — claude/ekos-packaging-inventory-plan.md
// ---------------------------------------------------------------------------

// How far back Completed batches are read. A batch packaged and closed
// between two morning syncs still gets its last runs read; anything older
// has nothing new to add.
const PACKAGING_COMPLETED_DAYS = 21;

interface PackagingEntryRecord {
  task_rowguid?: string;
  item_title?: string;
  type_title?: string;
  status_title?: string;
  date?: string;
  units_packaged?: { value?: number | null } | null;
  wip_units_packaged?: { value?: number | null } | null;
  isplanned?: boolean;
}

// Every packaging run (Date | Item | Quantity | Status — the PACKAGING panel
// on a batch) for every In-Progress batch and every batch Completed in the
// last PACKAGING_COMPLETED_DAYS days. Read with the same lookups Ekos's own
// batch screen makes (projectListGet, packaging_entries_get) — read only.
export async function readEkosPackaging(): Promise<EkosPackagingRead> {
  const { page } = await getEkosSession();
  const { frame } = await readTankMap(page);
  const base = new URL(frame.url()).pathname.replace(/\/default\.aspx$/i, "");
  const call = async (method: "GET" | "POST", path: string, body?: string, form = false): Promise<unknown> => {
    const text = await frame.evaluate(
      async (url: string, m: string, b: string | null, f: boolean) => {
        const r = await fetch(url, {
          method: m,
          credentials: "include",
          ...(b !== null ? { body: b } : {}),
          ...(f ? { headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" } } : {}),
        });
        return r.ok ? r.text() : `__HTTP_${r.status}`;
      },
      `${base}/_processors/${path}${path.includes("?") ? "&" : "?"}${Math.floor(Math.random() * 1e5)}`,
      method,
      body ?? null,
      form,
    );
    if (text.startsWith("__HTTP_")) throw new Error(`Ekos refused a packaging lookup (${text.slice(7)}) — nothing was changed.`);
    try {
      return JSON.parse(text);
    } catch {
      throw new Error("Ekos answered a packaging lookup with something other than data — the reader needs an update. Nothing was changed.");
    }
  };

  const LIST = "projectdashboard.ashx?action=projectListGet&sortKey=date&direction=desc";
  type Filter = { batchStatus?: { title?: string; isChecked?: boolean }[] } & Record<string, unknown>;
  const listBatches = async (statusTest: RegExp, rows: number): Promise<ProjectListRecord[]> => {
    const saved = (await call("POST", LIST, "{}")) as { projectFilter?: Filter };
    const filter = saved?.projectFilter;
    if (!filter || !Array.isArray(filter.batchStatus) || !filter.batchStatus.some((s) => statusTest.test(s.title ?? ""))) {
      throw new Error("Ekos's batch-list filter looks different than expected — the reader needs an update. Nothing was changed.");
    }
    for (const s of filter.batchStatus) s.isChecked = statusTest.test(s.title ?? "");
    filter.rowIndex = 0;
    filter.rowsReturned = rows;
    filter.searchString = "";
    const reply = (await call("POST", LIST, JSON.stringify(filter), true)) as { projectList?: ProjectListRecord[] };
    if (!Array.isArray(reply?.projectList)) {
      throw new Error("Ekos's batch list came back in a shape the reader doesn't know — nothing was changed.");
    }
    if (reply.projectList.some((r) => !statusTest.test(r.statusTitle ?? ""))) {
      throw new Error("Ekos's batch list didn't switch to the asked-for batches — the reader needs an update. Nothing was changed.");
    }
    return reply.projectList;
  };

  const inProgress = await listBatches(/^In-Progress/i, 500);
  // Newest first; a batch's end date is when it was closed.
  const since = new Date(Date.now() - PACKAGING_COMPLETED_DAYS * 864e5).toISOString().slice(0, 10);
  const completed = (await listBatches(/^Completed/i, 150)).filter((r) => (datePart(r.endDate) ?? "") >= since);

  const runs: EkosPackagingRun[] = [];
  const batchesRead: string[] = [];
  const all = [...inProgress, ...completed].filter((r) => r.rowguid);
  for (let i = 0; i < all.length; i += 6) {
    const chunk = all.slice(i, i + 6);
    const replies = await Promise.all(
      chunk.map((b) => call("GET", `projectOverview.ashx?action=packaging_entries_get&project=${encodeURIComponent(b.rowguid!)}`)),
    );
    chunk.forEach((b, k) => {
      const reply = replies[k];
      if (reply !== null && !Array.isArray(reply)) {
        throw new Error(`Batch ${b.title}'s packaging came back in a shape the reader doesn't know — nothing was changed.`);
      }
      batchesRead.push(b.rowguid!);
      for (const e of (reply ?? []) as PackagingEntryRecord[]) {
        if (!e.task_rowguid || !e.item_title) continue;
        runs.push({
          taskRowguid: e.task_rowguid,
          batchGuid: b.rowguid!,
          batchTitle: b.title ?? "",
          itemTitle: e.item_title.trim(),
          typeTitle: e.type_title ?? null,
          status: e.status_title ?? "",
          packagedOn: usDate(e.date) ?? datePart(e.date),
          units: typeof e.units_packaged?.value === "number" ? e.units_packaged.value : 0,
          wipBbl: typeof e.wip_units_packaged?.value === "number" ? e.wip_units_packaged.value : null,
          isPlanned: !!e.isplanned,
        });
      }
    });
  }
  // Batch Yield Data (2026-12-09): for the closed batches, BBL brewed (every
  // turn's Produced) and the Bill of Materials report (ingredient costs).
  // Read only; a failure here is reported, never stops the packaging sync.
  const completedBatches: EkosClosedBatch[] = [];
  let bom: Record<string, { item: string; cost: number }[]> | undefined;
  try {
    for (const b of completed) {
      if (!b.rowguid) continue;
      const turns = (await call("GET", `projectOverview.ashx?action=turn_entries_get&project=${encodeURIComponent(b.rowguid)}`)) as
        | { produced_units?: { value?: number | null } | null }[]
        | null;
      const produced = (Array.isArray(turns) ? turns : [])
        .map((t) => t?.produced_units?.value)
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      const project = (await call(
        "GET",
        `project.ashx?action=project_get&projectguid=${encodeURIComponent(b.rowguid)}&relatedobject=${encodeURIComponent(b.relatedObject ?? "")}&record=${encodeURIComponent(b.relatedRecord ?? "")}&task=null&filter=null`,
      )) as { tasks?: { title?: string; status_title?: string }[] } | null;
      const packages: { item: string; units: number }[] = [];
      for (const t of Array.isArray(project?.tasks) ? project.tasks : []) {
        const m = (t.title ?? "").match(/^\s*Package\s*:\s*(.+?)\s+x\s*([\d.]+)\s*$/i);
        if (!m || !/^completed/i.test(t.status_title ?? "")) continue;
        const units = Number(m[2]);
        if (units > 0) packages.push({ item: m[1].trim(), units });
      }
      completedBatches.push({
        packages,
        guid: b.rowguid,
        title: (b.title ?? "").trim(),
        productName: (b.productTitle ?? "").trim(),
        startDate: datePart(b.startDate),
        closedOn: datePart(b.endDate),
        producedBbl: produced.length ? produced.reduce((a, v) => a + v, 0) : null,
      });
    }
    const bomMap = await readBillOfMaterials(frame, base);
    bom = {};
    for (const [k, rows] of bomMap) bom[k] = rows.map((r) => ({ item: r.item, cost: r.cost }));
  } catch {
    // Batch Yield step reports "couldn't read" when completedBatches/bom are missing.
  }
  return {
    runs,
    batchesRead,
    inProgressCount: inProgress.length,
    completedCount: completed.length,
    completedBatches,
    inProgressTitles: inProgress.map((r) => (r.title ?? "").trim()).filter(Boolean),
    bom,
  };
}

// Same key the Bill of Materials map uses (exported for Batch Yield Data).
export function ekosBomKey(title: string): string {
  return bomKey(title);
}

// Reports → All Reports → "Batch - Bill of Materials" (Chad's choice for the
// "See Batch Details" costs, 2026-10-05 — real costs per batch, even when a
// vendor changes). Ekos draws the report on its server, so a plain page load
// of the older screen returns the whole table (read-only). Rows: a
// "Batch : <name>" group row, then Item | Quantity | UOM | Unit Cost | Total
// Cost (used = negative), then a Totals row. The report's own saved filter
// (Ingredients + Packaging, Completion Date = This Year) is used as is.
// Ekos prints a batch named only with a number with a comma ("1,295").
const BOM_REPORT_ID = "e8aa8d67-5cca-e311-a60a-d4ae5266e0c4";
const BOM_REPORT_OBJECT = "634";

function bomKey(title: string): string {
  let t = title.replace(/\s+/g, " ").trim();
  if (/^[\d,]+(\.\d+)?$/.test(t)) t = t.replace(/,/g, "");
  return t.toUpperCase();
}

const UOM_SHORT: Record<string, string> = {
  "pound(s)": "lb",
  "gallon(s)": "gal",
  "gram(s)": "g",
  "kilogram(s)": "kg",
  "ounce(s)": "oz",
  "each": "each",
  "milliliter(s)": "ml",
  "liter(s)": "L",
  "barrel(s)": "bbl",
};

async function readBillOfMaterials(frame: Frame, base: string): Promise<Map<string, EkosBomRow[]>> {
  const url = `${base}/default.aspx?objectid=${BOM_REPORT_OBJECT}&id=${BOM_REPORT_ID}&readonly=true&action=view&isHybrid=true`;
  const raw = await frame.evaluate(async (u: string) => {
    const r = await fetch(u, { credentials: "include" });
    if (!r.ok) return { error: `HTTP ${r.status}` };
    const doc = new DOMParser().parseFromString(await r.text(), "text/html");
    const out: { batch: string; cells: string[] }[] = [];
    let batch = "";
    let groups = 0;
    for (const tr of doc.querySelectorAll("tr")) {
      const text = (tr.textContent || "").replace(/\s+/g, " ").trim();
      if (tr.classList.contains("grouprow")) {
        groups++;
        const m = text.match(/^Batch\s*:\s*(.+)$/i);
        if (m) batch = m[1].trim();
        else if (/^Product\s*:/i.test(text)) batch = "";
        continue;
      }
      if (!batch || tr.classList.contains("totals_row")) continue;
      const cells = [...tr.children].map((c) => (c.textContent || "").replace(/\s+/g, " ").trim());
      if (cells.length !== 5 || /^item$/i.test(cells[0])) continue;
      out.push({ batch, cells });
    }
    return { rows: out, groups };
  }, url);
  if ("error" in raw) throw new Error(`Ekos's Bill of Materials report didn't load (${raw.error}) — nothing was changed.`);
  if (raw.groups === 0) throw new Error("Ekos's Bill of Materials report came back in a shape the reader doesn't know — nothing was changed.");
  const money = (t: string) => Number(t.replace(/[$,\s]/g, ""));
  const byBatch = new Map<string, EkosBomRow[]>();
  for (const { batch, cells } of raw.rows) {
    const qty = Math.abs(num(cells[1].replace(/,/g, "")));
    const cost = Math.abs(money(cells[4]));
    if (!cells[0] || !Number.isFinite(qty) || !Number.isFinite(cost)) continue;
    const key = bomKey(batch);
    const list = byBatch.get(key) ?? [];
    list.push({ item: cells[0], qty, uom: UOM_SHORT[cells[2].toLowerCase()] ?? cells[2], cost });
    byBatch.set(key, list);
  }
  return byBatch;
}

// "08/13/2026" → "2026-08-13"
function usDate(v: string | undefined | null): string | null {
  const m = (v ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
}

// "6/26/2026 5:00:00 AM" → ISO time (Ekos shows these in Pacific time; the
// date is what matters for "as of").
function usDateTime(v: string | undefined | null): string | null {
  const m = (v ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i);
  if (!m) return null;
  let h = Number(m[4] ?? 0);
  if (m[7]) h = (h % 12) + (/pm/i.test(m[7]) ? 12 : 0);
  const pad = (n: number | string) => String(n).padStart(2, "0");
  return `${m[3]}-${pad(m[1])}-${pad(m[2])}T${pad(h)}:${pad(m[5] ?? 0)}:${pad(m[6] ?? 0)}`;
}

// Runs in the page: clicks the report's previous/next arrow (the first /
// last arrow button next to "1-25 of 95"). Returns false when it's disabled.
function clickPager(direction: string): boolean {
  const label = [...document.querySelectorAll("p, span")]
    .filter((p) => /^\d+-\d+ of \d+$/.test((p.textContent || "").trim()))
    .pop();
  if (!label) return false;
  let box: HTMLElement | null = label.parentElement;
  while (box && box.querySelectorAll("button").length < 3) box = box.parentElement;
  if (!box) return false;
  const arrows = [...box.querySelectorAll("button")].filter((b) => b.querySelector("svg"));
  const btn = (direction === "prev" ? arrows[0] : arrows[arrows.length - 1]) as HTMLButtonElement | undefined;
  if (!btn || btn.disabled) return false;
  btn.click();
  return true;
}

// Thrown from a waitFor check to stop at once with a clear reason.
class StopWaiting extends Error {}

async function waitFor(check: () => Promise<boolean>, what: string, timeoutMs = NAV_TIMEOUT_MS): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      if (await check()) return;
    } catch (err) {
      if (err instanceof StopWaiting) throw err;
    }
    await sleep(500);
  }
  const details = await describePage();
  try {
    const page = current ? (await current).page : null;
    if (page) await snap(page, `TIMED OUT waiting for ${what}`);
  } catch {
    // ignore
  }
  throw new Error(`Timed out waiting for ${what} in Ekos — nothing was changed.${details}`);
}

// Where the hidden browser was stuck, for the run log.
async function describePage(onPage?: Page): Promise<string> {
  const parts: string[] = [];
  try {
    // During sign-in the session isn't finished yet, so the page is passed in.
    const page = onPage ?? (current ? (await current).page : null);
    if (page) {
      const u = new URL(page.url());
      parts.push(`page ${u.pathname}`);
      const text = await page
        .evaluate(() => (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 160))
        .catch(() => "");
      parts.push(text ? `showing "${text}"` : "page was blank");
    }
  } catch {
    // ignore
  }
  if (diag.errors.length) parts.push(`page errors: ${diag.errors.join(" | ")}`);
  if (diag.httpErrors.length) parts.push(`Ekos refused: ${diag.httpErrors.join(", ")}`);
  if (diag.blocked.length) parts.push(`blocked by the reader: ${diag.blocked.join(", ")}`);
  return parts.length ? ` [Details: ${parts.join("; ")}]` : "";
}
