"use client";

// Operations → Ingredient Inventory (added 2026-12-21, per Chad). Plan:
// claude/ingredient-inventory-plan.md. Built to match the approved preview:
// tabs Grain / Hops / Yeast / What We Can Brew (opens first). On hand is
// Ekos's own number (Home → Ingredients), read by the morning Ekos sync.
// What We Can Brew: each beer's latest Ekos grain bill scaled to 30 BBL vs
// the grain on hand — the most BBL we could brew if we brewed only that beer
// (rounded down to FCB's 15 / 30 / 45 / 60 BBL batches) and the malt that
// runs out first. Click a beer for its grain bill. Math: lib/ingredientInventory.ts.
// 2026-12-22, per Chad ("select 15 bbls of big daddy, and see what we would be
// short on"): the card on top — pick a beer and a batch size, see need / on
// hand / short for its grain, hops and yeast.

import { Fragment, useMemo, useState } from "react";
import NewBadge from "@/components/NewBadge";
import { BATCH_SIZES, needFor, tabFor, whatWeCanBrew, type BatchCostRow, type IngredientRow, type Tab } from "@/lib/ingredientInventory";
import { useNewFeature, useNewOnTab } from "@/lib/newFeatures";
import { screenWipe } from "@/lib/screenWipe";

const TABS: { key: Tab | "brew"; label: string }[] = [
  { key: "grain", label: "Grain" },
  { key: "hops", label: "Hops" },
  { key: "yeast", label: "Yeast" },
  { key: "brew", label: "What We Can Brew" },
];

const NEED_GROUPS: { key: Tab; label: string }[] = [
  { key: "grain", label: "Grain" },
  { key: "hops", label: "Hops" },
  { key: "yeast", label: "Yeast" },
];

// A picked tab — the app's soft green highlight (never solid bright green).
const TAB_ON =
  "inline-flex min-h-10 items-center rounded-full border border-[#6abc46]/45 fcb-selected bg-gradient-to-r from-[#6abc46]/25 to-[#6abc46]/5 px-4 text-sm font-semibold text-neutral-50";
const TAB_OFF =
  "inline-flex min-h-10 items-center rounded-full border border-neutral-700 px-4 text-sm font-semibold text-neutral-200 hover:border-[#6abc46]/50 hover:text-neutral-50";

const TH = "px-4 py-2.5 text-right font-semibold uppercase tracking-wide";
const THL = "px-4 py-2.5 text-left font-semibold uppercase tracking-wide";
const TD = "px-4 py-2.5 text-right tabular-nums";
const TDL = "px-4 py-2.5 text-left";

const whole = (n: number) => Math.round(n).toLocaleString("en-US");
const oneDec = (n: number) => (Math.round(n * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });

function unitLabel(uom: string | null): string {
  const u = (uom ?? "").toLowerCase();
  if (u.startsWith("pound")) return "lb";
  if (u.startsWith("gram")) return "g";
  if (u.startsWith("kilogram")) return "kg";
  if (u.startsWith("each")) return "each";
  return uom ?? "";
}

