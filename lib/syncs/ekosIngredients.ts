import type { SupabaseClient } from "@supabase/supabase-js";
import type { SyncSourceRunResult } from "@/lib/syncs/autoSyncs";

// Ingredient Inventory sync (2026-12-21, per Chad: "we are going to need to
// pull the inventory from ekos, ekos is the backbone").
// Plan: claude/ingredient-inventory-plan.md. Table: sql/ingredient_inventory.sql.
//
// The reader (readEkosIngredients in lib/syncs/ekosReader.ts) reads every
// item on Ekos's Home → Ingredients list. This saves them all into
// ekos_ingredient_inventory and removes any item Ekos no longer lists, so the
// table always matches Ekos. The reader only returns when every item came
// through, so a half-read list never gets saved.

export interface EkosIngredientItem {
  itemName: string;
  itemNumber: string | null;
  category: string | null;
  uom: string | null;
  onHand: number;
  reserved: number;
  available: number;
}

export async function syncEkosIngredients(
  admin: SupabaseClient,
  items: EkosIngredientItem[],
): Promise<SyncSourceRunResult> {
  if (items.length === 0) {
    return { syncedCount: 0, issues: ["Ekos's Ingredients list came back empty — nothing was changed."] };
  }
  const syncedAt = new Date().toISOString();
  const rows = items.map((i) => ({
    item_name: i.itemName,
    item_number: i.itemNumber,
    category: i.category,
    uom: i.uom,
    on_hand: i.onHand,
    reserved: i.reserved,
    available: i.available,
    synced_at: syncedAt,
  }));

  const { error } = await admin.from("ekos_ingredient_inventory").upsert(rows, { onConflict: "item_name" });
  if (error) throw new Error(`Saving the ingredient inventory failed: ${error.message}`);

  // Items Ekos no longer lists (deleted or renamed there).
  const { error: delError } = await admin.from("ekos_ingredient_inventory").delete().lt("synced_at", syncedAt);
  const issues = delError ? [`Couldn't remove items Ekos no longer lists: ${delError.message}`] : [];

  const inStock = items.filter((i) => i.onHand > 0).length;
  return {
    syncedCount: items.length,
    issues,
    summary: `${items.length} Ekos ingredient items read, ${inStock} with stock on hand`,
  };
}
