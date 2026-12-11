"use client";

// Analytics → Margin Analysis → ABC Price Changes (2026-12-11, per Chad:
// "whatever price we decide to go with, we need to which items need a price
// change on the abc portal, so we can all see it, and do the changes quickly"
// → "we need to back into the ptd from the shelf price, the shelf price is
// what we need to change" → "this page needs to be live, and needs to keep
// whatever price we put in there"). Plan: claude/abc-price-changes-plan.md.
//
// One block per can size. Type the shelf price we're going with (one box per
// can size = line price; Nectarine has its own); every product's new price to
// distributors (PTD) is backed into from it (PTR 28%, PTC 32.5%) and compared
// with what's posted on the CA ABC portal now (abc_price_postings). Rows that
// differ need a change on the portal; whoever posts it checks Done.
// Shelf prices: margin_shelf_prices (page "abc"). Done: abc_price_change_done.
// Both saved and shared live. Nothing here changes Margin Analysis.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { PricingBrand, MarginAnalysis, MarginAnalysisPackage } from "@/lib/types/db";
import { PKG_META, fmtDollar } from "@/lib/marginAnalysis";
import { useSharedShelfPrices, ownPriceKey } from "@/lib/marginShelfPrices";

// Margins taken after us (same as Proposed Price Changes): PTR 28%, PTC 32.5%.
const PTR_MARGIN = 0.28;
const PTC_MARGIN = 0.325;

type CanKey = "6pk" | "4pack" | "single";

const SIZES: { key: CanKey; title: string; start: number }[] = [
  { key: "6pk", title: "12oz 6pk", start: 12.99 },
  { key: "4pack", title: "16oz 4pk", start: 16.99 },
  { key: "single", title: "19.2oz Single", start: 3.99 },
];

// Products priced on their own instead of the can size's line price.
const OWN_PRICE: { match: RegExp; key: CanKey; start: number }[] = [{ match: /^nectarine/i, key: "4pack", start: 17.99 }];

// Our price to the distributor (per case) that lands on a shelf price, to the cent.
function ptdFromShelf(key: CanKey, shelf: number): number | null {
  if (!(shelf > 0) || !isFinite(shelf)) return null;
  return Math.round(shelf * PKG_META[key].units * (1 - PTR_MARGIN) * (1 - PTC_MARGIN) * 100) / 100;
}

interface Row {
  brandId: string;
  name: string;
  posted: number | null; // our current ABC posted price to distributors, per case
  ownKey: string | null; // box key for a product with its own shelf price
}

interface PostingRow {
  brand_id: string;
  package_key: string;
  our_price: number | null;
}

interface DoneRow {
  brand_id: string;
  package_key: string;
  ptd: number;
}

const dash = <span className="text-neutral-600">—</span>;
const doneKey = (brandId: string, k: string) => `${brandId}:${k}`;

