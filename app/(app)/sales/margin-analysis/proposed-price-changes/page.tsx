"use client";

// Analytics → Margin Analysis → Proposed Price Changes (2026-12-10, per Chad:
// "Basically were trying to line price all our products the same, and we need
// to see what the changes do"). One block per can size. CURRENT PRICING (grey)
// = what's saved in Margin Analysis today; PROPOSED PRICING CHANGES = one shelf
// price box per can size, every product in that size moves to it.
// Plan + every change Chad asked for: claude/proposed-margin-changes-plan.md.
// It reads Margin Analysis, it never changes it. The shelf price boxes are kept
// (saved + shared live, 2026-12-11, per Chad: "needs to keep whatever price we
// put in there, so it cannot change when the page reloads") — margin_shelf_prices,
// page "proposed", via lib/marginShelfPrices.ts.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type {
  PricingBrand,
  MarginAnalysis,
  MarginAnalysisPackage,
  PriceListPackageKey,
  PackagingComponentRow,
} from "@/lib/types/db";
import { PKG_META, calcMargins, fmtDollar, laborForBatch } from "@/lib/marginAnalysis";
import { calcPackagingCost } from "@/lib/costPerCase";
import { useSharedShelfPrices } from "@/lib/marginShelfPrices";

// Margins taken after us (Chad, 2026-12-10): the distributor (PTR) 28%, the store (PTC) 32.5%.
const PTR_MARGIN = 0.28;
const PTC_MARGIN = 0.325;

type CanKey = "6pk" | "4pack" | "single";

// The three can sizes and the shelf price each starts at (Chad's line prices).
const SIZES: { key: CanKey; title: string; start: number }[] = [
  { key: "6pk", title: "12oz 6pk", start: 12.99 },
  { key: "4pack", title: "16oz 4pk", start: 16.99 },
  { key: "single", title: "19.2oz Single", start: 3.99 },
];

// Products priced on their own instead of the can size's line price (Chad:
// "17.99 Nectarine"). They get their own shelf price box in their row, and
// show even if their package isn't switched on in Margin Analysis yet.
const OWN_PRICE: { match: RegExp; key: CanKey; start: number }[] = [{ match: /^nectarine/i, key: "4pack", start: 17.99 }];

// Grey for the CURRENT PRICING block — same as Margin Analysis's "What's posted now" block.
const GREY = "#2a2e2c";
const DIVIDER = "2px solid rgba(255,255,255,0.28)";

// Shelf price per 6-pack / 4-pack / can from our price to the distributor (per case).
function shelfFromPtd(key: CanKey, ptd: number): number | null {
  if (!(ptd > 0)) return null;
  return ptd / (1 - PTR_MARGIN) / (1 - PTC_MARGIN) / PKG_META[key].units;
}
// Our price to the distributor (per case) that lands on a shelf price, to the cent.
function ptdFromShelf(key: CanKey, shelf: number): number | null {
  if (!(shelf > 0)) return null;
  return Math.round(shelf * PKG_META[key].units * (1 - PTR_MARGIN) * (1 - PTC_MARGIN) * 100) / 100;
}

interface Row {
  id: string; // brand id + package
  name: string;
  currentPtd: number | null;
  // Cost inputs for our margin (same as Margin Analysis). Null = no batch cost saved.
  costs: { batchCost: number; packCost: number; labor: number; yieldAmt: number } | null;
  ownStart: number | null; // set for products with their own shelf price (Nectarine)
}

function pctText(n: number | null) {
  if (n == null || !isFinite(n)) return <span className="text-neutral-600">—</span>;
  return <span className={n < 0 ? "text-red-400" : ""}>{(n * 100).toFixed(1)}%</span>;
}
function changeText(n: number | null) {
  if (n == null || !isFinite(n)) return <span className="text-neutral-600">—</span>;
  return (
    <span className={n < 0 ? "text-red-400" : ""}>
      {n >= 0 ? "+" : ""}
      {(n * 100).toFixed(1)}%
    </span>
  );
}
const dash = <span className="text-neutral-600">—</span>;