function syncedText(items: IngredientRow[]): string | null {
  const latest = items.reduce<string | null>((a, i) => (!a || i.synced_at > a ? i.synced_at : a), null);
  if (!latest) return null;
  return new Date(latest).toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    month: "numeric",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function IngredientInventoryClient({ items, batches }: { items: IngredientRow[]; batches: BatchCostRow[] }) {
  const [tab, setTab] = useState<Tab | "brew">("brew");
  const [open, setOpen] = useState<string | null>(null);

  const [pickedBeer, setPickedBeer] = useState<string | null>(null);
  const [size, setSize] = useState(BATCH_SIZES[0]);
  const shortNew = useNewFeature("feature:ingredient-short-on");
  const brewTabNew = useNewOnTab("/ingredient-inventory", "brew");

  const brew = useMemo(() => whatWeCanBrew(items, batches), [items, batches]);
  const beer = brew.find((b) => b.key === pickedBeer) ?? brew[0];
  const needs = useMemo(() => (beer ? needFor(items, batches, beer.key, size) : null), [items, batches, beer, size]);
  const shortCount = needs?.lines?.filter((l) => l.short > 0).length ?? 0;
  const byTab = useMemo(() => {
    const m: Record<Tab, IngredientRow[]> = { grain: [], hops: [], yeast: [] };
    for (const i of items) {
      const t = tabFor(i);
      if (t && Number(i.on_hand) > 0) m[t].push(i);
    }
    for (const t of Object.keys(m) as Tab[]) m[t].sort((a, b) => Number(b.on_hand) - Number(a.on_hand));
    return m;
  }, [items]);
  const synced = syncedText(items);

  return (
    <div className="flex flex-col space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-neutral-100">Ingredient Inventory</h1>
        <p className="text-sm text-neutral-400">
          {synced ? `On hand from Ekos — last synced ${synced}` : "Nothing synced from Ekos yet — fills in after the next morning Ekos sync."}
        </p>
      </div>

      <div className="flex flex-wrap gap-2.5">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => screenWipe(() => setTab(t.key), tab === t.key)} className={tab === t.key ? TAB_ON : TAB_OFF}>
            {t.label}
            {t.key === "brew" && brewTabNew && <NewBadge inline />}
          </button>
        ))}
      </div>

      {tab === "brew" && beer && (
        <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4">
          <h2 className="mb-3 text-base font-semibold text-neutral-100">
            What would we be short on?
            {shortNew.isNew && <NewBadge inline />}
          </h2>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">Beer</p>
          <div className="mb-5 flex flex-wrap gap-2.5">
            {brew.map((b) => (
              <button
                key={b.key}
                type="button"
                aria-pressed={b.key === beer.key}
                onClick={() => {
                  shortNew.dismiss();
                  setPickedBeer(b.key);
                }}
                className={b.key === beer.key ? TAB_ON : TAB_OFF}
              >
                {b.beer}
              </button>
            ))}
          </div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">Batch size</p>
          <div className="mb-6 flex flex-wrap gap-2.5">
            {BATCH_SIZES.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={s === size}
                onClick={() => {
                  shortNew.dismiss();
                  setSize(s);
                }}
                className={s === size ? TAB_ON : TAB_OFF}
              >
                {s} BBL
              </button>
            ))}
          </div>
          {needs && !needs.lines && (
            <p className="text-sm text-neutral-300">Batch {needs.batch} has no BBL brewed in Ekos, so the amounts can&apos;t be worked out.</p>
          )}
          {needs?.lines && (
            <>
              <p className={`mb-3 text-base font-semibold ${shortCount ? "text-red-300" : "text-[#9fdc80]"}`}>
                {shortCount ? `Short on ${shortCount} of ${needs.lines.length} ingredients` : "We have everything on this list"} for {size} BBL of {beer.beer}
              </p>
              <div className="overflow-x-auto rounded-lg border border-neutral-800">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="text-xs text-neutral-400">
                      <th className={THL}>Ingredient</th>
                      <th className={TH}>Need for {size} BBL</th>
                      <th className={TH}>On hand</th>
                      <th className={TH}>Short</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-900 text-neutral-200">
                    {NEED_GROUPS.map((g) => {
                      const lines = needs.lines?.filter((l) => l.group === g.key) ?? [];
                      return (
                        <Fragment key={g.key}>
                          <tr>
                            <td colSpan={4} className="bg-black/25 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-neutral-300">
                              {g.label}
                            </td>
                          </tr>
                          {lines.length === 0 && (
                            <tr>
                              <td colSpan={4} className={`${TDL} text-neutral-400`}>
                                No {g.label.toLowerCase()} logged on batch {needs.batch} in Ekos
                              </td>
                            </tr>
                          )}
                          {lines.map((l) => (
                            <tr key={l.name}>
                              <td className={`${TDL} font-medium`}>{l.name}</td>
                              <td className={TD}>
                                {oneDec(l.need)} {l.uom}
                              </td>
                              <td className={TD}>
                                {oneDec(l.onHand)} {l.uom}
                              </td>
                              <td className={TD}>
                                {l.short > 0 ? (
                                  <span className="inline-block rounded-full bg-red-500/15 px-3 py-0.5 text-xs font-semibold text-red-300">
                                    {oneDec(l.short)} {l.uom}
                                  </span>
                                ) : (
                                  <span className="text-neutral-500">—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-neutral-400">Amounts from Ekos batch {needs.batch}</p>
            </>
          )}
        </div>
      )}

      {tab === "brew" ? (
        <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4">
          <h2 className="text-base font-semibold text-neutral-100">What We Can Brew (grain on hand)</h2>
          <p className="mb-3 text-sm text-neutral-400">Click a beer to see its grain bill.</p>
          {brew.length === 0 ? (
            <p className="text-sm text-neutral-400">No Ekos grain bills found yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-neutral-800">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="text-xs text-neutral-400">
                    <th className={THL}>Beer</th>
                    <th className={TH}>Most we can brew (BBL, if brewed alone)</th>
                    <th className={THL}>Runs out first</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-900 text-neutral-200">
                  {brew.map((b) => {
                    const isOpen = open === b.key;
                    const pill =
                      b.mostBbl === null
                        ? ""
                        : b.mostBbl === 0
                          ? "bg-red-500/15 text-red-300"
                          : b.mostBbl < 30
                            ? "bg-amber-500/15 text-amber-300"
                            : "bg-[#6abc46]/15 text-[#9fdc80]";
                    return (
                      <Fragment key={b.key}>
                        <tr
                          className="cursor-pointer hover:bg-[#6abc46]/10"
                          onClick={() => setOpen(isOpen ? null : b.key)}
                        >
                          <td className={`${TDL} font-medium`}>
                            <span className={`mr-2 inline-block text-neutral-500 transition-transform ${isOpen ? "rotate-90" : ""}`}>▶</span>
                            {b.beer}
                          </td>
                          <td className={TD}>
                            {b.mostBbl === null ? (
                              <span className="text-neutral-500">—</span>
                            ) : (
                              <span className={`inline-block rounded-full px-3 py-0.5 text-xs font-semibold ${pill}`}>{b.mostBbl} BBL</span>
                            )}
                          </td>
                          <td className={TDL}>
                            {b.mostBbl === null ? (
                              <span className="text-neutral-400">Batch {b.batch} has no BBL brewed in Ekos</span>
                            ) : (
                              b.runsOutFirst
                            )}
                          </td>
                        </tr>
                        {isOpen && (
                          <tr>
                            <td colSpan={3} className="bg-black/25 px-4 pb-4 pl-10">
                              {b.lines.length > 0 && (
                                <table className="w-full border-collapse text-sm">
                                  <thead>
                                    <tr className="text-xs text-neutral-400">
                                      <th className={THL}>Malt</th>
                                      <th className={TH}>Needed per 30 BBL batch (lb)</th>
                                      <th className={TH}>On hand (lb)</th>
                                      <th className={TH}>BBL this covers</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-neutral-900">
                                    {b.lines.map((l) => {
                                      const limit = l.malt === b.runsOutFirst;
                                      return (
                                        <tr key={l.malt}>
                                          <td className={`${TDL} ${limit ? "font-semibold text-amber-300" : ""}`}>{l.malt}</td>
                                          <td className={TD}>{whole(l.needPer30)}</td>
                                          <td className={TD}>{whole(l.onHand)}</td>
                                          <td className={`${TD} ${limit ? "font-semibold text-amber-300" : ""}`}>{whole(l.bblCovered)}</td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              )}
                              <p className="mt-2 text-xs text-neutral-400">From Ekos batch {b.batch}</p>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4">
          <h2 className="mb-3 text-base font-semibold text-neutral-100">{TABS.find((t) => t.key === tab)?.label}</h2>
          {byTab[tab].length === 0 ? (
            <p className="text-sm text-neutral-400">Nothing on hand in Ekos.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-neutral-800">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="text-xs text-neutral-400">
                    <th className={THL}>{tab === "grain" ? "Malt (Ekos name)" : tab === "hops" ? "Hop" : "Yeast"}</th>
                    <th className={TH}>On hand</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-900 text-neutral-200">
                  {byTab[tab].map((i) => (
                    <tr key={i.item_name}>
                      <td className={TDL}>{i.item_name}</td>
                      <td className={TD}>
                        {tab === "hops" ? oneDec(Number(i.on_hand)) : whole(Number(i.on_hand))} {unitLabel(i.uom)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
