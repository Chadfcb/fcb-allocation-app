import { createAdminClient } from "@/lib/supabase/admin";
import { sendMail } from "@/lib/email/sendMail";
import { recordSyncRun, type SyncTrigger } from "@/lib/syncs/runLog";
import { startSnapshots, stopSnapshots } from "@/lib/syncs/snapshots";
import { syncEkosPurchaseOrders } from "@/lib/syncs/ekosPurchaseOrders";
import { syncEkosDistributorInventory } from "@/lib/syncs/ekosDistributorInventory";
import { translateEkosInventory } from "@/lib/syncs/ekosNameMap";
import { syncEkosTanks } from "@/lib/syncs/ekosTanks";
import { syncEkosPackaging } from "@/lib/syncs/ekosPackaging";
import { syncBatchYield } from "@/lib/syncs/batchYield";
import { syncEkosIngredients } from "@/lib/syncs/ekosIngredients";
import {
  closeEkosSession,
  readEkosDistributorInventory,
  readEkosIngredients,
  readEkosOpenPurchaseOrders,
  readEkosPackaging,
  readEkosTanks,
} from "@/lib/syncs/ekosReader";
import { closeLilypadSession } from "@/lib/syncs/lilypadReader";
import { syncLilypadSales } from "@/lib/syncs/lilypadSales";
import { syncLilypadCheckins } from "@/lib/syncs/lilypadCheckins";
import { syncLilypadRoutes } from "@/lib/syncs/lilypadRoutes";

// Automatic Syncs (Admin → Ekos Sync) — added 2026-10-03.
// Plan: claude/ekos-auto-sync-plan.md.
//
// Built as a general system, per Chad ("there will be other things I will
// want to add to that sync... in the future"): each data source is one
// entry in SYNC_SOURCES below with its own `run` step. Scheduling, the run
// log, "Run now", the on/off switch and failure emails are shared, so a new
// source only needs its own `run`.
//
// Phase 1: the system itself. Phase 2 (2026-10-03): the two Ekos sources
// now read Ekos themselves (lib/syncs/ekosReader.ts — the server signs in
// with EKOS_USERNAME / EKOS_PASSWORD from Vercel) and push the result
// through the SAME sync rules the paste boxes use. Ekos names are matched
// with the Ekos name lists (lib/syncs/ekosNameMap.ts), never guessed.

export interface SyncSourceRunResult {
  syncedCount: number;
  issues: string[];
  summary?: string;
}

export interface SyncSourceDef {
  key: string;
  label: string;
  description: string;
  // Missing = this source's automatic reading step hasn't been built yet.
  run?: () => Promise<SyncSourceRunResult>;
}

export const SYNC_SOURCES: SyncSourceDef[] = [
  {
    key: "ekos_purchase_orders",
    label: "Ekos — Open Purchase Orders",
    description: "Every open PO in Ekos, with its line items → Operations → Purchase Orders.",
    run: async () => {
      const pos = await readEkosOpenPurchaseOrders();
      const result = await syncEkosPurchaseOrders(createAdminClient(), pos, null);
      return {
        syncedCount: result.syncedCount,
        issues: result.errors,
        summary: `${result.syncedCount} POs synced, ${result.movedToHoldingCount} moved to Holding`,
      };
    },
  },
  {
    key: "ekos_distributor_inventory",
    label: "Ekos — Distributor Inventory",
    description: "On-hand and rate of sale per Core distributor → Operations → Distributor Inventory.",
    run: async () => {
      const admin = createAdminClient();
      const rows = await readEkosDistributorInventory();
      const { entries, issues } = await translateEkosInventory(admin, rows);
      const result = await syncEkosDistributorInventory(admin, entries, null);
      return {
        syncedCount: result.syncedCount,
        issues: [...issues, ...result.errors],
        summary: `${rows.length} Ekos rows read, ${result.syncedCount} inventory rows synced`,
      };
    },
  },
  {
    // Added 2026-10-05 (claude/tank-sync-plan.md).
    key: "ekos_tanks",
    label: "Ekos — Tanks",
    description: "What's in each tank, its stage, tasks left, latest temperature and overdue warnings → Tanks.",
    run: async () => {
      const read = await readEkosTanks();
      return syncEkosTanks(createAdminClient(), read);
    },
  },
  {
    // Added 2026-10-26 (claude/ekos-packaging-inventory-plan.md).
    key: "ekos_packaging",
    label: "Ekos — Packaging",
    description:
      "Every case and keg packaged off a tank in Ekos → adds to our On Hand on Inventory & Allocation, and takes the cans, lids, trays, Pak-Techs, labels and kegs it used off the Packaging and Label Inventory. Also adds each newly closed (Completed) batch to Analytics → Batch Yield Data.",
    run: async () => {
      const read = await readEkosPackaging();
      const admin = createAdminClient();
      const result = await syncEkosPackaging(admin, read);
      // Batch Yield Data (2026-12-09): newly closed batches. Never fails the packaging sync.
      try {
        const by = await syncBatchYield(admin, read);
        return {
          ...result,
          issues: [...result.issues, ...by.issues],
          summary: `${result.summary ?? ""}${by.added.length ? ` · Batch Yield Data: ${by.added.length} closed batch${by.added.length === 1 ? "" : "es"} added (${by.added.join(", ")})` : ""}`,
        };
      } catch (err) {
        return { ...result, issues: [...result.issues, `Batch Yield Data step failed: ${err instanceof Error ? err.message : String(err)}`] };
      }
    },
  },
  {
    // Added 2026-12-21 (claude/ingredient-inventory-plan.md).
    key: "ekos_ingredient_inventory",
    label: "Ekos — Ingredient Inventory",
    description:
      "Every ingredient's on hand from Ekos (Home → Ingredients) → Operations → Ingredient Inventory (Grain, Hops, Yeast and What We Can Brew).",
    run: async () => {
      const items = await readEkosIngredients();
      return syncEkosIngredients(createAdminClient(), items);
    },
  },
  {
    // Added 2026-10-16 (claude/lilypad-sync-plan.md). Signs into LilyPad with
    // LILYPAD_USERNAME / LILYPAD_PASSWORD from Vercel.
    key: "lilypad_sales",
    label: "LilyPad — Account Sales",
    description:
      "What each distributor sold to each store/bar (LilyPad Invoices, every distributor). Re-pulls the last 2–3 months each run so late invoices fill in → Sales → Accounts.",
    run: () => syncLilypadSales(createAdminClient()),
  },
  {
    key: "lilypad_checkins",
    label: "LilyPad — Check-ins",
    description:
      "Every rep visit, call and email logged in LilyPad (last 45 days each run; back to Jan 1 the first time) → Sales → Accounts check-ins.",
    run: () => syncLilypadCheckins(createAdminClient()),
  },
  {
    // Added 2026-10-22 (claude/maintenance-routes.md).
    key: "lilypad_routes",
    label: "LilyPad — Maintenance Routes",
    description:
      "Each current rep's maintenance route (the LilyPad list of accounts they must check in at every two months) → the Distributors pages' check-ins block and Sales Dashboard → Rep activity.",
    run: () => syncLilypadRoutes(createAdminClient()),
  },
];

