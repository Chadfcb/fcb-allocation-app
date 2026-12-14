import { NextResponse } from "next/server";
import { getProfile } from "@/lib/getProfile";
import { hasSection } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { countOverdueTankTasks, type TankTask } from "@/lib/tankOverdue";

// The red number next to Tanks in the sidebar (2026-12-08, per Chad): how many
// overdue tank tasks there are right now — the same count as "N overdue" in the
// Action items box on the Tanks page (rule in lib/tankOverdue.ts). Tanks access
// only; ekos_tanks is read on the server, never from the browser.
export const dynamic = "force-dynamic";

export async function GET() {
  // Background check (every 5 min + window focus) -- not a real visit, so it
  // doesn't update the person's "Last active" time (2026-12-14).
  const profile = await getProfile({ trackActivity: false });
  if (!profile || !hasSection(profile.role, profile.sections, "tanks", profile.is_super_admin)) {
    return NextResponse.json({ count: 0 });
  }
  const admin = createAdminClient();
  const { data, error } = await admin.from("ekos_tanks").select("volume_bbl, tasks_left");
  if (error || !data) return NextResponse.json({ count: 0 });
  // Today in brewery time, same as the Tanks page.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
  const count = countOverdueTankTasks(data as { volume_bbl: number | null; tasks_left: TankTask[] | null }[], today);
  return NextResponse.json({ count });
}
