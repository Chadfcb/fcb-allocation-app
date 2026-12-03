"use client";

// Sales Dashboard → Chain Summary (added 2026-12-03, per Chad, for Mark the
// sales manager: "a report per distributor, thats basically the chain gap
// report, but has all the chains on it" — laid out like the Mussetter
// Territory Chains spreadsheet Mark liked).
//
// Pick one distributor, several, or All distributors. Each one gets its own
// table: every chain that distributor services — Stores, Buying (bought in
// the last 90 days, the Gap Report's rule), Buying now (last 60 days), CEs
// last 12 months, CEs all time — biggest all-time first, Total at the bottom.
// Click a chain → the Chain Gap Report for that chain + distributor.
// Export = one Excel file, one tab per distributor picked.
// Data: sales_chain_summary (sql/sales_chain_summary.sql), one call for all
// distributors; switching distributors doesn't reload.

import { useEffect, useMemo, useState } from "react";
import { HelpButton, downloadWorkbook, fdate, type Supa } from "@/components/SalesDashboardClient";
import { CARD, ExportButton, Pill } from "@/components/SalesDashboardHome";
import { isFormerDistributor } from "@/lib/salesAccounts";
import type { DashOverview } from "@/lib/salesDashboard";

interface SummaryRow {
  distributor: string;
  chain: string;
  stores: number;
  buying: number;
  buying60: number;
  ce12: number;
  ce_all: number;
}
interface SummaryData {
  as_of: string;
  rows: SummaryRow[];
}

const PICK_KEY = "fcb-sales-chain-summary-dists";

// Columns — same as the Mussetter Territory Chains spreadsheet.
const COLS: { key: keyof SummaryRow; header: string; hover: string; width: number }[] = [
  { key: "chain", header: "Chain", hover: "The chain, as grouped on Chain setup.", width: 36 },
  { key: "stores", header: "Stores", hover: "How many of the chain's stores this distributor services.", width: 12 },
  { key: "buying", header: "Buying", hover: "Stores that bought any of our items in the last 90 days.", width: 12 },
  { key: "buying60", header: "Buying now (last 60 days)", hover: "Stores that bought any of our items in the last 60 days.", width: 27 },
  { key: "ce12", header: "CEs last 12 months", hover: "Cases (CEs) these stores bought from us in the last 12 months.", width: 21 },
  { key: "ce_all", header: "CEs all time", hover: "Cases (CEs) these stores bought from us in all the sales history we have.", width: 16 },
];

const whole = (n: number) => Math.round(Number(n) || 0).toLocaleString("en-US");

