import type { SupabaseClient } from "@supabase/supabase-js";
import type { EkosPackagingRead } from "@/lib/syncs/ekosPackaging";
import { ekosBomKey } from "@/lib/syncs/ekosReader";

// Batch Yield Data (Analytics → Batch Yield Data) — added 2026-12-09, per
// Chad. Plan: claude/batch-yield-data-plan.md. SQL: sql/batch_yield.sql.
//
// Runs inside the "Ekos — Packaging" step (same Ekos read). Chad: "it will
// only pull data from a completed batch, which means a closed batch". For
// every batch Ekos shows as Completed in the last 21 days:
//   - its ".1/.2" parts (e.g. Mango Bomb pulled off a hazy batch) are merged
//     into one row per batch number, the same way Chad's sheet did it;
//   - a batch number with any part still open in Ekos waits until it's closed;
//   - only Completed packaging runs count (19.2oz / 16oz / 12oz cases,
//     1/2 and 1/6 kegs; a 12oz 12-pack box = half a 24-can case);
//   - BBL brewed = every turn's Produced; batch cost = the Bill of Materials
//     ingredients (packaging, labels, kegs and acid left out — same rule as
//     Tanks → See Batch Details); FV = the tank it was in (ekos_batch_costs);
//   - batch_yield_add() (the database) works out yield, prices, costs and
//     margins with the sheet's own math, and never changes a batch already there.

// Ekos product → the product name Batch Yield Data (and Chad's sheet) uses.
const PRODUCT_NAMES: [RegExp, string][] = [
  [/bomb.*mango|mango\s*bomb/i, "Mango Bomb"],
  [/captain\s*hazy|capt\.?\s*save\s*a\s*hop\s*hazy/i, "Capt Hazy"],
  [/save\s*a\s*hop\s*wc|capt\.?\s*wc/i, "Capt WC"],
  [/big\s*daddy/i, "Big Daddy"],
  [/prohibition/i, "Prohibition"],
  [/peachy/i, "Peachy Vibes"],
  [/nectarine/i, "Nectarine Pie"],
  [/juicy/i, "Juicy NE"],
  [/mystic/i, "Mystic Haze"],
  [/hatchet/i, "Hatchet"],
  [/pitchfork/i, "Pitchfork"],
  [/lime\s*:?\s*30|lime\s*thirty/i, "Lime 30"],
  [/metropolis/i, "Metropolis"],
];

// Ingredient cost: Bill of Materials rows minus packaging / labels / kegs /
// acid (the "Leave out" rule from lib/syncs/ekosTanks.ts ITEM_RULES).
const NOT_INGREDIENT =
  /\bWIP\b|\b(labels?|cans?|lids?|kegs?|caps?|collars?|trays?|pak\s*tech|carriers?|boxes|box|cases?|shells?|sleeves?|bottles?|crowns?|cartons?|acid)\b/i;

