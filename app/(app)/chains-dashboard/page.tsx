import { redirect } from "next/navigation";
import { getProfile } from "@/lib/getProfile";
import { hasSection } from "@/lib/permissions";
import ChainsDashboardClient from "@/components/ChainsDashboardClient";

// Chains Dashboard (added 2026-12-03, per Chad) — a simple page for the sales
// manager with only chain information: Chains Drop Box, Chain Summary, This
// week, and one page per chain. Same "Sales Dashboard" access (Admin → Users).
// Plan: claude/chains-dashboard-plan.md. SQL: sql/chains_dashboard_files.sql.
export const dynamic = "force-dynamic";

export default async function ChainsDashboardPage() {
  const profile = await getProfile();
  if (!profile || !hasSection(profile.role, profile.sections, "chains_dashboard", profile.is_super_admin)) redirect("/");
  return <ChainsDashboardClient viewerName={profile.full_name?.trim() || null} />;
}