export default function ProposedPriceChangesPage() {
  const supabase = useMemo(() => createClient(), []);
  const [loading, setLoading] = useState(true);
  const [rowsByKey, setRowsByKey] = useState<Record<CanKey, Row[]>>({ "6pk": [], "4pack": [], single: [] });
  // Starting prices for own shelf price boxes (Nectarine), by box key "own:<row id>".
  const [ownStarts, setOwnStarts] = useState<Record<string, string>>({});
  // Shelf price boxes — the one above each can size's Proposed shelf price
  // column (key = can size) and the own boxes. Saved + shared live.
  const shelfDefaults = useMemo(
    () => ({ "6pk": "12.99", "4pack": "16.99", single: "3.99", ...ownStarts }),
    [ownStarts],
  );
  const shelf = useSharedShelfPrices(supabase, "proposed", shelfDefaults);
  // Own boxes by row id, for the blocks below.
  const own = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(shelf.values)) if (k.startsWith("own:")) out[k.slice(4)] = v;
    return out;
  }, [shelf.values]);

  const load = useCallback(async () => {
    setLoading(true);
    const [{ data: componentData }, { data: brandData }, { data: analysisData }, { data: packageData }] = await Promise.all([
      supabase.from("packaging_components").select("*"),
      supabase.from("pricing_brands").select("*").eq("active", true),
      supabase.from("margin_analyses").select("*"),
      supabase.from("margin_analysis_packages").select("*"),
    ]);

    // Packaging part prices from Analytics → Cost Per Case (what Margin Analysis uses).
    const partPrices: Record<string, number> = {};
    (componentData as PackagingComponentRow[] | null)?.forEach((c) => {
      partPrices[c.component_key] = c.price;
    });
    const analysisByBrand: Record<string, MarginAnalysis> = {};
    (analysisData as MarginAnalysis[] | null)?.forEach((a) => {
      analysisByBrand[a.brand_id] = a;
    });
    const pkgs: Record<string, Partial<Record<PriceListPackageKey, MarginAnalysisPackage>>> = {};
    (packageData as MarginAnalysisPackage[] | null)?.forEach((p) => {
      (pkgs[p.analysis_id] ??= {})[p.package_key] = p;
    });

    // Same order as the preview Chad approved: company, then product name.
    const brands = ((brandData as PricingBrand[]) ?? [])
      .slice()
      .sort((a, b) => (a.company ?? "~").localeCompare(b.company ?? "~") || a.name.localeCompare(b.name));

    const out: Record<CanKey, Row[]> = { "6pk": [], "4pack": [], single: [] };
    const ownStarts: Record<string, string> = {};
    for (const size of SIZES) {
      const k = size.key;
      for (const b of brands) {
        const analysis = analysisByBrand[b.id];
        const p = analysis ? pkgs[analysis.id]?.[k] : undefined;
        const ownRule = OWN_PRICE.find((o) => o.key === k && o.match.test(b.name));
        const switchedOn = !!p && p.enabled !== false;
        if (!switchedOn && !ownRule) continue;
        const isCider = b.company === "Sonoma Cider";
        const batchCost = analysis?.batch_cost ?? 0;
        const id = `${b.id}:${k}`;
        out[k].push({
          id,
          name: b.name,
          currentPtd: p?.ptd != null && p.ptd > 0 ? p.ptd : null,
          costs:
            batchCost > 0
              ? {
                  batchCost,
                  packCost: p?.pack_cost ?? calcPackagingCost(k, partPrices),
                  labor: p?.labor ?? laborForBatch(k, isCider),
                  yieldAmt: p?.yield_amt ?? PKG_META[k].defaultYield,
                }
              : null,
          ownStart: ownRule ? ownRule.start : null,
        });
        if (ownRule) ownStarts[`own:${id}`] = ownRule.start.toFixed(2);
      }
    }
    setRowsByKey(out);
    setOwnStarts(ownStarts);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional fetch-on-mount
    load();
  }, [load]);

  return (
    <div className="flex flex-col space-y-5">
      <h1 className="text-lg font-semibold text-neutral-100">Proposed Price Changes</h1>
      {loading || !shelf.ready ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : (
        SIZES.map((size) => (
          <SizeBlock
            key={size.key}
            sizeKey={size.key}
            title={size.title}
            rows={rowsByKey[size.key]}
            lineValue={shelf.values[size.key] ?? ""}
            onLine={(v) => shelf.setValue(size.key, v)}
            own={own}
            onOwn={(id, v) => shelf.setValue(`own:${id}`, v)}
          />
        ))
      )}
    </div>
  );
}

