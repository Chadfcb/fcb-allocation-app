"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { NEW_SEEN_EVENT } from "@/lib/newFeatures";

// Analytics → Batch Yield Data → <year> (added 2026-12-09, per Chad).
// Plan: claude/batch-yield-data-plan.md. One row per brew batch (newest
// first) from batch_yield — Chad's 2023–2026 sheet plus closed batches the
// morning Ekos sync adds. Brewhouse columns other than FV # / KO Vol and the
// sheet's status column are left out (Chad's mark-up). At the top: one row
// per product for the year — batches brewed, total BBLs brewed, average
// ingredient batch cost, average CM per CE, average margin % ("it needs to
// show 1 of each batch brewed … Capt Hazy, batches brewed 56, ect").

export interface BatchYieldRow {
  id: number;
  batch_no: string;
  product: string;
  brew_date: string;
  fv: string | null;
  ko_bbl: number | null;
  c19: number | null;
  c16: number | null;
  c12: number | null;
  half: number | null;
  sixth: number | null;
  yield_bbl: number | null;
  loss_bbl: number | null;
  yield_pct: number | null;
  ptd19: number | null;
  ptd16: number | null;
  ptd12: number | null;
  ptd_half: number | null;
  ptd_sixth: number | null;
  inventory_value: number | null;
  batch_cost: number | null;
  prod_labor: number | null;
  pack_labor: number | null;
  pack_cost: number | null;
  excise: number | null;
  total_cost: number | null;
  net_cm: number | null;
  cost_per_ce: number | null;
  revenue_per_ce: number | null;
  cm_per_ce: number | null;
  margin_pct: number | null;
  comments: string | null;
}

const num = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const fmtNum = (v: number | null) =>
  v == null ? "—" : (Math.round(v * 100) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 });
const fmtCount = (v: number | null) => (v == null ? "—" : (Math.round(v * 10) / 10).toLocaleString());
const fmtMoney = (v: number | null) =>
  v == null
    ? "—"
    : `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtPct = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(1)}%`);
const fmtDate = (d: string) => {
  const [y, m, day] = d.slice(0, 10).split("-");
  return `${Number(m)}/${Number(day)}/${y}`;
};
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

const TH = "whitespace-nowrap px-2.5 py-2 text-right font-medium";
const TD = "whitespace-nowrap px-2.5 py-2 text-right";
// Left-aligned versions (text columns) — separate so text-right never wins.
const THL = "whitespace-nowrap px-2.5 py-2 text-left font-medium";
const TDL = "whitespace-nowrap px-2.5 py-2 text-left";
const SEP = "border-l border-neutral-800";
const GROUP = "px-2.5 pt-2.5 pb-1 text-center text-[11px] font-bold uppercase tracking-wider text-[color:var(--fcb-accent)]";