// Who gets the email when an automatic run has a problem.
const ALERT_EMAILS = ["chad@fullcirclebrewing.com"];

export interface AutoSyncSummary {
  snapshotGroup?: string;
  ran: { key: string; label: string; status: "ok" | "issues" | "failed"; syncedCount: number; issues: string[] }[];
  skipped: { key: string; label: string; reason: string }[];
}

// options.snapshot ("Run now + snapshots"): records every step the hidden
// browser takes (lib/syncs/snapshots.ts), runs every BUILT source even if
// it's switched off (it's a diagnostic run), and sends no email (Chad is
// watching it).
export async function runAutoSyncs(
  trigger: SyncTrigger,
  runBy: string | null,
  options: { snapshot?: boolean } = {},
): Promise<AutoSyncSummary> {
  const admin = createAdminClient();
  const { data: rows } = await admin.from("sync_sources").select("key, enabled");
  const enabled = new Map((rows ?? []).map((r) => [r.key as string, !!r.enabled]));

  const summary: AutoSyncSummary = { ran: [], skipped: [] };
  if (options.snapshot) summary.snapshotGroup = startSnapshots();

  for (const source of SYNC_SOURCES) {
    if (!enabled.get(source.key) && !(options.snapshot && source.run)) {
      summary.skipped.push({ key: source.key, label: source.label, reason: "Switched off" });
      continue;
    }
    if (!source.run) {
      summary.skipped.push({ key: source.key, label: source.label, reason: "Automatic reading not built yet" });
      continue;
    }
    const startedAt = new Date();
    try {
      const result = await source.run();
      const status = result.issues.length > 0 ? "issues" : "ok";
      await recordSyncRun({
        source: source.key,
        trigger,
        status,
        startedAt,
        syncedCount: result.syncedCount,
        issues: result.issues,
        summary: result.summary ?? null,
        runBy,
      });
      summary.ran.push({ key: source.key, label: source.label, status, syncedCount: result.syncedCount, issues: result.issues });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await recordSyncRun({ source: source.key, trigger, status: "failed", startedAt, issues: [message], runBy });
      summary.ran.push({ key: source.key, label: source.label, status: "failed", syncedCount: 0, issues: [message] });
    }
  }

  // Sign out of Ekos / LilyPad — close the hidden browsers.
  await closeEkosSession();
  await closeLilypadSession();
  if (options.snapshot) {
    stopSnapshots();
    return summary;
  }

  // Email only when something actually needs attention — a clean run sends
  // nothing (Chad's standing rule for the sync).
  const problems = summary.ran.filter((r) => r.status !== "ok");
  if (problems.length > 0) {
    const lines = problems.flatMap((p) => [
      `${p.label}: ${p.status === "failed" ? "FAILED" : "finished with issues"} (${p.syncedCount} synced)`,
      ...p.issues.slice(0, 20).map((i) => `  - ${i}`),
      ...(p.issues.length > 20 ? [`  - …and ${p.issues.length - 20} more`] : []),
      "",
    ]);
    try {
      await sendMail({
        to: ALERT_EMAILS.join(","),
        subject: "Automatic sync needs a look",
        text: [
          "The automatic sync (Ekos / LilyPad) ran but something didn't go cleanly:",
          "",
          ...lines,
          "Full details: FCB Data → Admin → Ekos Sync.",
        ].join("\n"),
      });
    } catch {
      // Email trouble shouldn't hide the result — it's still in the run log.
    }
  }

  return summary;
}
