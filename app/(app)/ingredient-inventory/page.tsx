import { redirect } from "next/navigation";
import { getProfile } from "@/lib/getProfile";
import { hasSection } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import IngredientInventoryClient from "@/components/IngredientInventoryClient";
import type { BatchCostRow, IngredientRow } from "@/lib/ingredientInventory";

// Operations → Ingredient Inventory (added 2026-12-21, per Chad). Plan:
// claude/ingredient-inventory-plan.md. SQL: sql/ingredient_inventory.sql.
// Grain / Hops / Yeast on hand from Ekos (the morning Ekos sync fills
// ekos_ingredient_inventory) + What We Can Brew. Gated by the
// "ingredient_inventory" access (Admin → Users; admins have it). Read on the
// server after the access check, like Tanks.
export const dynamic = "force-dynamic";

export default async function IngredientInventoryPage() {
  const profile = await getProfile();
  if (!profile || !hasSection(profile.role, profile.sections, "ingredient_inventory", profile.is_super_admin)) redirect("/");

  const admin = createAdminClient();
  const [{ data: items }, { data: batches }] = await Promise.all([
    admin.from("ekos_ingredient_inventory").select("item_name, category, uom, on_hand, synced_at"),
    admin
      .from("ekos_batch_costs")
      .select("product_name, batch_title, start_date, yield_bbl, ingredient_lines")
      .not("ingredient_lines", "is", null)
      .order("start_date", { ascending: false }),
  ]);

  return (
    <IngredientInventoryClient
      items={(items as IngredientRow[] | null) ?? []}
      batches={(batches as BatchCostRow[] | null) ?? []}
    />
  );
}