// "#1306 Captain Hazy" → "1306", "1301 BDIPA.1" → "1301", "CID021.1" → "CID021".
function batchNumber(title: string): string | null {
  const m = title.replace(/^#\s*/, "").match(/^([A-Z]*\d+)/i);
  return m ? m[1].toUpperCase() : null;
}
const isPart = (title: string) => /\.\d+\s*$/.test(title);

function productName(ekos: string): string | null {
  for (const [re, name] of PRODUCT_NAMES) if (re.test(ekos)) return name;
  return null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export async function syncBatchYield(
  admin: SupabaseClient,
  read: EkosPackagingRead,
): Promise<{ added: string[]; issues: string[] }> {
  const issues: string[] = [];
  const added: string[] = [];
  const closed = read.completedBatches;
  if (!closed || !read.bom) {
    issues.push("Batch Yield Data: couldn't read the closed batches' details or Ekos's Bill of Materials report — no batches added this run.");
    return { added, issues };
  }

  const openNumbers = new Set((read.inProgressTitles ?? []).map(batchNumber).filter((n): n is string => !!n));
  const groups = new Map<string, typeof closed>();
  for (const b of closed) {
    const n = batchNumber(b.title);
    if (!n) continue;
    groups.set(n, [...(groups.get(n) ?? []), b]);
  }

  // Fermenter each batch was in (saved by the Tanks step while it was in a tank).
  const titles = closed.map((b) => b.title);
  const { data: tankRows } = titles.length
    ? await admin.from("ekos_batch_costs").select("batch_title, fermenter").in("batch_title", titles)
    : { data: [] as { batch_title: string; fermenter: string | null }[] };
  const fermenterOf = new Map(((tankRows ?? []) as { batch_title: string; fermenter: string | null }[]).map((r) => [r.batch_title, r.fermenter]));

  for (const [num, parts] of groups) {
    if (openNumbers.has(num)) continue; // a part is still open in Ekos — wait until it's closed
    const main = parts.find((p) => !isPart(p.title));
    if (!main) continue; // only a ".1/.2" part is closed; the batch itself isn't

    const guids = new Set(parts.map((p) => p.guid));
    const c = { c19: 0, c16: 0, c12: 0, half: 0, sixth: 0 };
    for (const run of read.runs) {
      if (!guids.has(run.batchGuid) || !/^completed/i.test(run.status) || !(run.units > 0)) continue;
      const item = run.itemTitle;
      if (/19\.2\s*oz/i.test(item)) c.c19 += run.units;
      else if (/16\s*oz/i.test(item)) c.c16 += run.units;
      else if (/12\s*pk\s*box/i.test(item)) c.c12 += run.units / 2; // 12 cans = half a 24-can case
      else if (/12\s*oz/i.test(item)) c.c12 += run.units;
      else if (/1\/2\s*bbl/i.test(item)) c.half += run.units;
      else if (/1\/6\s*bbl/i.test(item)) c.sixth += run.units;
      else issues.push(`Batch Yield Data: batch ${num} — packaging item "${item}" isn't a known package size; left out.`);
    }

    let cost = 0;
    let costFound = false;
    for (const p of parts) {
      const rows = read.bom[ekosBomKey(p.title)];
      if (!rows) continue;
      costFound = true;
      for (const r of rows) if (!NOT_INGREDIENT.test(r.item)) cost += r.cost;
    }
    if (!costFound) issues.push(`Batch Yield Data: batch ${num} isn't in Ekos's Bill of Materials report — added without a batch cost.`);

    const produced = parts.reduce((a, p) => a + (p.producedBbl ?? 0), 0);
    const known = productName(main.productName);
    const product = known ?? (main.productName.trim() || "Unknown");
    if (!known) {
      issues.push(`Batch Yield Data: batch ${num} — Ekos product "${main.productName}" isn't on the product list; saved under that name.`);
    }
    if (!main.startDate) {
      issues.push(`Batch Yield Data: batch ${num} has no start date in Ekos — not added.`);
      continue;
    }

    const { data, error } = await admin.rpc("batch_yield_add", {
      p_key: num,
      p_product: product,
      p_brew: main.startDate,
      p_closed: parts.map((p) => p.closedOn ?? "").sort().pop() || null,
      p_fv: (fermenterOf.get(main.title) ?? "").replace(/^FV\s*/i, "") || null,
      p_ko: produced > 0 ? r2(produced) : null,
      p_c19: c.c19,
      p_c16: c.c16,
      p_c12: c.c12,
      p_half: c.half,
      p_sixth: c.sixth,
      p_cost: costFound ? r2(cost) : null,
    });
    if (error) {
      issues.push(`Batch Yield Data: couldn't add batch ${num} (has sql/batch_yield.sql been run?): ${error.message}`);
      continue;
    }
    if (data === "added") added.push(`${num} ${product}`);
  }
  return { added, issues };
}