export default function AbcPriceChangesPage() {
  const supabase = useMemo(() => createClient(), []);
  const [loading, setLoading] = useState(true);
  const [rowsByKey, setRowsByKey] = useState<Record<CanKey, Row[]>>({ "6pk": [], "4pack": [], single: [] });
  const [ownStarts, setOwnStarts] = useState<Record<string, string>>({});
  const shelfDefaults = useMemo(
    () => ({ "6pk": "12.99", "4pack": "16.99", single: "3.99", ...ownStarts }),
    [ownStarts],
  );
  const shelf = useSharedShelfPrices(supabase, "abc", shelfDefaults);
  // Done checks: "<brand id>:<size>" → the PTD it was done for.
  const [done, setDone] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    setLoading(true);
    const [{ data: brandData }, { data: analysisData }, { data: packageData }, { data: postingData }, { data: doneData }] =
      await Promise.all([
        supabase.from("pricing_brands").select("*").eq("active", true),
        supabase.from("margin_analyses").select("*"),
        supabase.from("margin_analysis_packages").select("*"),
        supabase.from("abc_price_postings").select("brand_id, package_key, our_price"),
        supabase.from("abc_price_change_done").select("brand_id, package_key, ptd"),
      ]);

    const analysisByBrand: Record<string, MarginAnalysis> = {};
    (analysisData as MarginAnalysis[] | null)?.forEach((a) => {
      analysisByBrand[a.brand_id] = a;
    });
    const pkgs: Record<string, Partial<Record<string, MarginAnalysisPackage>>> = {};
    (packageData as MarginAnalysisPackage[] | null)?.forEach((p) => {
      (pkgs[p.analysis_id] ??= {})[p.package_key] = p;
    });
    const posted: Record<string, number> = {};
    (postingData as PostingRow[] | null)?.forEach((p) => {
      if (p.our_price != null && p.our_price > 0) posted[doneKey(p.brand_id, p.package_key)] = Number(p.our_price);
    });

    // Same products and order as Proposed Price Changes: company, then name.
    const brands = ((brandData as PricingBrand[]) ?? [])
      .slice()
      .sort((a, b) => (a.company ?? "~").localeCompare(b.company ?? "~") || a.name.localeCompare(b.name));

    const out: Record<CanKey, Row[]> = { "6pk": [], "4pack": [], single: [] };
    const starts: Record<string, string> = {};
    for (const size of SIZES) {
      const k = size.key;
      for (const b of brands) {
        const analysis = analysisByBrand[b.id];
        const p = analysis ? pkgs[analysis.id]?.[k] : undefined;
        const ownRule = OWN_PRICE.find((o) => o.key === k && o.match.test(b.name));
        const switchedOn = !!p && p.enabled !== false;
        if (!switchedOn && !ownRule) continue;
        const ownKey = ownRule ? ownPriceKey(b.id, k) : null;
        if (ownRule && ownKey) starts[ownKey] = ownRule.start.toFixed(2);
        out[k].push({ brandId: b.id, name: b.name, posted: posted[doneKey(b.id, k)] ?? null, ownKey });
      }
    }
    const doneMap: Record<string, number> = {};
    (doneData as DoneRow[] | null)?.forEach((d) => {
      doneMap[doneKey(d.brand_id, d.package_key)] = Number(d.ptd);
    });
    setRowsByKey(out);
    setOwnStarts(starts);
    setDone(doneMap);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional fetch-on-mount
    load();
  }, [load]);

  // Done checks from other screens, live.
  useEffect(() => {
    const channel = supabase
      .channel("abc-price-change-done")
      .on("postgres_changes", { event: "*", schema: "public", table: "abc_price_change_done" }, (payload) => {
        if (payload.eventType === "DELETE") {
          const o = payload.old as Partial<DoneRow>;
          if (!o.brand_id || !o.package_key) return;
          const key = doneKey(o.brand_id, o.package_key);
          setDone((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
          return;
        }
        const r = payload.new as DoneRow;
        setDone((prev) => ({ ...prev, [doneKey(r.brand_id, r.package_key)]: Number(r.ptd) }));
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase]);

  async function toggleDone(brandId: string, k: CanKey, ptd: number, checked: boolean) {
    const key = doneKey(brandId, k);
    const before = done[key];
    setDone((prev) => {
      const next = { ...prev };
      if (checked) next[key] = ptd;
      else delete next[key];
      return next;
    });
    if (checked) {
      const { data: auth } = await supabase.auth.getUser();
      const { error } = await supabase.from("abc_price_change_done").upsert(
        { brand_id: brandId, package_key: k, ptd, done_by: auth.user?.id ?? null, done_at: new Date().toISOString() },
        { onConflict: "brand_id,package_key" },
      );
      if (error) {
        console.error("Done save failed:", error.message);
        setDone((prev) => {
          const next = { ...prev };
          if (before != null) next[key] = before;
          else delete next[key];
          return next;
        });
      }
    } else {
      const { error } = await supabase.from("abc_price_change_done").delete().eq("brand_id", brandId).eq("package_key", k);
      if (error) {
        console.error("Done clear failed:", error.message);
        if (before != null) setDone((prev) => ({ ...prev, [key]: before }));
      }
    }
  }

  return (
    <div className="flex flex-col space-y-5">
      <h1 className="text-lg font-semibold text-neutral-100">ABC Price Changes</h1>
      {loading || !shelf.ready ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : (
        SIZES.map((size) => (
          <SizeBlock
            key={size.key}
            sizeKey={size.key}
            title={size.title}
            rows={rowsByKey[size.key]}
            values={shelf.values}
            onValue={shelf.setValue}
            done={done}
            onDone={toggleDone}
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
  values,
  onValue,
  done,
  onDone,
}: {
  sizeKey: CanKey;
  title: string;
  rows: Row[];
  values: Record<string, string>;
  onValue: (key: string, v: string) => void;
  done: Record<string, number>;
  onDone: (brandId: string, k: CanKey, ptd: number, checked: boolean) => void;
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

  const lineShelf = parseFloat((values[sizeKey] ?? "").replace(/[$,]/g, ""));
  const th = "whitespace-nowrap px-2.5 py-2 text-right text-[13px] font-semibold text-neutral-400";
  const td = "px-2.5 py-2 text-right";
  const box =
    "w-24 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-1 text-right text-sm text-neutral-100 focus:border-neutral-500 focus:outline-none";
  // A row that needs a change on the ABC portal: the sidebar's soft green highlight.
  const needsStyle = {
    backgroundImage: "linear-gradient(90deg, color-mix(in srgb, var(--fcb-accent) 12%, transparent), color-mix(in srgb, var(--fcb-accent) 3%, transparent))",
  };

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
              <th />
              <th />
              <th className="px-2.5 pt-2 text-right">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`${title} new shelf price`}
                  value={values[sizeKey] ?? ""}
                  onChange={(e) => onValue(sizeKey, e.target.value)}
                  className={box}
                />
              </th>
              <th />
              <th />
              <th />
            </tr>
            <tr>
              <th className="whitespace-nowrap border-b border-white/10 px-2.5 py-2 text-left text-[13px] font-semibold text-neutral-400">
                Product
              </th>
              <th className={`${th} border-b border-white/10`}>
                Current ABC posted PTD
                <br />
                (per case)
              </th>
              <th className={`${th} border-b border-white/10`}>
                New shelf price
                <br />
                (PTR 28% + PTC 32.5%)
              </th>
              <th className={`${th} border-b border-white/10`}>
                New PTD
                <br />
                (per case)
              </th>
              <th className={`${th} border-b border-white/10`}>
                Change
                <br />
                (per case)
              </th>
              <th className="whitespace-nowrap border-b border-white/10 px-2.5 py-2 text-center text-[13px] font-semibold text-neutral-400">
                Done
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-2.5 py-3 text-neutral-500">
                  No products in this size.
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const shelf = r.ownKey ? parseFloat((values[r.ownKey] ?? "").replace(/[$,]/g, "")) : lineShelf;
              const newPtd = ptdFromShelf(sizeKey, shelf);
              const needs = newPtd != null && (r.posted == null || Math.abs(newPtd - r.posted) > 0.004);
              const doneFor = done[doneKey(r.brandId, sizeKey)];
              const isDone = needs && newPtd != null && doneFor != null && Math.abs(doneFor - newPtd) < 0.005;
              const diff = newPtd != null && r.posted != null ? newPtd - r.posted : null;
              const cell = "border-b border-white/5";
              return (
                <tr key={r.brandId} style={needs && !isDone ? needsStyle : undefined} className={isDone ? "text-neutral-500" : ""}>
                  <td
                    className={`${cell} whitespace-nowrap px-2.5 py-2 text-left font-medium ${isDone ? "line-through" : ""}`}
                    style={needs && !isDone ? { boxShadow: "inset 3px 0 0 var(--fcb-accent)" } : undefined}
                  >
                    {r.name}
                  </td>
                  <td className={`${cell} ${td}`}>{r.posted != null ? fmtDollar(r.posted) : dash}</td>
                  <td className={`${cell} ${td}`}>
                    {r.ownKey ? (
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`${r.name} new shelf price`}
                        value={values[r.ownKey] ?? ""}
                        onChange={(e) => onValue(r.ownKey as string, e.target.value)}
                        className={box}
                      />
                    ) : shelf > 0 ? (
                      fmtDollar(shelf)
                    ) : (
                      dash
                    )}
                  </td>
                  <td className={`${cell} ${td}`}>{newPtd != null ? fmtDollar(newPtd) : dash}</td>
                  <td className={`${cell} ${td}`}>
                    {newPtd == null ? (
                      dash
                    ) : r.posted == null ? (
                      <span className={isDone ? "" : "text-[color:var(--fcb-accent)]"}>Not posted yet</span>
                    ) : !needs ? (
                      <span className="text-neutral-500">No change</span>
                    ) : (
                      <span className={isDone ? "" : diff != null && diff < 0 ? "text-red-400" : "text-[color:var(--fcb-accent)]"}>
                        {diff != null && diff < 0 ? "−" : "+"}
                        {fmtDollar(Math.abs(diff ?? 0))}
                      </span>
                    )}
                  </td>
                  <td className={`${cell} px-2.5 py-2 text-center`}>
                    <input
                      type="checkbox"
                      aria-label={`${r.name} posted on the ABC portal`}
                      disabled={!needs || newPtd == null}
                      checked={isDone}
                      onChange={(e) => newPtd != null && onDone(r.brandId, sizeKey, newPtd, e.target.checked)}
                      className="h-4 w-4 cursor-pointer accent-[color:var(--fcb-accent)] disabled:cursor-default disabled:opacity-25"
                    />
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
