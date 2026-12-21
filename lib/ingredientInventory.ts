// Ingredient Inventory (2026-12-21, per Chad) — the math behind
// Operations → Ingredient Inventory. Plan: claude/ingredient-inventory-plan.md.
//
// On hand comes from Ekos (table ekos_ingredient_inventory, filled by the
// morning Ekos sync). "What We Can Brew" compares the grain on hand with each
// beer's latest Ekos grain bill (ekos_batch_costs.ingredient_lines, saved by
// the Tanks sync), scaled to a 30 BBL batch.

export interface IngredientRow {
  item_name: string;
  category: string | null;
  uom: string | null;
  on_hand: number;
  synced_at: string;
}

export interface BatchCostRow {
  product_name: string | null;
  batch_title: string | null;
  start_date: string | null;
  yield_bbl: number | null;
  ingredient_lines: { key: string; items: { name: string; qty: number; uom: string }[] }[] | null;
}

export type Tab = "grain" | "hops" | "yeast";

// Which tab an Ekos item belongs on. Ekos's own Item Category decides; a few
// grain items have no category in Ekos (Malt Barley Base, Viking Wheat Malt —
// checked 2026-12-21), so those go by their name.
export function tabFor(item: { item_name: string; category: string | null }): Tab | null {
  const c = (item.category ?? "").toLowerCase();
  if (c === "grain") return "grain";
  if (c === "hops") return "hops";
  if (c === "yeasts" || c === "yeast") return "yeast";
  if (c) return null;
  const n = item.item_name.toLowerCase();
  if (/\bhops?\b/.test(n)) return "hops";
  if (/yeast/.test(n)) return "yeast";
  if (maltName(item.item_name) !== item.item_name || /malt|barley|grain/.test(n)) return "grain";
  return null;
}

// Ekos uses different names for the same malt on POs and batches (e.g.
// "Malt Barley Base", "Montana 2 Row", "Briess Brewers Malt (2 Row)" are all
// 2-Row). This puts them under one malt name so the grain on hand can be
// compared with a grain bill. Chad confirmed 2026-12-21: Malt Barley Base =
// 2-Row, Viking Wheat Malt = White Wheat. Anything not matched here keeps its
// own Ekos name (never guessed into another malt).
export function maltName(ekosName: string): string {
  const n = ekosName.toLowerCase();
  if (/midnight/.test(n)) return "Midnight Wheat";
  if (/red\s?x\b/.test(n)) return "Red X";
  if (/cara-?pils/.test(n)) return "Carapils";
  if (/(caramel|crystal)\s*60|\bc-?60\b/.test(n)) return "Caramel 60";
  if (/caramel|crystal/.test(n)) return ekosName;
  if (/vienna/.test(n)) return "Vienna";
  if (/munich/.test(n)) return /light/.test(n) ? "Munich Light" : "Munich";
  if (/\boats?\b/.test(n)) return "Flaked Oats";
  if (/\brice\b/.test(n)) return "Flaked Rice";
  if (/wheat/.test(n)) return /black|chocolate|roast/.test(n) ? ekosName : "White Wheat";
  if (/pils/.test(n)) return "Pilsner";
  if (/2[\s-]?row|barley base|base malt|brewers malt/.test(n)) return "2-Row";
  return ekosName;
}

// Beers that are one brew (claude/brew-planner-plan.md): Big Daddy also covers
// Captain WC; Captain Hazy is the same beer as Juicy and Mystic Haze; Victory
// Vibes is the same beer as Metropolis.
function family(productName: string): { key: string; label: string } {
  const n = productName.toLowerCase();
  if (/big daddy|captain wc|capt\.? wc/.test(n)) return { key: "bd", label: "Big Daddy IPA / Captain WC" };
  if (/captain hazy|capt\.? hazy|juicy|mystic haze/.test(n)) return { key: "hazy", label: "Captain Hazy / Juicy / Mystic Haze" };
  if (/victory vibes|metropolis/.test(n)) return { key: "vv", label: "Victory Vibes / Metropolis" };
  return { key: n.trim(), label: productName.trim() };
}

function toLb(qty: number, uom: string | null | undefined): number {
  const u = (uom ?? "").toLowerCase();
  if (u.startsWith("kg") || u.startsWith("kilogram")) return qty * 2.20462;
  if (u === "g" || u.startsWith("gram")) return qty / 453.592;
  return qty;
}

export interface MaltLine {
  malt: string;
  needPer30: number; // lb for a 30 BBL batch
  onHand: number; // lb
  bblCovered: number;
}

export interface BrewRow {
  key: string;
  beer: string;
  batch: string;
  // null when Ekos has no BBL brewed for the latest batch (can't scale it).
  mostBbl: number | null;
  runsOutFirst: string | null;
  lines: MaltLine[];
}

const BATCH_STEP = 15; // FCB brews 15, 30, 45 or 60 BBL batches.

export function grainOnHandByMalt(items: IngredientRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const i of items) {
    if (tabFor(i) !== "grain" || !(i.on_hand > 0)) continue;
    const malt = maltName(i.item_name);
    m.set(malt, (m.get(malt) ?? 0) + toLb(Number(i.on_hand), i.uom));
  }
  return m;
}

export function whatWeCanBrew(items: IngredientRow[], batches: BatchCostRow[]): BrewRow[] {
  const onHand = grainOnHandByMalt(items);

  // Newest first; per beer, the newest batch that has a grain bill (and, if
  // possible, a BBL brewed so it can be scaled).
  const sorted = [...batches].sort((a, b) => (b.start_date ?? "").localeCompare(a.start_date ?? ""));
  const picked = new Map<string, { label: string; row: BatchCostRow; grain: { name: string; qty: number; uom: string }[] }>();
  for (const b of sorted) {
    if (!b.product_name) continue;
    const grain = (b.ingredient_lines ?? []).find((l) => l.key === "grain")?.items ?? [];
    if (grain.length === 0) continue;
    const f = family(b.product_name);
    const prev = picked.get(f.key);
    const hasYield = Number(b.yield_bbl) > 0;
    if (!prev || (!(Number(prev.row.yield_bbl) > 0) && hasYield)) picked.set(f.key, { label: f.label, row: b, grain });
  }

  const out: BrewRow[] = [];
  for (const [key, { label, row, grain }] of picked) {
    const batch = (row.batch_title ?? "").trim();
    const bbl = Number(row.yield_bbl);
    // Same malt on two lines (e.g. two Pilsners) → added together.
    const need = new Map<string, number>();
    for (const g of grain) {
      const malt = maltName(g.name);
      need.set(malt, (need.get(malt) ?? 0) + toLb(Number(g.qty) || 0, g.uom));
    }
    if (!(bbl > 0)) {
      out.push({ key, beer: label, batch, mostBbl: null, runsOutFirst: null, lines: [] });
      continue;
    }
    const lines: MaltLine[] = [...need.entries()]
      .filter(([, lb]) => lb > 0)
      .map(([malt, lb]) => {
        const needPer30 = (lb * 30) / bbl;
        const have = onHand.get(malt) ?? 0;
        return { malt, needPer30, onHand: have, bblCovered: (have / needPer30) * 30 };
      });
    if (lines.length === 0) continue;
    const worst = lines.reduce((a, c) => (c.bblCovered < a.bblCovered ? c : a));
    out.push({
      key,
      beer: label,
      batch,
      mostBbl: Math.floor(worst.bblCovered / BATCH_STEP) * BATCH_STEP,
      runsOutFirst: worst.malt,
      lines,
    });
  }
  return out.sort((a, b) => a.beer.localeCompare(b.beer));
}
