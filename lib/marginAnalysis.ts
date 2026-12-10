import type { PriceListPackageKey } from "@/lib/types/db";
import { BASES } from "@/lib/brewPlanner";

// Standard defaults per package format, carried over exactly from the old
// FCB Pricing desktop app. packCost/labor/defaultYield here are used
// whenever a brand's analysis doesn't have its own override for that
// package. Once Cost Per Case (a later Sales phase) ships, packCost/labor
// will likely become live-editable elsewhere and feed in here instead of
// being fixed constants — for now they match what the old app always used.
export interface PackageMeta {
  label: string;
  units: number;
  vol: string;
  packCost: number;
  labor: number;
  defaultYield: number;
  isKeg: boolean;
}

export const PKG_META: Record<PriceListPackageKey, PackageMeta> = {
  "6pk": { label: "6pk", units: 4, vol: "12 oz", packCost: 9.69, labor: 637.29, defaultYield: 344, isKeg: false },
  "4pack": { label: "4pk", units: 6, vol: "16oz", packCost: 11.13, labor: 637.29, defaultYield: 258, isKeg: false },
  single: { label: "Single", units: 12, vol: "19.2oz", packCost: 5.97, labor: 637.29, defaultYield: 431, isKeg: false },
  sixth: { label: "1/6 bbl", units: 1, vol: "5.2g", packCost: 0, labor: 200, defaultYield: 150, isKeg: true },
  half: { label: "1/2 bbl", units: 1, vol: "15.5g", packCost: 0, labor: 200, defaultYield: 50, isKeg: true },
};

export const CAN_KEYS: PriceListPackageKey[] = ["6pk", "4pack", "single"];
export const KEG_KEYS: PriceListPackageKey[] = ["sixth", "half"];