function SizeBlock({
  sizeKey,
  title,
  rows,
  lineValue,
  onLine,
  own,
  onOwn,
}: {
  sizeKey: CanKey;
  title: string;
  rows: Row[];
  lineValue: string;
  onLine: (v: string) => void;
  own: Record<string, string>;
  onOwn: (id: string, v: string) => void;
}) {
  // Wide table: horizontal scroll bar at the TOP (Chad's rule, claude/preview-look-rule.md).
  const topRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const syncing = useRef(false);
  const [tableWidth, setTableWidth] = useState(0);
  const [clientWidth, setClientWidth] = useState(0);
  useLayoutEffect(() => {
    const el = tableRef.current;
    const wrap = wrapRef.current;
    if (!el || !wrap) return;
    const measure = () => {
      setTableWidth(el.scrollWidth);
      setClientWidth(wrap.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [rows.length]);
  const syncScroll = (to: HTMLDivElement | null, left: number) => {
    if (syncing.current || !to) return;
    syncing.current = true;
    to.scrollLeft = left;
    syncing.current = false;
  };

  const lineShelf = parseFloat(lineValue);
  const grey = { background: GREY };
  const th = "whitespace-nowrap px-2.5 py-2 text-right text-[13px] font-semibold text-neutral-400";
  const td = "px-2.5 py-2 text-right";
  const box =
    "w-24 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-1 text-right text-sm text-neutral-100 focus:border-neutral-500 focus:outline-none";

  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4">
      <h2 className="mb-3 text-center text-base font-bold text-neutral-100">{title}</h2>
      {tableWidth > clientWidth + 1 && (
        <div
          ref={topRef}
          className="mb-1 h-4 overflow-x-scroll"
          onScroll={(e) => syncScroll(wrapRef.current, e.currentTarget.scrollLeft)}
        >
          <div style={{ width: tableWidth, height: 1 }} />
        </div>
      )}
      <div
        ref={wrapRef}
        className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onScroll={(e) => syncScroll(topRef.current, e.currentTarget.scrollLeft)}
      >
        <table ref={tableRef} className="w-full border-separate border-spacing-0 text-sm text-neutral-200">
          <thead>
            <tr>
              <th
                colSpan={4}
                className="px-2.5 pb-1 pt-3 text-center text-[13px] font-bold uppercase tracking-[0.08em] text-neutral-100"
                style={{ ...grey, borderTopLeftRadius: 14, borderRight: DIVIDER }}
              >
                Current Pricing
              </th>
              <th
                colSpan={4}
                className="px-2.5 pb-1 pt-3 text-center text-[13px] font-bold uppercase tracking-[0.08em] text-[color:var(--fcb-accent)]"
              >
                Proposed Pricing Changes
              </th>
            </tr>
            <tr>
              <th style={grey} />
              <th style={grey} />
              <th style={grey} />
              <th style={{ ...grey, borderRight: DIVIDER }} />
              <th className="px-2.5 pt-2 text-right" style={{ paddingLeft: 18 }}>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`${title} proposed shelf price`}
                  value={lineValue}
                  onChange={(e) => onLine(e.target.value)}
                  className={box}
                />
              </th>
              <th />
              <th />
              <th />
            </tr>
            <tr className="border-b border-neutral-800">
              <th className="whitespace-nowrap px-2.5 py-2 text-left text-[13px] font-semibold text-neutral-400" style={grey}>
                Product
              </th>
              <th className={th} style={grey}>
                Current PTD
              </th>
              <th className={th} style={grey}>
                Current margin
              </th>
              <th className={th} style={{ ...grey, borderRight: DIVIDER }}>
                Current estimated shelf price
                <br />
                (PTR 28% + PTC 32.5%)
              </th>
              <th className={th} style={{ paddingLeft: 18 }}>
                Proposed shelf price
                <br />
                (PTR 28% + PTC 32.5%)
              </th>
              <th className={th}>Proposed PTD</th>
              <th className={th}>New margin</th>
              <th className={th}>Percent change</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="px-2.5 py-3 text-neutral-500" style={{ ...grey, borderRight: DIVIDER }}>
                  No products in this size.
                </td>
                <td colSpan={4} />
              </tr>
            )}
            {rows.map((r, i) => {
              const last = i === rows.length - 1;
              const hasOwn = r.ownStart != null;
              const shelf = hasOwn ? parseFloat(own[r.id] ?? "") : lineShelf;
              const proposedPtd = ptdFromShelf(sizeKey, shelf);
              const currentMargin =
                r.costs && r.currentPtd != null ? calcMargins(sizeKey, r.costs, r.currentPtd, 0, 0).ourMargin : null;
              const newMargin =
                r.costs && proposedPtd != null ? calcMargins(sizeKey, r.costs, proposedPtd, 0, 0).ourMargin : null;
              const currentShelf = r.currentPtd != null ? shelfFromPtd(sizeKey, r.currentPtd) : null;
              const rowLine = last ? "" : "border-b border-white/5";
              return (
                <tr key={r.id}>
                  <td
                    className={`${rowLine} whitespace-nowrap px-2.5 py-2 text-left`}
                    style={{ ...grey, borderBottomLeftRadius: last ? 14 : 0 }}
                  >
                    {r.name}
                  </td>
                  <td className={`${rowLine} ${td}`} style={grey}>
                    {r.currentPtd != null ? fmtDollar(r.currentPtd) : dash}
                  </td>
                  <td className={`${rowLine} ${td}`} style={grey}>
                    {pctText(currentMargin)}
                  </td>
                  <td
                    className={`${rowLine} ${td}`}
                    style={{ ...grey, borderRight: DIVIDER, borderBottomRightRadius: last ? 14 : 0 }}
                  >
                    {currentShelf != null ? fmtDollar(currentShelf) : dash}
                  </td>
                  <td className={`${rowLine} ${td}`} style={{ paddingLeft: 18 }}>
                    {hasOwn ? (
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`${r.name} proposed shelf price`}
                        value={own[r.id] ?? ""}
                        onChange={(e) => onOwn(r.id, e.target.value)}
                        className={box}
                      />
                    ) : shelf > 0 ? (
                      fmtDollar(shelf)
                    ) : (
                      dash
                    )}
                  </td>
                  <td className={`${rowLine} ${td}`}>{proposedPtd != null ? fmtDollar(proposedPtd) : dash}</td>
                  <td className={`${rowLine} ${td}`}>{pctText(newMargin)}</td>
                  <td className={`${rowLine} ${td}`}>
                    {changeText(newMargin != null && currentMargin != null ? newMargin - currentMargin : null)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
