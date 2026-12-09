import { notFound, redirect } from "next/navigation";
import { getProfile } from "@/lib/getProfile";
import { hasSection } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { BATCH_YIELD_FIRST_YEAR } from "@/lib/appPages";
import BatchYieldClient, { type BatchYieldRow } from "@/components/BatchYieldClient";

// Analytics → Batch Yield Data → <year> (added 2026-12-09, per Chad). Plan:
// claude/batch-yield-data-plan.md. SQL: sql/batch_yield.sql. Gated by the
// "batch_yield" access (Admin → Users; admins have it).
export const dynamic = "force-dynamic";

export default async function BatchYieldYearPage({ params }: { params: Promise<{ year: string }> }) {
  const { year: yearParam } = await params;
  const year = Number(yearParam);
  if (!Number.isInteger(year) || year < BATCH_YIELD_FIRST_YEAR || year > new Date().getFullYear()) notFound();
  const profile = await getProfile();
  if (!profile || !hasSection(profile.role, profile.sections, "batch_yield", profile.is_super_admin)) redirect("/");

  const supabase = await createClient();
  const { data } = await supabase
    .from("batch_yield")
    .select("*")
    .gte("brew_date", `${year}-01-01`)
    .lte("brew_date", `${year}-12-31`)
    .order("brew_date", { ascending: false })
    .order("id", { ascending: false });
  // The newest batch the Ekos sync added (any year) — opening its year page
  // clears the sidebar's New! for it.
  const { data: newest } = await supabase
    .from("batch_yield")
    .select("id, brew_date")
    .eq("source", "ekos")
    .order("added_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1);
  const n = (newest as { id: number; brew_date: string }[] | null)?.[0];
  const newId = n && n.brew_date.startsWith(String(year)) ? `batch-yield-new:${n.id}` : null;

  return <BatchYieldClient year={year} rows={(data as BatchYieldRow[] | null) ?? []} newId={newId} />;
}