export function fmtDollar(n: number | null | undefined): string {
  return n == null ? "—" : "$" + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function fmtRounded(n: number | null | undefined): string {
  return n == null ? "—" : "$" + Math.round(n).toLocaleString();
}

export function fmtPct(n: number | null | undefined): string {
  return n == null ? "—" : (n * 100).toFixed(1) + "%";
}

export interface PkgCalc {
  ptd: number;
  tax28: number;
  gp$: number;
  gp_pct: number;
  uPrice: number;
  ptc15: number;
  ptc20: number;
  ptc25: number;
  ptc30: number;
}

// Per-package margin math: what you charge the retailer (PTR) vs. what the
// distributor pays you (PTD), and the gross profit / suggested consumer
// pricing that implies.
export function calcPkg(ptr: number, ptd: number, units: number): PkgCalc | null {
  if (!ptr || ptr <= 0) return null;
  if (!ptd || ptd <= 0) return null;
  const tax28 = ptd * 0.28;
  const gp = ptr - ptd;
  const gpPct = gp / ptr;
  const uPrice = ptd / units;
  return {
    ptd,
    tax28,
    gp$: gp,
    gp_pct: gpPct,
    uPrice,
    ptc15: uPrice / 0.85,
    ptc20: uPrice / 0.8,
    ptc25: uPrice / 0.75,
    ptc30: uPrice / 0.7,
  };
}

export interface BatchCalc {
  revenue: number;
  total: number;
  profit: number;
  margin: number;
}

// Full-batch economics for can formats (packaging cost applies).
// packCost is PER CASE (Cost Per Case's packaging total for one case), so it's
// multiplied by the cases in the batch. Fixed 2026-12-09: it used to be added
// once for the whole batch (~$11 instead of ~$11 × 258 cases), which showed
// can batch profit thousands of dollars too high (page and Ernie).
export function calcBatchCan(
  ptd: number,
  yieldCases: number,
  batchCost: number,
  packCost: number,
  labor: number
): BatchCalc {
  const revenue = ptd * yieldCases;
  const total = batchCost + packCost * yieldCases + labor;
  const profit = revenue - total;
  const margin = revenue > 0 ? profit / revenue : 0;
  return { revenue, total, profit, margin };
}

// Full-batch economics for keg formats (no packaging cost line).
export function calcBatchKeg(
  ptd: number,
  yieldKegs: number,
  batchCost: number,
  labor: number
): BatchCalc {
  const revenue = ptd * yieldKegs;
  const total = batchCost + labor;
  const profit = revenue - total;
  const margin = revenue > 0 ? profit / revenue : 0;
  return { revenue, total, profit, margin };
}

// ---------------------------------------------------------------------------
// Margin Analysis rebuild (2026-12-09, per Chad — plan:
// claude/margin-analysis-sliders-plan.md). Everything is based on a 30 BBL
// batch with a 5 BBL loss = 25 BBL packaged (the default yields above already
// equal 25 BBL packaged). Batch cost = ingredients for a 30 BBL batch.
// ---------------------------------------------------------------------------
export const STANDARD_BATCH_BBL = 30;
export const STANDARD_LOSS_BBL = 5;

// What one package's shelf price is counted per.
export const SHELF_UNIT: Record<PriceListPackageKey, string> = {
  "6pk": "6-pack",
  "4pack": "4-pack",
  single: "can",
  sixth: "keg",
  half: "keg",
};

export interface MarginCalc {
  costPer: number; // our cost per case / keg
  profitPer: number; // our profit per case / keg
  ourMargin: number; // 0–1
  toStore: number; // distributor's price to the store, per case / keg
  shelfCase: number; // shelf price for the whole case / keg
  shelfUnit: number; // shelf price per 6-pack / 4-pack / can / keg
  batchProfit: number; // our profit on the whole batch
}

// ourPrice = our price to the distributor; distMargin / storeMargin as 0–1.
export function calcMargins(
  key: PriceListPackageKey,
  costs: { batchCost: number; packCost: number; labor: number; yieldAmt: number },
  ourPrice: number,
  distMargin: number,
  storeMargin: number
): MarginCalc {
  const m = PKG_META[key];
  const y = costs.yieldAmt > 0 ? costs.yieldAmt : m.defaultYield;
  const costPer = costs.batchCost / y + (m.isKeg ? 0 : costs.packCost) + costs.labor / y;
  const profitPer = ourPrice - costPer;
  const toStore = distMargin < 1 ? ourPrice / (1 - distMargin) : 0;
  const shelfCase = storeMargin < 1 ? toStore / (1 - storeMargin) : 0;
  return {
    costPer,
    profitPer,
    ourMargin: ourPrice > 0 ? profitPer / ourPrice : 0,
    toStore,
    shelfCase,
    shelfUnit: shelfCase / m.units,
    batchProfit: profitPer * y,
  };
}

// Our price to the distributor that gives our target margin (0–1).
export function priceForMargin(costPer: number, ourMarginTarget: number): number {
  if (ourMarginTarget >= 1) return 0;
  return Math.round((costPer / (1 - ourMarginTarget)) * 100) / 100;
}

// Which Ekos batches count as a Margin Analysis brand, for "Pull latest batch
// cost from Ekos". Uses the Brew Planner's base-beer list: brands brewed from
// the same base share its batches (Capt Hazy / Juicy / Mystic Haze / Mango
// Bomb = the Captain Hazy base; Big Daddy / Capt WC = the Big Daddy base).
// Ciders are matched one by one (The Hatchet ≠ The Pitchfork). A brand that
// isn't on that list is matched by its own name.
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
export function ekosBatchTest(brandName: string): RegExp {
  const b = squash(brandName);
  for (const base of BASES) {
    for (const br of base.brands) {
      const n = squash(br.name);
      if (!n || !b || !(n.startsWith(b) || b.startsWith(n))) continue;
      return base.key === "CI" ? br.app : base.tank;
    }
  }
  const words = brandName
    .split(/\s+/)
    .filter((w) => w && !/^the$/i.test(w))
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(words.join(".*") || "^$", "i");
}

// Package names, size first and no gallons (Chad, 2026-12-09: "16oz 4pk,
// instead of 4pk 16oz" / "we dont need 5.2g and 15.5g"): 12oz 6pk, 16oz 4pk,
// 19.2oz Single, 1/6 bbl, 1/2 bbl.
export function pkgName(key: PriceListPackageKey): string {
  const m = PKG_META[key];
  return m.isKeg ? m.label : `${m.vol.replace(/\s+/g, "")} ${m.label}`;
}

// The current distributors shown in Margin Analysis's "What's posted now"
// block, in column order (names match abc_price_postings.dist_prices keys).
export const POSTING_DISTRIBUTORS = ["Matagrano", "Markstein", "Mussetter", "Valley Wide", "Superior", "Guardian"];

// ---------------------------------------------------------------------------
// Labor per 30 BBL batch (Chad, 2026-12-09 — claude/margin-labor-notes-2026-12-09.md).
// Pay: John $25, Juan $25, Ruben $20 → average $23.33/hr. Brewing is one
// person (John or Juan) at $25/hr: beer 9 hrs, cider 6 hrs. Canning: 1 person
// 1 hr to set up the line, the crew of 3 empties the tank in 6 hrs, 1 person
// 1 hr to break the line down. Kegging: 1 person, 8 hrs to empty the tank.
// ---------------------------------------------------------------------------
export const LABOR_PAY = { John: 25, Juan: 25, Ruben: 20 } as const;
export const LABOR_AVG_RATE = (LABOR_PAY.John + LABOR_PAY.Juan + LABOR_PAY.Ruben) / 3;
export const BREWER_RATE = 25;
export const CANNING_CREW = 3;

export interface LaborLine {
  step: string;
  who: string;
  hours: number;
  rateLabel: string;
  cost: number;
}

export function laborLines(key: PriceListPackageKey, isCider: boolean): LaborLine[] {
  const avg = LABOR_AVG_RATE;
  const avgLabel = `${fmtDollar(avg)} avg`;
  const brewHours = isCider ? 6 : 9;
  const lines: LaborLine[] = [
    {
      step: isCider ? "Make the cider" : "Brew the beer",
      who: "John or Juan",
      hours: brewHours,
      rateLabel: fmtDollar(BREWER_RATE),
      cost: brewHours * BREWER_RATE,
    },
  ];
  if (PKG_META[key].isKeg) {
    lines.push({ step: "Keg — empty the tank", who: "1 person", hours: 8, rateLabel: avgLabel, cost: 8 * avg });
  } else {
    const crewRate = CANNING_CREW * avg;
    lines.push(
      { step: "Set up the canning line", who: "1 person", hours: 1, rateLabel: avgLabel, cost: avg },
      {
        step: "Can — empty the tank",
        who: `crew of ${CANNING_CREW}`,
        hours: 6,
        rateLabel: `${fmtDollar(crewRate)} (${avgLabel})`,
        cost: 6 * crewRate,
      },
      { step: "Break down the canning line", who: "1 person", hours: 1, rateLabel: avgLabel, cost: avg }
    );
  }
  return lines;
}

export function laborForBatch(key: PriceListPackageKey, isCider: boolean): number {
  return laborLines(key, isCider).reduce((sum, l) => sum + l.cost, 0);
}