export default function SalesChainSummary({
  supabase,
  ov,
  version,
  onOpenChain,
}: {
  supabase: Supa;
  ov: DashOverview;
  version: number;
  onOpenChain: (chain: string, dist: string) => void;
}) {
  const [data, setData] = useState<SummaryData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [exporting, setExporting] = useState(false);

  // Current distributors (same list as the Gap Report's "Current" group).
  const dists = useMemo(
    () => ov.distributors.filter((d) => d.distributor !== "(none)" && !isFormerDistributor(d.distributor)).map((d) => d.distributor),
    [ov],
  );

  // Remembered picks (per browser); first time = the biggest distributor.
  useEffect(() => {
    let saved: string[] = [];
    try {
      saved = JSON.parse(localStorage.getItem(PICK_KEY) ?? "[]");
    } catch {
      saved = [];
    }
    const ok = Array.isArray(saved) ? saved.filter((d) => dists.includes(d)) : [];
    // eslint-disable-next-line react-hooks/set-state-in-effect -- remembered picks, read after load
    setPicked(ok.length ? ok : dists.slice(0, 1));
  }, [dists]);

  const save = (list: string[]) => {
    setPicked(list);
    try {
      localStorage.setItem(PICK_KEY, JSON.stringify(list));
    } catch {
      // ignore
    }
  };
  const toggle = (d: string) => {
    const cur = picked ?? [];
    save(cur.includes(d) ? cur.filter((x) => x !== d) : dists.filter((x) => x === d || cur.includes(x)));
  };
  const allOn = !!picked && dists.length > 0 && dists.every((d) => picked.includes(d));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: d, error } = await supabase.rpc("sales_chain_summary", { p_distributors: null });
      if (cancelled) return;
      if (error) setErr(error.message);
      else {
        setErr(null);
        setData(d as SummaryData);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, version]);

  // Picked distributors, in the order of the buttons, each with its chains.
  const tables = useMemo(() => {
    if (!data || !picked) return [];
    return dists
      .filter((d) => picked.includes(d))
      .map((d) => {
        const rows = data.rows
          .filter((r) => r.distributor === d)
          .sort((a, b) => Number(b.ce_all) - Number(a.ce_all) || Number(b.stores) - Number(a.stores) || a.chain.localeCompare(b.chain));
        const total = {
          stores: rows.reduce((s, r) => s + Number(r.stores), 0),
          buying: rows.reduce((s, r) => s + Number(r.buying), 0),
          buying60: rows.reduce((s, r) => s + Number(r.buying60), 0),
          ce12: rows.reduce((s, r) => s + Number(r.ce12), 0),
          ce_all: rows.reduce((s, r) => s + Number(r.ce_all), 0),
        };
        return { dist: d, rows, total };
      });
  }, [data, picked, dists]);

  async function exportExcel() {
    if (!data || !tables.length) return;
    setExporting(true);
    try {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      const used = new Set<string>();
      for (const t of tables) {
        let name = t.dist.replace(/[[\]:*?/\\]/g, " ").slice(0, 31).trim() || "Sheet";
        while (used.has(name)) name = `${name.slice(0, 28)} ${used.size}`;
        used.add(name);
        const ws = wb.addWorksheet(name);
        ws.addRow(COLS.map((c) => c.header)).font = { bold: true };
        for (const r of t.rows) {
          ws.addRow([r.chain, Number(r.stores), Number(r.buying), Number(r.buying60), Math.round(Number(r.ce12)), Math.round(Number(r.ce_all))]);
        }
        const last = t.rows.length + 1;
        const sum = (col: string, v: number) => (t.rows.length ? { formula: `SUM(${col}2:${col}${last})`, result: v } : 0);
        ws.addRow([
          "Total",
          sum("B", t.total.stores),
          sum("C", t.total.buying),
          sum("D", t.total.buying60),
          sum("E", Math.round(t.total.ce12)),
          sum("F", Math.round(t.total.ce_all)),
        ]).font = { bold: true };
        COLS.forEach((c, i) => (ws.getColumn(i + 1).width = c.width));
      }
      const who = tables.length === 1 ? tables[0].dist : allOn ? "All distributors" : `${tables.length} distributors`;
      downloadWorkbook(await wb.xlsx.writeBuffer(), `Chain summary - ${who} - ${data.as_of}.xlsx`);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className={`${CARD} flex flex-col gap-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <Pill id="chain-summary-all" on={allOn} onClick={() => save(allOn ? [] : dists)}>
            All distributors
          </Pill>
          {dists.map((d) => (
            <Pill key={d} id={`chain-summary-dist-${d}`} on={!!picked?.includes(d)} onClick={() => toggle(d)}>
              {d}
            </Pill>
          ))}
          <div className="ml-auto flex items-center gap-2">
            {!data && !err && <span className="text-xs text-neutral-400">Loading…</span>}
            <ExportButton onClick={exportExcel} label="Export to Excel" busy={exporting} />
            <HelpButton id="chain-summary-help" title="How to read the Chain Summary">
              <ul className="list-disc space-y-1 pl-5">
                <li>Pick one distributor, several, or All distributors. Each one gets its own table.</li>
                <li>Each row is a chain that distributor services, biggest all-time CEs first.</li>
                <li>
                  <b>Stores</b> = the chain&apos;s stores that distributor services. <b>Buying</b> = stores that bought any of our items in the last 90 days.{" "}
                  <b>Buying now</b> = stores that bought in the last 60 days.
                </li>
                <li>
                  <b>CEs</b> = cases those stores bought from us, in the last 12 months and in all the sales history we have
                  {data ? ` (sales data as of ${fdate(data.as_of)})` : ""}.
                </li>
                <li>Click a chain to open the Chain Gap Report for that chain and distributor, store by store.</li>
                <li>Export to Excel = one file, one tab per distributor picked.</li>
              </ul>
            </HelpButton>
          </div>
        </div>
      </div>
      {err && <p className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</p>}
      {data && picked && !tables.length && <p className="text-sm text-neutral-500">Pick a distributor.</p>}
      {tables.map((t) => (
        <div key={t.dist} className={CARD}>
          <div className="mb-3 flex items-baseline gap-3">
            <h2 className="text-lg font-semibold text-neutral-100">{t.dist}</h2>
            <span className="text-sm text-neutral-400">
              {t.rows.length} chain{t.rows.length === 1 ? "" : "s"}
            </span>
          </div>
          {!t.rows.length ? (
            <p className="text-sm text-neutral-500">No chain stores for this distributor.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-neutral-700 text-neutral-400">
                    {COLS.map((c, i) => (
                      <th key={c.key} title={c.hover} className={`cursor-help px-2 py-2 font-medium ${i === 0 ? "text-left" : "text-right"}`}>
                        {c.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.rows.map((r) => (
                    <tr key={r.chain} className="border-b border-neutral-800/70 hover:bg-neutral-900">
                      <td className="px-2 py-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenChain(r.chain, t.dist)}
                          title={`Open the Chain Gap Report for ${r.chain} (${t.dist})`}
                          className="text-left text-[#9edc7f] hover:underline"
                        >
                          {r.chain}
                        </button>
                      </td>
                      {(["stores", "buying", "buying60", "ce12", "ce_all"] as const).map((k) => (
                        <td key={k} className={`px-2 py-1.5 text-right tabular-nums ${Number(r[k]) === 0 ? "text-neutral-600" : "text-neutral-100"}`}>
                          {whole(r[k])}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr className="font-semibold text-neutral-100">
                    <td className="px-2 py-2">Total</td>
                    {(["stores", "buying", "buying60", "ce12", "ce_all"] as const).map((k) => (
                      <td key={k} className="px-2 py-2 text-right tabular-nums">
                        {whole(t.total[k])}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