export default function BatchYieldClient({ year, rows, newId }: { year: number; rows: BatchYieldRow[]; newId: string | null }) {
  // Horizontal scroll bar at the TOP of the batch table, never the bottom
  // (Chad's rule — same synced-strip pattern as Build Orders / Inventory &
  // Allocation): a thin strip above the table scrolls with it; the table's
  // own bottom bar is hidden.
  const tableRef = useRef<HTMLTableElement | null>(null);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const topScrollRef = useRef<HTMLDivElement | null>(null);
  const syncing = useRef(false);
  const [tableScrollWidth, setTableScrollWidth] = useState(0);
  useLayoutEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const measure = () => setTableScrollWidth(el.scrollWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [rows.length]);
  const syncScroll = (to: HTMLDivElement | null, left: number) => {
    if (syncing.current || !to) return;
    syncing.current = true;
    to.scrollLeft = left;
    syncing.current = false;
  };

  // Opening this year's page clears the sidebar's New! for the newest batch.
  useEffect(() => {
    if (!newId) return;
    const supabase = createClient();
    window.dispatchEvent(new CustomEvent(NEW_SEEN_EVENT, { detail: newId }));
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      await supabase
        .from("sidebar_new_seen")
        .upsert({ user_id: user.id, item_id: newId }, { onConflict: "user_id,item_id", ignoreDuplicates: true });
    })().catch(() => {});
  }, [newId]);

  // Per product. A batch number that's on more than one row (the sheet split
  // some 2023 batches into two lines) counts once: its KO once, its costs,
  // value and yield added together.
  const products = useMemo(() => {
    type Batch = { product: string; ko: number | null; cost: number; costSeen: boolean; inv: number; tot: number; yld: number };
    const batches = new Map<string, Batch>();
    for (const r of rows) {
      const key = `${r.product}|${r.batch_no}`;
      const b = batches.get(key) ?? { product: r.product, ko: null, cost: 0, costSeen: false, inv: 0, tot: 0, yld: 0 };
      const ko = num(r.ko_bbl);
      if (ko != null) b.ko = Math.max(b.ko ?? 0, ko);
      const cost = num(r.batch_cost);
      if (cost != null) {
        b.cost += cost;
        b.costSeen = true;
      }
      b.inv += num(r.inventory_value) ?? 0;
      b.tot += num(r.total_cost) ?? 0;
      b.yld += num(r.yield_bbl) ?? 0;
      batches.set(key, b);
    }
    const byProduct = new Map<string, Batch[]>();
    for (const b of batches.values()) byProduct.set(b.product, [...(byProduct.get(b.product) ?? []), b]);
    return [...byProduct.entries()]
      .map(([product, list]) => {
        const cmPerCe: number[] = [];
        const margin: number[] = [];
        for (const b of list) {
          const ce = b.yld * 13.78;
          if (ce > 0 && b.inv > 0) {
            cmPerCe.push((b.inv - b.tot) / ce);
            margin.push((b.inv - b.tot) / b.inv);
          }
        }
        return {
          product,
          batches: list.length,
          bbls: list.reduce((a, b) => a + (b.ko ?? 0), 0),
          avgCost: avg(list.filter((b) => b.costSeen).map((b) => b.cost)),
          avgCmPerCe: avg(cmPerCe),
          avgMargin: avg(margin),
        };
      })
      .sort((a, b) => b.batches - a.batches || a.product.localeCompare(b.product));
  }, [rows]);

  return (
    <div className="flex flex-col space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-neutral-100">Batch Yield Data — {year}</h1>
        <p className="text-sm text-neutral-400">
          Every batch brewed in {year}, newest first: what went into the fermenter, what got packaged, the yield,
          and what each batch cost and earned.
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-neutral-800 bg-neutral-950 p-4 text-sm text-neutral-400">
          No batches for {year} yet.
        </div>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-neutral-800 bg-neutral-950">
            <div className="px-4 pb-1 pt-3 text-sm font-semibold text-neutral-100">{year} by product</div>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="text-xs text-neutral-400">
                  <th className={`${THL}`}>Product</th>
                  <th className={TH}>Batches brewed</th>
                  <th className={TH}>Total BBLs brewed</th>
                  <th className={TH}>Avg batch cost</th>
                  <th className={TH}>Avg CM per CE</th>
                  <th className={`${TH} pr-4`}>Avg Margin %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-900 text-neutral-200">
                {products.map((p) => (
                  <tr key={p.product}>
                    <td className={`${TDL} font-medium`}>{p.product}</td>
                    <td className={TD}>{p.batches}</td>
                    <td className={TD}>{fmtNum(p.bbls)}</td>
                    <td className={TD}>{fmtMoney(p.avgCost)}</td>
                    <td className={TD}>{fmtMoney(p.avgCmPerCe)}</td>
                    <td
                      className={`${TD} pr-4 font-semibold ${
                        p.avgMargin == null ? "" : p.avgMargin >= 0 ? "text-emerald-400" : "text-red-400"
                      }`}
                    >
                      {fmtPct(p.avgMargin)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-lg border border-neutral-800 bg-neutral-950">
            <div
              ref={topScrollRef}
              onScroll={(e) => syncScroll(tableScrollRef.current, e.currentTarget.scrollLeft)}
              className="overflow-x-scroll overflow-y-hidden"
              style={{ height: 16 }}
            >
              <div style={{ width: tableScrollWidth, height: 1 }} />
            </div>
            <div
              ref={tableScrollRef}
              onScroll={(e) => syncScroll(topScrollRef.current, e.currentTarget.scrollLeft)}
              className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
            <table ref={tableRef} className="border-collapse text-[13px]">
              <thead>
                <tr>
                  <th className={GROUP} colSpan={5}>
                    Batch
                  </th>
                  <th className={`${GROUP} ${SEP}`} colSpan={8}>
                    Package data
                  </th>
                  <th className={`${GROUP} ${SEP}`} colSpan={5}>
                    Price to distributor (PTD)
                  </th>
                  <th className={`${GROUP} ${SEP}`} colSpan={8}>
                    Costs
                  </th>
                  <th className={`${GROUP} ${SEP}`} colSpan={4}>
                    Results
                  </th>
                  <th className={`${GROUP} ${SEP}`} />
                </tr>
                <tr className="text-xs text-neutral-400">
                  <th className={`${THL}`}>Product</th>
                  <th className={`${THL}`}>Batch #</th>
                  <th className={`${THL}`}>Brew Date</th>
                  <th className={`${THL}`}>FV #</th>
                  <th className={TH}>KO Vol</th>
                  <th className={`${TH} ${SEP}`}>19.2oz</th>
                  <th className={TH}>16oz</th>
                  <th className={TH}>12oz</th>
                  <th className={TH}>1/2 bbl</th>
                  <th className={TH}>1/6 bbl</th>
                  <th className={TH}>Yield (BBL)</th>
                  <th className={TH}>Total Loss (BBL)</th>
                  <th className={TH}>Yield %</th>
                  <th className={`${TH} ${SEP}`}>19.2oz</th>
                  <th className={TH}>16oz</th>
                  <th className={TH}>12oz</th>
                  <th className={TH}>1/2 bbl</th>
                  <th className={TH}>1/6 bbl</th>
                  <th className={`${TH} ${SEP}`}>Inventory Value</th>
                  <th className={TH}>Batch Cost</th>
                  <th className={TH}>Production Labor</th>
                  <th className={TH}>Packaging Labor</th>
                  <th className={TH}>Packaging Cost</th>
                  <th className={TH}>Excise Tax</th>
                  <th className={TH}>Total Batch Cost</th>
                  <th className={TH}>Net Possible CM</th>
                  <th className={`${TH} ${SEP}`}>Cost per CE</th>
                  <th className={TH}>Revenue per CE</th>
                  <th className={TH}>CM per CE</th>
                  <th className={TH}>Margin %</th>
                  <th className={`${THL} ${SEP}`}>Comments</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-900 text-neutral-200">
                {rows.map((r) => {
                  const cm = num(r.net_cm);
                  const m = num(r.margin_pct);
                  return (
                    <tr key={r.id} className="hover:bg-neutral-900/60">
                      <td className={`${TDL} font-medium`}>{r.product}</td>
                      <td className={`${TDL}`}>{r.batch_no}</td>
                      <td className={`${TDL}`}>{fmtDate(r.brew_date)}</td>
                      <td className={`${TDL}`}>{r.fv ?? "—"}</td>
                      <td className={TD}>{fmtNum(num(r.ko_bbl))}</td>
                      <td className={`${TD} ${SEP}`}>{fmtCount(num(r.c19))}</td>
                      <td className={TD}>{fmtCount(num(r.c16))}</td>
                      <td className={TD}>{fmtCount(num(r.c12))}</td>
                      <td className={TD}>{fmtCount(num(r.half))}</td>
                      <td className={TD}>{fmtCount(num(r.sixth))}</td>
                      <td className={TD}>{fmtNum(num(r.yield_bbl))}</td>
                      <td className={TD}>{fmtNum(num(r.loss_bbl))}</td>
                      <td className={TD}>{fmtPct(num(r.yield_pct))}</td>
                      <td className={`${TD} ${SEP}`}>{fmtMoney(num(r.ptd19))}</td>
                      <td className={TD}>{fmtMoney(num(r.ptd16))}</td>
                      <td className={TD}>{fmtMoney(num(r.ptd12))}</td>
                      <td className={TD}>{fmtMoney(num(r.ptd_half))}</td>
                      <td className={TD}>{fmtMoney(num(r.ptd_sixth))}</td>
                      <td className={`${TD} ${SEP}`}>{fmtMoney(num(r.inventory_value))}</td>
                      <td className={TD}>{fmtMoney(num(r.batch_cost))}</td>
                      <td className={TD}>{fmtMoney(num(r.prod_labor))}</td>
                      <td className={TD}>{fmtMoney(num(r.pack_labor))}</td>
                      <td className={TD}>{fmtMoney(num(r.pack_cost))}</td>
                      <td className={TD}>{fmtMoney(num(r.excise))}</td>
                      <td className={TD}>{fmtMoney(num(r.total_cost))}</td>
                      <td className={`${TD} ${cm == null ? "" : cm >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                        {fmtMoney(cm)}
                      </td>
                      <td className={`${TD} ${SEP}`}>{fmtMoney(num(r.cost_per_ce))}</td>
                      <td className={TD}>{fmtMoney(num(r.revenue_per_ce))}</td>
                      <td className={TD}>{fmtMoney(num(r.cm_per_ce))}</td>
                      <td className={`${TD} font-semibold ${m == null ? "" : m >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                        {fmtPct(m)}
                      </td>
                      <td className={`${TDL} ${SEP}`}>{r.comments ?? ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
