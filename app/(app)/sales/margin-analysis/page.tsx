"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { logChange } from "@/lib/audit";
import type {
  PricingBrand,
  MarginAnalysis,
  MarginAnalysisPackage,
  PriceListPackageKey,
  PackagingComponentRow,
  PackageLaborCostRow,
} from "@/lib/types/db";
import { PRICE_LIST_PACKAGE_KEYS } from "@/lib/types/db";
import {
  PKG_META,
  CAN_KEYS,
  KEG_KEYS,
  calcPkg,
  calcBatchCan,
  calcBatchKeg,
  fmtDollar,
  fmtRounded,
  fmtPct,
  calcMargins,
  priceForMargin,
  ekosBatchTest,
  SHELF_UNIT,
  STANDARD_BATCH_BBL,
  STANDARD_LOSS_BBL,
  pkgName,
  POSTING_DISTRIBUTORS,
  laborLines,
  laborForBatch,
} from "@/lib/marginAnalysis";
import { useNewFeature, useAnyNewFeature, featureIdsInside } from "@/lib/newFeatures";
import NewBadge from "@/components/NewBadge";
import { calcPackagingCost, PACKAGE_COMPOSITION, PACKAGING_COMPONENT_LABELS } from "@/lib/costPerCase";
import { screenWipe } from "@/lib/screenWipe";

// packCost/labor an admin can now edit under Sales > Cost Per Case — these
// live values are what "no override" packages actually fall back to;
// PKG_META's own packCost/labor are only used if those tables are somehow
// empty (shouldn't happen once Cost Per Case's migration has run).
type LiveDefaults = Record<PriceListPackageKey, { packCost: number; labor: number }>;

function buildLiveDefaults(
  packagingPrices: Record<string, number>,
  laborCosts: Record<string, number>
): LiveDefaults {
  const result = {} as LiveDefaults;
  PRICE_LIST_PACKAGE_KEYS.forEach((k) => {
    const m = PKG_META[k];
    result[k] = {
      packCost: m.isKeg ? 0 : calcPackagingCost(k, packagingPrices),
      labor: laborCosts[k] ?? m.labor,
    };
  });
  return result;
}

// One package row's editable fields while creating/editing an analysis.
interface PackageDraft {
  enabled: boolean;
  ptr: string; // kept as text while editing, parsed on save/preview
  ptd: string;
  packCost: string;
  labor: string;
  yieldAmt: string;
}

interface AnalysisDraft {
  batchCost: string;
  yieldBbls: string;
  packages: Record<PriceListPackageKey, PackageDraft>;
}

function emptyPackageDraft(key: PriceListPackageKey): PackageDraft {
  const m = PKG_META[key];
  return {
    enabled: !m.isKeg,
    ptr: "",
    ptd: "",
    packCost: "",
    labor: "",
    yieldAmt: "",
  };
}

function emptyDraft(): AnalysisDraft {
  const packages = {} as Record<PriceListPackageKey, PackageDraft>;
  PRICE_LIST_PACKAGE_KEYS.forEach((k) => {
    packages[k] = emptyPackageDraft(k);
  });
  return { batchCost: "", yieldBbls: "30", packages };
}

function draftFromExisting(
  analysis: MarginAnalysis,
  packages: Record<PriceListPackageKey, MarginAnalysisPackage>
): AnalysisDraft {
  const pkgDraft = {} as Record<PriceListPackageKey, PackageDraft>;
  PRICE_LIST_PACKAGE_KEYS.forEach((k) => {
    const p = packages[k];
    pkgDraft[k] = {
      enabled: p?.enabled ?? !PKG_META[k].isKeg,
      ptr: p?.ptr != null ? String(p.ptr) : "",
      ptd: p?.ptd != null ? String(p.ptd) : "",
      packCost: p?.pack_cost != null ? String(p.pack_cost) : "",
      labor: p?.labor != null ? String(p.labor) : "",
      yieldAmt: p?.yield_amt != null ? String(p.yield_amt) : "",
    };
  });
  return {
    batchCost: String(analysis.batch_cost ?? ""),
    yieldBbls: String(analysis.yield_bbls ?? "30"),
    packages: pkgDraft,
  };
}

function num(s: string): number {
  return parseFloat(s) || 0;
}

// Computes the batch-economics preview for one package row of a draft —
// used both while editing (live preview) and isn't needed after save since
// the detail view reads straight from the database.
function previewFor(
  pkg: PackageDraft,
  key: PriceListPackageKey,
  batchCostStr: string,
  liveDefaults: LiveDefaults
) {
  const m = PKG_META[key];
  const ptr = num(pkg.ptr);
  const ptd = num(pkg.ptd);
  if (!ptr || !ptd) return null;
  const calc = calcPkg(ptr, ptd, m.units);
  if (!calc) return null;
  const batchCost = num(batchCostStr);
  const defaults = liveDefaults[key];
  const labor = pkg.labor ? num(pkg.labor) : defaults.labor;
  const yieldAmt = pkg.yieldAmt ? num(pkg.yieldAmt) : m.defaultYield;
  if (m.isKeg) {
    return calcBatchKeg(calc.ptd, yieldAmt, batchCost, labor);
  }
  const packCost = pkg.packCost ? num(pkg.packCost) : defaults.packCost;
  return calcBatchCan(calc.ptd, yieldAmt, batchCost, packCost, labor);
}

// The three companies the brand list is split into (Chad, 2026-12-09:
// "they need to be sepearted, FCB, Speakeasy, Sonoma Cider") — the same names
// pricing_brands.company already uses for Contribution Margin.
const COMPANIES = ["Full Circle Brewing", "Speakeasy Ales & Lagers", "Sonoma Cider"];

// Slider settings for one package while trying numbers. Shared live with
// everyone on the same brand (margin_analysis_live, 2026-12-10); the saved
// analysis never changes from here.
interface TryState {
  ourPrice: number;
  dist: number; // distributor margin, %
  store: number; // store margin, %
  // Shelf price per unit held steady while the margin sliders move
  // (2026-12-10, Chad: "lets not have the store and distributor margin change
  // the shelf price"). Cleared when our price is set another way.
  shelfHold?: number;
}

// One row of margin_analysis_live (see sql/margin_analysis_live.sql).
interface LiveRow {
  analysis_id: string;
  package_key: string;
  our_price: number | string;
  dist_margin: number | string;
  store_margin: number | string;
  shelf_hold: number | string | null;
  updated_by: string | null;
}
const isPackageKey = (k: unknown): k is PriceListPackageKey =>
  typeof k === "string" && (PRICE_LIST_PACKAGE_KEYS as readonly string[]).includes(k);
const liveToTry = (r: LiveRow): TryState => ({
  ourPrice: Number(r.our_price) || 0,
  dist: Number(r.dist_margin),
  store: Number(r.store_margin),
  shelfHold: r.shelf_hold == null ? undefined : Number(r.shelf_hold),
});

const DEFAULT_STORE_MARGIN = 28; // % — FCB's usual store margin (cider pricing, 2026-12-07)

const fmtPctN = (n: number) => `${n.toFixed(1)}%`;
const money = (n: number) => (n < 0 ? "-" : "") + fmtDollar(Math.abs(n));
const moneyRounded = (n: number) => (n < 0 ? "-" : "") + fmtRounded(Math.abs(n));

// Slider look (filled green track + raised knob), kept here since only this
// page uses sliders like this. Uses the site accent so Customize still works.
const RANGE_CSS = `
.ma-range { -webkit-appearance: none; appearance: none; width: 100%; height: 22px; background: transparent; margin: 0; cursor: pointer; }
.ma-range:focus { outline: none; }
.ma-range::-webkit-slider-runnable-track { height: 8px; border-radius: 999px;
  background: linear-gradient(90deg, color-mix(in srgb, var(--fcb-accent) 55%, transparent) 0 var(--p, 50%), rgba(0,0,0,0.75) var(--p, 50%));
  box-shadow: inset 0 1px 3px rgba(0,0,0,0.7), 0 0 0 1px color-mix(in srgb, var(--fcb-accent) 14%, transparent); }
.ma-range::-moz-range-track { height: 8px; border-radius: 999px; background: rgba(0,0,0,0.75); box-shadow: inset 0 1px 3px rgba(0,0,0,0.7); }
.ma-range::-moz-range-progress { height: 8px; border-radius: 999px; background: color-mix(in srgb, var(--fcb-accent) 55%, transparent); }
.ma-range::-webkit-slider-thumb { -webkit-appearance: none; width: 20px; height: 20px; margin-top: -6px; border-radius: 50%;
  background: linear-gradient(180deg, #2a3630, #151c18); border: 1px solid color-mix(in srgb, var(--fcb-accent) 45%, transparent);
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.15), 0 2px 0 #050706, 0 0 14px color-mix(in srgb, var(--fcb-accent) 25%, transparent); }
.ma-range::-moz-range-thumb { width: 20px; height: 20px; border-radius: 50%;
  background: linear-gradient(180deg, #2a3630, #151c18); border: 1px solid color-mix(in srgb, var(--fcb-accent) 45%, transparent);
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.15), 0 2px 0 #050706, 0 0 14px color-mix(in srgb, var(--fcb-accent) 25%, transparent); }
`;

const PILL = "rounded-md border px-3 py-1.5 text-xs";
const PILL_OFF = "border-neutral-700 text-neutral-300 hover:bg-neutral-900";
const PILL_ON =
  "border-[#6abc46]/45 fcb-selected bg-gradient-to-r from-[#6abc46]/25 to-[#6abc46]/5 text-neutral-50 shadow-[0_0_24px_rgba(106,188,70,0.14)]";
const GROUP_LABEL = "text-[11px] font-bold uppercase tracking-wider text-[color:var(--fcb-accent)]";

// "What's posted now" (2026-12-09): CA ABC postings per brand + package
// (sql/margin_analysis_postings.sql). A snapshot — nothing on this page changes it.
interface PostingRow {
  brand_id: string;
  package_key: PriceListPackageKey;
  our_price: number | null;
  dist_prices: Record<string, number> | null;
  typical_store_price: number | null;
  as_of: string | null;
}

// Light grey block (Chad, 2026-12-09: "what if we add a light grey background
// for the block") so it doesn't look like the working blocks below it.
const POSTED_STYLE: React.CSSProperties = {
  borderRadius: 20,
  background: "#2a2e2c",
  border: "1px solid #3a403d",
  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08), 0 4px 0 rgba(0,0,0,0.6), 0 14px 30px rgba(0,0,0,0.5)",
};

interface EkosBatchCostRow {
  batch_title: string;
  product_name: string | null;
  start_date: string | null;
  yield_bbl: number | null;
  ingredient_cost: number;
  updated_at: string;
  // Grouped Ekos Bill of Materials lines (sql/margin_batch_ingredients.sql).
  ingredient_lines?: { key: string; items: { name: string; qty: number; uom: string; cost: number }[] }[] | null;
}

export default function MarginAnalysisPage() {
  const supabase = useMemo(() => createClient(), []);

  const [brands, setBrands] = useState<PricingBrand[]>([]);
  const [analyses, setAnalyses] = useState<Record<string, MarginAnalysis>>({}); // key: brand_id
  const [packagesByAnalysis, setPackagesByAnalysis] = useState<
    Record<string, Record<PriceListPackageKey, MarginAnalysisPackage>>
  >({});
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [selectedBrandId, setSelectedBrandId] = useState<string | null>(null);
  const [mode, setMode] = useState<"list" | "detail" | "form">("list");
  const [selectedPackageKey, setSelectedPackageKey] = useState<PriceListPackageKey | null>(null);
  const [draft, setDraft] = useState<AnalysisDraft | null>(null);

  const [newBrandCompany, setNewBrandCompany] = useState("");
  // Add Brand pop-up (Chad, 2026-12-09: "make a new button, clicking it brings
  // up a popup … where you enter the information").
  const [addOpen, setAddOpen] = useState(false);
  const [postings, setPostings] = useState<Record<string, Partial<Record<PriceListPackageKey, PostingRow>>>>({});
  // Company picked on the Edit / New form (2026-12-09, Chad: "theres no way for
  // me to set the company" — for brands added before companies, e.g. Lime 30).
  const [formCompany, setFormCompany] = useState("");
  const [newBrandName, setNewBrandName] = useState("");
  const [addingBrand, setAddingBrand] = useState(false);

  const [packagingPrices, setPackagingPrices] = useState<Record<string, number>>({});
  const [laborCosts, setLaborCosts] = useState<Record<string, number>>({});
  const liveDefaults = useMemo(
    () => buildLiveDefaults(packagingPrices, laborCosts),
    [packagingPrices, laborCosts]
  );
  // The Edit / New form's labor placeholder + preview use the brewing +
  // packaging labor breakdown (Chad, 2026-12-09), beer or cider by company.
  const formDefaults = useMemo(() => {
    const out = { ...liveDefaults };
    PRICE_LIST_PACKAGE_KEYS.forEach((k) => {
      out[k] = { ...liveDefaults[k], labor: laborForBatch(k, formCompany === "Sonoma Cider") };
    });
    return out;
  }, [liveDefaults, formCompany]);

  // "Try different numbers" — per package, until Reset or leaving the brand.
  const [tries, setTries] = useState<Partial<Record<PriceListPackageKey, TryState>>>({});
  const [ekosBusy, setEkosBusy] = useState(false);
  const [ekosLine, setEkosLine] = useState<{ ok: boolean; text: string } | null>(null);

  const newAddBrand = useNewFeature("feature:margin-add-brand-popup");
  const newPostedNow = useNewFeature("feature:margin-posted-now");
  const newMarginsTable = useNewFeature("feature:margin-by-package");
  const newTryNumbers = useNewFeature("feature:margin-try-numbers");
  const newTargets = useNewFeature("feature:margin-targets");
  const newShelfPrice = useNewFeature("feature:margin-shelf-price");
  const newCostDetails = useNewFeature("feature:margin-cost-details");
  // New! on the brand cards while anything new on the brand page hasn't been
  // clicked yet — the trail from the sidebar to where the new things are.
  const brandPageNew = useAnyNewFeature(featureIdsInside("/sales/margin-analysis", "brand"));
  // Opening ANY one brand clears the New! on all the brand cards (Chad,
  // 2026-12-09: "needs to go away when you click on only one of the
  // products … nobody wants to click on 13 things"). The new things inside
  // still carry their own New!.
  const newBrandCards = useNewFeature("feature:margin-brand-cards");
  // Live Try different numbers (2026-12-10): its own brand-card gate so the
  // trail shows again for people who already cleared the first one.
  const newBrandCardsLive = useNewFeature("feature:margin-brand-cards-live");
  const newLive = useNewFeature("feature:margin-live");
  const newEkosCost = useNewFeature("feature:margin-ekos-cost");

  const load = useCallback(async () => {
    setLoading(true);

    const {
      data: { user },
    } = await supabase.auth.getUser();
    setUserId(user?.id ?? null);

    // Live packaging-component and labor prices from Sales > Cost Per Case —
    // these are what package rows fall back to when a brand doesn't set its
    // own override.
    const { data: componentData } = await supabase.from("packaging_components").select("*");
    const componentMap: Record<string, number> = {};
    (componentData as PackagingComponentRow[] | null)?.forEach((c) => {
      componentMap[c.component_key] = c.price;
    });
    setPackagingPrices(componentMap);

    const { data: laborData } = await supabase.from("package_labor_costs").select("*");
    const laborMap: Record<string, number> = {};
    (laborData as PackageLaborCostRow[] | null)?.forEach((l) => {
      laborMap[l.package_key] = l.labor;
    });
    setLaborCosts(laborMap);

    const { data: brandData } = await supabase
      .from("pricing_brands")
      .select("*")
      .eq("active", true)
      .order("sort_order", { ascending: true, nullsFirst: false })
      .order("name");
    setBrands((brandData as PricingBrand[]) ?? []);

    const { data: analysisData } = await supabase.from("margin_analyses").select("*");
    const analysisMap: Record<string, MarginAnalysis> = {};
    (analysisData as MarginAnalysis[] | null)?.forEach((a) => {
      analysisMap[a.brand_id] = a;
    });
    setAnalyses(analysisMap);

    const { data: packageData } = await supabase.from("margin_analysis_packages").select("*");
    const pkgMap: Record<string, Record<PriceListPackageKey, MarginAnalysisPackage>> = {};
    (packageData as MarginAnalysisPackage[] | null)?.forEach((p) => {
      if (!pkgMap[p.analysis_id]) pkgMap[p.analysis_id] = {} as Record<
        PriceListPackageKey,
        MarginAnalysisPackage
      >;
      pkgMap[p.analysis_id][p.package_key] = p;
    });
    setPackagesByAnalysis(pkgMap);

    const { data: postingData } = await supabase.from("abc_price_postings").select("*");
    const postMap: Record<string, Partial<Record<PriceListPackageKey, PostingRow>>> = {};
    (postingData as PostingRow[] | null)?.forEach((p) => {
      if (!postMap[p.brand_id]) postMap[p.brand_id] = {};
      postMap[p.brand_id][p.package_key] = p;
    });
    setPostings(postMap);

    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional fetch-on-mount
    load();
  }, [load]);

  async function handleAddBrand(e: React.FormEvent) {
    e.preventDefault();
    const name = newBrandName.trim();
    if (!name || !newBrandCompany) return;
    setAddingBrand(true);

    const nextSortOrder = brands.reduce((max, b) => Math.max(max, b.sort_order ?? 0), 0) + 1;
    const { error } = await supabase
      .from("pricing_brands")
      .insert({ name, sort_order: nextSortOrder, company: newBrandCompany });

    if (!error) {
      setNewBrandName("");
      setNewBrandCompany("");
      setAddOpen(false);
      await load();
    }
    setAddingBrand(false);
  }

  function openBrand(brandId: string) {
    setSelectedBrandId(brandId);
    setFormCompany(brands.find((b) => b.id === brandId)?.company ?? "");
    setTries({});
    setEkosLine(null);
    const analysis = analyses[brandId];
    if (analysis) {
      const pkgs = packagesByAnalysis[analysis.id];
      const first = PRICE_LIST_PACKAGE_KEYS.find((k) => pkgs?.[k]?.enabled !== false && (pkgs?.[k]?.ptd ?? 0) > 0);
      setSelectedPackageKey(first ?? PRICE_LIST_PACKAGE_KEYS[0]);
      setMode("detail");
    } else {
      setSelectedPackageKey(null);
      setDraft(emptyDraft());
      setMode("form");
    }
  }

  function backToList() {
    setSelectedBrandId(null);
    setMode("list");
    setDraft(null);
    setTries({});
    setEkosLine(null);
  }

  function startEdit() {
    if (!selectedBrandId) return;
    setFormCompany(brands.find((b) => b.id === selectedBrandId)?.company ?? "");
    const analysis = analyses[selectedBrandId];
    if (analysis) {
      const existingPackages =
        packagesByAnalysis[analysis.id] ??
        ({} as Record<PriceListPackageKey, MarginAnalysisPackage>);
      setDraft(draftFromExisting(analysis, existingPackages));
    } else {
      setDraft(emptyDraft());
    }
    setMode("form");
  }

  function cancelForm() {
    if (analyses[selectedBrandId ?? ""]) {
      setMode("detail");
    } else {
      backToList();
    }
    setDraft(null);
  }

  async function handleSave() {
    if (!selectedBrandId || !draft || !userId || !formCompany) return;
    setSaving(true);

    const brandBefore = brands.find((b) => b.id === selectedBrandId);
    if (brandBefore && brandBefore.company !== formCompany) {
      const { error: coErr } = await supabase
        .from("pricing_brands")
        .update({ company: formCompany })
        .eq("id", selectedBrandId);
      if (coErr) {
        setSaving(false);
        return;
      }
      await logChange(supabase, {
        weekId: null,
        tableName: "pricing_brands",
        recordId: selectedBrandId,
        fieldName: "company",
        oldValue: brandBefore.company ?? null,
        newValue: formCompany,
        changedBy: userId,
      });
    }

    const existing = analyses[selectedBrandId];

    const { data: analysisRow, error: analysisError } = await supabase
      .from("margin_analyses")
      .upsert(
        {
          id: existing?.id,
          brand_id: selectedBrandId,
          batch_cost: num(draft.batchCost),
          yield_bbls: num(draft.yieldBbls) || STANDARD_BATCH_BBL,
          updated_by: userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "brand_id" }
      )
      .select()
      .single();

    if (analysisError || !analysisRow) {
      setSaving(false);
      return;
    }

    const analysisId = (analysisRow as MarginAnalysis).id;

    for (const key of PRICE_LIST_PACKAGE_KEYS) {
      const pkg = draft.packages[key];
      await supabase.from("margin_analysis_packages").upsert(
        {
          analysis_id: analysisId,
          package_key: key,
          enabled: pkg.enabled,
          ptr: pkg.ptr ? num(pkg.ptr) : null,
          ptd: pkg.ptd ? num(pkg.ptd) : null,
          pack_cost: pkg.packCost ? num(pkg.packCost) : null,
          labor: pkg.labor ? num(pkg.labor) : null,
          yield_amt: pkg.yieldAmt ? num(pkg.yieldAmt) : null,
          updated_by: userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "analysis_id,package_key" }
      );
    }

    await logChange(supabase, {
      weekId: null,
      tableName: "margin_analyses",
      recordId: analysisId,
      fieldName: "batch_cost",
      oldValue: existing?.batch_cost ?? null,
      newValue: num(draft.batchCost),
      changedBy: userId,
    });

    await load();
    setSaving(false);
    screenWipe(() => {
      setMode("detail");
      setDraft(null);
    });
    // Saving the analysis clears tried numbers, as before — now for everyone.
    resetLive(existing?.id ?? null, "all");
    setTries({});
    if (!selectedPackageKey) setSelectedPackageKey(PRICE_LIST_PACKAGE_KEYS[0]);
  }

  async function handleDelete() {
    if (!selectedBrandId) return;
    const existing = analyses[selectedBrandId];
    if (!existing) return;
    const brand = brands.find((b) => b.id === selectedBrandId);
    if (!window.confirm(`Delete the Margin Analysis for ${brand?.name ?? "this brand"}?`)) return;

    await supabase.from("margin_analyses").delete().eq("id", existing.id);
    backToList();
    await load();
  }

  // "Pull latest batch cost from Ekos" (Chad, 2026-12-09). The automatic Ekos
  // sync saves every in-tank batch's ingredient cost (ekos_batch_costs); this
  // takes the newest batch of this beer, scales it to a 30 BBL batch ("whatever
  // is pulled from ekos, has to be scaled correctly before its put into fcb
  // data") and saves it as this brand's batch cost.
  // Newest Ekos batch of this beer (same lookup as the button) — shown in the
  // Batch cost pop-up.
  async function loadEkosBatch(): Promise<EkosBatchCostRow | null> {
    const brand = brands.find((b) => b.id === selectedBrandId);
    if (!brand) return null;
    const { data } = await supabase
      .from("ekos_batch_costs")
      .select("batch_title, product_name, start_date, yield_bbl, ingredient_cost, updated_at, ingredient_lines")
      .order("start_date", { ascending: false, nullsFirst: false })
      .order("updated_at", { ascending: false })
      .limit(1000);
    const test = ekosBatchTest(brand.name);
    return ((data as EkosBatchCostRow[] | null) ?? []).find((r) => test.test(r.product_name ?? "") || test.test(r.batch_title)) ?? null;
  }

  async function pullEkosCost() {
    newEkosCost.dismiss();
    if (!selectedBrandId || !userId) return;
    const analysis = analyses[selectedBrandId];
    const brand = brands.find((b) => b.id === selectedBrandId);
    if (!analysis || !brand) return;
    setEkosBusy(true);
    setEkosLine(null);
    const { data, error } = await supabase
      .from("ekos_batch_costs")
      .select("batch_title, product_name, start_date, yield_bbl, ingredient_cost, updated_at")
      .order("start_date", { ascending: false, nullsFirst: false })
      .order("updated_at", { ascending: false })
      .limit(1000);
    if (error) {
      setEkosLine({ ok: false, text: `Couldn't read the Ekos batch costs: ${error.message}` });
      setEkosBusy(false);
      return;
    }
    const test = ekosBatchTest(brand.name);
    const hit = ((data as EkosBatchCostRow[] | null) ?? []).find(
      (r) => test.test(r.product_name ?? "") || test.test(r.batch_title)
    );
    if (!hit) {
      setEkosLine({
        ok: false,
        text: `No Ekos batch of ${brand.name} found yet. The Ekos sync saves a batch's cost each morning while it's in a tank.`,
      });
      setEkosBusy(false);
      return;
    }
    const bbl = Number(hit.yield_bbl);
    if (!(bbl > 0)) {
      setEkosLine({
        ok: false,
        text: `Ekos batch ${hit.batch_title} doesn't show how many BBL were brewed, so its cost can't be scaled to a 30 BBL batch. Batch cost not changed.`,
      });
      setEkosBusy(false);
      return;
    }
    const cost = Number(hit.ingredient_cost);
    const scaled = Math.round(((cost * STANDARD_BATCH_BBL) / bbl) * 100) / 100;
    const { error: upErr } = await supabase
      .from("margin_analyses")
      .update({
        batch_cost: scaled,
        yield_bbls: STANDARD_BATCH_BBL,
        updated_by: userId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", analysis.id);
    if (upErr) {
      setEkosLine({ ok: false, text: `Couldn't save the batch cost: ${upErr.message}` });
      setEkosBusy(false);
      return;
    }
    await logChange(supabase, {
      weekId: null,
      tableName: "margin_analyses",
      recordId: analysis.id,
      fieldName: "batch_cost",
      oldValue: analysis.batch_cost ?? null,
      newValue: scaled,
      changedBy: userId,
    });
    const brewed = hit.start_date
      ? ` (brewed ${new Date(hit.start_date + "T12:00:00").toLocaleDateString()})`
      : "";
    const r1 = Math.round(bbl * 10) / 10;
    setEkosLine({
      ok: true,
      text: `Batch cost from Ekos: batch ${hit.batch_title}${hit.product_name ? ` · ${hit.product_name}` : ""}${brewed} was ${r1} BBL at ${fmtDollar(cost)} → scaled to a 30 BBL batch: ${fmtDollar(scaled)}`,
    });
    await load();
    setEkosBusy(false);
  }

  function updatePackageDraft(
    key: PriceListPackageKey,
    field: keyof PackageDraft,
    value: string | boolean
  ) {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        packages: {
          ...prev.packages,
          [key]: { ...prev.packages[key], [field]: value },
        },
      };
    });
  }

  // Live Try different numbers — hooks sit above the Loading return (see setTry below).
  // Counts changes from other screens, per package (clears typed boxes).
  const [remoteTicks, setRemoteTicks] = useState<Partial<Record<PriceListPackageKey, number>>>({});
  const bumpRemote = (k: PriceListPackageKey) => setRemoteTicks((p) => ({ ...p, [k]: (p[k] ?? 0) + 1 }));
  // Latest tried numbers, for telling our own saved change apart when it comes back.
  const triesRef = useRef(tries);
  useEffect(() => {
    triesRef.current = tries;
  }, [tries]);
  const liveTimers = useRef<Partial<Record<PriceListPackageKey, ReturnType<typeof setTimeout>>>>({});
  const liveAnalysisId = mode === "detail" && selectedBrandId ? analyses[selectedBrandId]?.id ?? null : null;

  useEffect(() => {
    if (!liveAnalysisId) return;
    let gone = false;
    supabase
      .from("margin_analysis_live")
      .select("*")
      .eq("analysis_id", liveAnalysisId)
      .then(({ data }) => {
        if (gone || !data) return;
        setTries((prev) => {
          const next = { ...prev };
          for (const r of data as LiveRow[]) if (isPackageKey(r.package_key)) next[r.package_key] = liveToTry(r);
          return next;
        });
      });
    const channel = supabase
      .channel(`margin-live-${liveAnalysisId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "margin_analysis_live", filter: `analysis_id=eq.${liveAnalysisId}` },
        (payload) => {
          if (payload.eventType === "DELETE") {
            const k = (payload.old as Partial<LiveRow>).package_key;
            if (!isPackageKey(k) || liveTimers.current[k]) return; // someone is moving it again
            bumpRemote(k);
            setTries((prev) => {
              const next = { ...prev };
              delete next[k];
              return next;
            });
            return;
          }
          const r = payload.new as LiveRow;
          if (!isPackageKey(r.package_key)) return;
          const k = r.package_key;
          // While this screen is still moving that package, skip what comes back
          // (it's our own slightly older change). Not by person, so the same
          // login on two screens still sees each other.
          if (liveTimers.current[k]) return;
          const incoming = liveToTry(r);
          const mine = triesRef.current[k];
          const same =
            mine &&
            Math.abs(mine.ourPrice - incoming.ourPrice) < 0.005 &&
            mine.dist === incoming.dist &&
            mine.store === incoming.store;
          if (same) return; // our own change coming back — nothing new
          bumpRemote(k);
          setTries((prev) => ({ ...prev, [k]: incoming }));
        },
      )
      .subscribe();
    return () => {
      gone = true;
      supabase.removeChannel(channel);
    };
  }, [supabase, liveAnalysisId]);

  if (loading) return <p className="text-sm text-neutral-400">Loading…</p>;

  const selectedBrand = brands.find((b) => b.id === selectedBrandId) ?? null;
  const selectedAnalysis = selectedBrandId ? analyses[selectedBrandId] : undefined;
  const selectedPackages: Record<PriceListPackageKey, MarginAnalysisPackage | undefined> =
    (selectedAnalysis ? packagesByAnalysis[selectedAnalysis.id] : undefined) ?? ({} as Record<PriceListPackageKey, MarginAnalysisPackage | undefined>);

  // Saved numbers for one package (what Reset goes back to).
  // Labor = the brewing + packaging breakdown (Chad, 2026-12-09) unless the
  // brand has its own labor saved on the Edit form.
  const isCider = selectedBrand?.company === "Sonoma Cider";
  const costsFor = (k: PriceListPackageKey) => {
    const p = selectedPackages[k];
    const d = liveDefaults[k];
    return {
      batchCost: selectedAnalysis?.batch_cost ?? 0,
      packCost: p?.pack_cost ?? d.packCost,
      labor: p?.labor ?? laborForBatch(k, isCider),
      yieldAmt: p?.yield_amt ?? PKG_META[k].defaultYield,
    };
  };
  const savedFor = (k: PriceListPackageKey): TryState => {
    const p = selectedPackages[k];
    const ptd = p?.ptd ?? 0;
    const ptr = p?.ptr ?? 0;
    const dist = ptd > 0 && ptr > ptd ? Math.round(((ptr - ptd) / ptr) * 1000) / 10 : 28;
    return { ourPrice: ptd, dist, store: DEFAULT_STORE_MARGIN };
  };
  const tryFor = (k: PriceListPackageKey): TryState => tries[k] ?? savedFor(k);
  const shownKeys = PRICE_LIST_PACKAGE_KEYS.filter((k) => selectedPackages[k]?.enabled !== false);
  const activeKey = selectedPackageKey && shownKeys.includes(selectedPackageKey) ? selectedPackageKey : shownKeys[0] ?? null;

  // Live "Try different numbers" (2026-12-10, per Chad: "make the margins
  // pages where the sliders and price feature are live, so i can work on them
  // together with other people and see their changes"). Every change is
  // written to margin_analysis_live (a quarter second after the last move) and
  // everyone on the same brand gets it right away. Reset deletes the row.
  function writeLive(k: PriceListPackageKey, t: TryState) {
    if (!liveAnalysisId) return;
    const analysisId = liveAnalysisId;
    const pending = liveTimers.current[k];
    if (pending) clearTimeout(pending);
    liveTimers.current[k] = setTimeout(() => {
      delete liveTimers.current[k];
      // A Supabase request only runs once it's awaited / .then()'d — the first
      // version used "void" here, so nothing was ever sent (fixed 2026-12-10).
      supabase.from("margin_analysis_live").upsert(
        {
          analysis_id: analysisId,
          package_key: k,
          our_price: t.ourPrice,
          dist_margin: t.dist,
          store_margin: t.store,
          shelf_hold: t.shelfHold ?? null,
          updated_by: userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "analysis_id,package_key" },
      ).then(({ error }) => {
        if (error) console.error("Margin Analysis live save failed:", error.message);
      });
    }, 250);
  }

  function setTry(k: PriceListPackageKey, patch: Partial<TryState>) {
    const next = { ...(tries[k] ?? savedFor(k)), ...patch };
    setTries((prev) => ({ ...prev, [k]: next }));
    writeLive(k, next);
  }

  // Back to the saved numbers — for everyone on this brand.
  function resetLive(analysisId: string | null, keys: PriceListPackageKey[] | "all") {
    for (const k of keys === "all" ? PRICE_LIST_PACKAGE_KEYS : keys) {
      const pending = liveTimers.current[k];
      if (pending) clearTimeout(pending);
      delete liveTimers.current[k];
    }
    if (!analysisId) return;
    let q = supabase.from("margin_analysis_live").delete().eq("analysis_id", analysisId);
    if (keys !== "all") q = q.in("package_key", keys);
    q.then(({ error }) => {
      if (error) console.error("Margin Analysis live reset failed:", error.message);
    });
  }


  const brandsByCompany = COMPANIES.map((co) => ({ co, list: brands.filter((b) => b.company === co) }));
  const noCompany = brands.filter((b) => !b.company || !COMPANIES.includes(b.company));

  return (
    <div className="flex flex-col space-y-3">
      <style>{RANGE_CSS}</style>
      <div>
        <h1 className="text-lg font-semibold text-neutral-100">Margin Analysis</h1>
        <p className="text-sm text-neutral-400">
          For each brand and package: our cost, our margin, the distributor&apos;s margin, the
          store&apos;s margin and the shelf price.
        </p>
      </div>

      {mode === "list" && (
        <div className="flex flex-col space-y-4">
          <div>
            <button
              type="button"
              onClick={() => {
                newAddBrand.dismiss();
                setAddOpen(true);
              }}
              className="rounded-md bg-white px-4 py-1.5 text-sm font-medium text-black hover:bg-neutral-200"
            >
              Add Brand
              {newAddBrand.isNew && <NewBadge inline />}
            </button>
          </div>

          {addOpen && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6"
              onClick={() => setAddOpen(false)}
            >
              <form
                onSubmit={handleAddBrand}
                onClick={(e) => e.stopPropagation()}
                className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-neutral-700 bg-neutral-950 p-5"
              >
                <div className="text-base font-semibold text-neutral-100">Add a brand</div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-neutral-400">1. Whose product is it?</label>
                  <select
                    value={newBrandCompany}
                    onChange={(e) => setNewBrandCompany(e.target.value)}
                    className="w-full rounded-md border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-100 focus:border-neutral-500 focus:outline-none"
                  >
                    <option value="">Choose a company…</option>
                    {COMPANIES.map((co) => (
                      <option key={co} value={co}>
                        {co}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-neutral-400">2. Product name</label>
                  <input
                    type="text"
                    value={newBrandName}
                    disabled={!newBrandCompany}
                    onChange={(e) => setNewBrandName(e.target.value)}
                    placeholder="Brand name"
                    className="w-full rounded-md border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-100 focus:border-neutral-500 focus:outline-none disabled:opacity-50"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAddOpen(false)}
                    className="rounded-md border border-neutral-700 px-4 py-1.5 text-sm text-neutral-300 hover:bg-neutral-900"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={addingBrand || !newBrandCompany || !newBrandName.trim()}
                    className="rounded-md bg-white px-4 py-1.5 text-sm font-medium text-black hover:bg-neutral-200 disabled:opacity-50"
                  >
                    {addingBrand ? "Adding…" : "Add Brand"}
                  </button>
                </div>
              </form>
            </div>
          )}

          {[...brandsByCompany, { co: "No company set", list: noCompany }]
            .filter((g) => g.list.length > 0)
            .map((g) => (
              <div key={g.co}>
                <div className="fcb-group-heading mb-2 text-[13px] font-bold uppercase tracking-wider text-[color:var(--fcb-accent)]">
                  {g.co}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {g.list.map((b) => {
                    const analysis = analyses[b.id];
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          newBrandCards.dismiss();
                          newBrandCardsLive.dismiss();
                          screenWipe(() => openBrand(b.id));
                        }}
                        className="fcb-card-button rounded-lg border border-neutral-800 bg-neutral-950 p-4 text-left hover:bg-neutral-900"
                      >
                        <div className="font-semibold text-neutral-100">
                          {b.name}
                          {analysis && brandPageNew && (newBrandCards.isNew || newBrandCardsLive.isNew) && <NewBadge inline />}
                        </div>
                        <div className="mt-1 text-xs text-neutral-500">
                          {analysis
                            ? `Updated ${new Date(analysis.updated_at).toLocaleDateString()}`
                            : "No analysis yet — click to create"}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
        </div>
      )}

      {mode === "detail" && selectedBrand && selectedAnalysis && (
        <div className="flex flex-col space-y-3">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => screenWipe(backToList)}
              className="rounded-md border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-900"
            >
              ← Back to brands
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => screenWipe(startEdit)}
                className="rounded-md border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-900"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className="rounded-md border border-red-900 px-3 py-1.5 text-xs text-red-400 hover:bg-red-950"
              >
                Delete
              </button>
            </div>
          </div>

          <div>
            <div className="text-base font-semibold text-neutral-100">{selectedBrand.name}</div>
            <div className="text-xs text-neutral-500">
              Updated {new Date(selectedAnalysis.updated_at).toLocaleDateString()} · Based on a{" "}
              {STANDARD_BATCH_BBL} BBL batch − {STANDARD_LOSS_BBL} BBL loss ={" "}
              {STANDARD_BATCH_BBL - STANDARD_LOSS_BBL} BBL packaged
            </div>
          </div>

          {(() => {
            // "What's posted now" (Chad, 2026-12-09): what's filed with the CA ABC —
            // our price to distributors, each distributor's price to stores, margins.
            const brandPosts = postings[selectedBrand.id] ?? {};
            const rows = PRICE_LIST_PACKAGE_KEYS.filter((k) => {
              const r = brandPosts[k];
              return !!r && (r.our_price != null || r.typical_store_price != null || Object.keys(r.dist_prices ?? {}).length > 0);
            });
            if (rows.length === 0) return null;
            const asOf = rows
              .map((k) => brandPosts[k]?.as_of)
              .filter((d): d is string => !!d)
              .sort()
              .pop();
            const line = "1px solid #343a37";
            return (
              <div style={POSTED_STYLE} className="overflow-x-auto" onClick={newPostedNow.dismiss}>
                <div className="flex flex-wrap items-start justify-between gap-3 px-4 pb-1 pt-3">
                  <div>
                    <div className="text-sm font-semibold text-neutral-100">
                      What&apos;s posted now
                      {newPostedNow.isNew && <NewBadge inline />}
                    </div>
                    <div className="text-xs" style={{ color: "#a3aaa6" }}>
                      What&apos;s filed with the CA ABC right now. Per case / keg. The sliders and targets below
                      don&apos;t change these numbers.
                    </div>
                  </div>
                  {asOf && (
                    <div className="text-xs" style={{ color: "#a3aaa6" }}>
                      Postings as of {new Date(asOf + "T12:00:00").toLocaleDateString()}
                    </div>
                  )}
                </div>
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="text-xs" style={{ color: "#b9c0bc" }}>
                      <th className="whitespace-nowrap px-3 py-2 text-left font-medium" style={{ borderBottom: line }}>Package</th>
                      <th className="px-2 py-2 text-right font-medium" style={{ borderBottom: line }}>
                        Our posted price<div className="font-normal" style={{ color: "#a3aaa6" }}>to distributors</div>
                      </th>
                      <th className="px-2 py-2 text-right font-medium" style={{ borderBottom: line }}>
                        In FCB-Data<div className="font-normal" style={{ color: "#a3aaa6" }}>our saved price</div>
                      </th>
                      {POSTING_DISTRIBUTORS.map((d) => (
                        <th key={d} className="whitespace-nowrap px-2 py-2 text-right font-medium" style={{ borderBottom: line }}>
                          {d}
                        </th>
                      ))}
                      <th className="px-2 py-2 text-right font-medium" style={{ borderBottom: line }}>
                        Distributor margin<div className="font-normal" style={{ color: "#a3aaa6" }}>at typical price</div>
                      </th>
                      <th className="px-3 py-2 text-right font-medium" style={{ borderBottom: line }}>
                        Our margin<div className="font-normal" style={{ color: "#a3aaa6" }}>at our posted price</div>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="text-neutral-100">
                    {rows.map((k, i) => {
                      const r = brandPosts[k] as PostingRow;
                      const ours = r.our_price;
                      const saved = selectedPackages[k]?.ptd ?? null;
                      const typical = r.typical_store_price;
                      const ourMargin = ours != null && ours > 0 ? calcMargins(k, costsFor(k), ours, 0, 0).ourMargin : null;
                      const rowLine = i < rows.length - 1 ? line : undefined;
                      const dash = <span style={{ color: "#a3aaa6" }}>—</span>;
                      return (
                        <tr key={k}>
                          <td className="whitespace-nowrap px-3 py-2 font-medium" style={{ borderBottom: rowLine }}>
                            {pkgName(k)}
                          </td>
                          <td className="px-2 py-2 text-right" style={{ borderBottom: rowLine }}>
                            {ours != null ? money(ours) : dash}
                          </td>
                          <td className="px-2 py-2 text-right" style={{ borderBottom: rowLine }}>
                            {saved != null && saved > 0 ? money(saved) : dash}
                          </td>
                          {POSTING_DISTRIBUTORS.map((d) => {
                            const v = r.dist_prices?.[d];
                            return (
                              <td key={d} className="px-2 py-2 text-right" style={{ borderBottom: rowLine }}>
                                {typeof v === "number" ? money(v) : dash}
                              </td>
                            );
                          })}
                          <td className="px-2 py-2 text-right font-semibold" style={{ borderBottom: rowLine }}>
                            {ours != null && typical != null && typical > 0 ? fmtPct((typical - ours) / typical) : dash}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-semibold ${
                              ourMargin == null ? "" : ourMargin >= 0 ? "text-emerald-400" : "text-red-400"
                            }`}
                            style={{ borderBottom: rowLine }}
                          >
                            {ourMargin != null ? fmtPct(ourMargin) : dash}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="h-2" />
              </div>
            );
          })()}

          <div className="overflow-x-auto rounded-lg border border-neutral-800 bg-neutral-950">
            <div className="px-4 pb-1 pt-3">
              <div className="text-sm font-semibold text-neutral-100">
                Margins by package
                {newMarginsTable.isNew && <NewBadge inline />}
              </div>
              <div className="text-xs text-neutral-500">
                Who makes what on each package, from our cost all the way to the store shelf.
                Moving a slider below updates that package&apos;s row.
              </div>
            </div>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="text-xs text-neutral-400">
                  <th className="whitespace-nowrap px-3 py-2 text-left font-medium">Package</th>
                  <th className="px-2 py-2 text-right font-medium">
                    Our cost<div className="font-normal text-neutral-500">per case / keg</div>
                  </th>
                  <th className="px-2 py-2 text-right font-medium">
                    Our price to distributor<div className="font-normal text-neutral-500">per case / keg</div>
                  </th>
                  <th className="px-2 py-2 text-right font-medium">
                    Our profit<div className="font-normal text-neutral-500">per case / keg</div>
                  </th>
                  <th className="px-2 py-2 text-right font-medium">Our margin</th>
                  <th className="px-2 py-2 text-right font-medium">
                    Distributor&apos;s price to store<div className="font-normal text-neutral-500">per case / keg</div>
                  </th>
                  <th className="px-2 py-2 text-right font-medium">Distributor margin</th>
                  <th className="px-2 py-2 text-right font-medium">Store margin</th>
                  <th className="px-3 py-2 text-right font-medium">
                    Shelf price<div className="font-normal text-neutral-500">per 6-pack / 4-pack / can / keg</div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-900">
                {shownKeys.map((k) => {
                  const t = tryFor(k);
                  const priced = t.ourPrice > 0;
                  const c = calcMargins(k, costsFor(k), t.ourPrice, t.dist / 100, t.store / 100);
                  const tone = c.profitPer >= 0 ? "text-emerald-400" : "text-red-400";
                  const sel = activeKey === k;
                  return (
                    <tr
                      key={k}
                      onClick={() => {
                        newMarginsTable.dismiss();
                        setSelectedPackageKey(k);
                      }}
                      className={`cursor-pointer text-neutral-200 hover:bg-neutral-900/60 ${
                        sel
                          ? "bg-gradient-to-r from-[#6abc46]/25 to-[#6abc46]/[0.06] text-white shadow-[inset_4px_0_0_#6abc46,inset_0_0_0_1px_rgba(106,188,70,0.45),0_0_24px_rgba(106,188,70,0.15)]"
                          : ""
                      }`}
                    >
                      <td className="whitespace-nowrap px-3 py-2">
                        <span className={sel ? "font-semibold text-[#F2F7F0]" : "font-medium"}>{pkgName(k)}</span>
                      </td>
                      <td className="px-2 py-2 text-right">{money(c.costPer)}</td>
                      <td className="px-2 py-2 text-right">{priced ? money(t.ourPrice) : "—"}</td>
                      <td className={`px-2 py-2 text-right ${priced ? tone : ""}`}>
                        {priced ? money(c.profitPer) : "—"}
                      </td>
                      <td className={`px-2 py-2 text-right font-semibold ${priced ? tone : ""}`}>
                        {priced ? fmtPct(c.ourMargin) : "—"}
                      </td>
                      <td className="px-2 py-2 text-right">{priced ? money(c.toStore) : "—"}</td>
                      <td className="px-2 py-2 text-right font-semibold">{fmtPctN(t.dist)}</td>
                      <td className="px-2 py-2 text-right font-semibold">{fmtPctN(t.store)}</td>
                      <td className="px-3 py-2 text-right">{priced ? money(c.shelfUnit) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {activeKey && (
            <TryNumbersCard
              k={activeKey}
              shownKeys={shownKeys}
              costs={costsFor(activeKey)}
              saved={savedFor(activeKey)}
              cur={tryFor(activeKey)}
              isNew={newTryNumbers.isNew || newLive.isNew}
              targetsNew={newTargets.isNew}
              shelfNew={newShelfPrice.isNew}
              onShelfTouch={newShelfPrice.dismiss}
              ekos={{ busy: ekosBusy, isNew: newEkosCost.isNew, line: ekosLine, onPull: pullEkosCost }}
              details={{
                isCider,
                packOverride: selectedPackages[activeKey]?.pack_cost != null,
                laborOverride: selectedPackages[activeKey]?.labor != null,
                packagingPrices,
                batchUpdated: selectedAnalysis.updated_at,
                loadEkosBatch,
                isNew: newCostDetails.isNew,
                onOpen: newCostDetails.dismiss,
              }}
              onPick={(k) => {
                newTryNumbers.dismiss();
                setSelectedPackageKey(k);
              }}
              onTouch={() => {
                newTryNumbers.dismiss();
                newLive.dismiss();
              }}
              onChange={(patch) => setTry(activeKey, patch)}
              onReset={() => {
                newTryNumbers.dismiss();
                newLive.dismiss();
                resetLive(selectedAnalysis.id, [activeKey]);
                setTries((prev) => {
                  const next = { ...prev };
                  delete next[activeKey];
                  return next;
                });
              }}
              onTargetsTouch={newTargets.dismiss}
              remoteTick={remoteTicks[activeKey] ?? 0}
            />
          )}
        </div>
      )}

      {mode === "form" && draft && selectedBrand && (
        <div className="flex flex-col space-y-4">
          <div>
            <button
              type="button"
              onClick={() => screenWipe(cancelForm)}
              className="rounded-md border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-900"
            >
              Cancel
            </button>
          </div>

          <div className="text-base font-semibold text-neutral-100">
            {selectedAnalysis ? "Edit" : "New"} Margin Analysis — {selectedBrand.name}
          </div>

          <div className="flex flex-wrap gap-6 rounded-lg border border-neutral-800 bg-neutral-950 p-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-neutral-400">Whose product is it?</label>
              <select
                value={formCompany}
                onChange={(e) => setFormCompany(e.target.value)}
                className="w-64 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-100 focus:border-neutral-500 focus:outline-none"
              >
                <option value="">Choose a company…</option>
                {COMPANIES.map((co) => (
                  <option key={co} value={co}>
                    {co}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-neutral-400">
                Batch cost $ (ingredients, 30 BBL batch)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={draft.batchCost}
                onChange={(e) => setDraft((p) => (p ? { ...p, batchCost: e.target.value } : p))}
                placeholder="0.00"
                className="w-40 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-100 focus:border-neutral-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-neutral-400">
                Batch size (BBL brewed)
              </label>
              <input
                type="number"
                step="0.5"
                min="1"
                value={draft.yieldBbls}
                onChange={(e) => setDraft((p) => (p ? { ...p, yieldBbls: e.target.value } : p))}
                placeholder="30"
                className="w-32 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-100 focus:border-neutral-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="text-sm font-semibold text-neutral-300">Package prices</div>
          <div className="rounded-lg border border-neutral-800 bg-neutral-950">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="h-8 text-xs text-neutral-500">
                  <th className="whitespace-nowrap bg-neutral-900 px-3 py-1 text-left">Package</th>
                  <th className="whitespace-nowrap bg-neutral-900 px-2 py-1 text-right">
                    Our price to distributor
                  </th>
                  <th className="whitespace-nowrap bg-neutral-900 px-2 py-1 text-right">
                    Distributor&apos;s price to store
                  </th>
                  <th className="whitespace-nowrap bg-neutral-900 px-2 py-1 text-right">
                    Distributor profit
                  </th>
                  <th className="whitespace-nowrap bg-neutral-900 px-2 py-1 text-right">
                    Distributor margin
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-900">
                {PRICE_LIST_PACKAGE_KEYS.map((k) => {
                  const m = PKG_META[k];
                  const pkg = draft.packages[k];
                  const ptr = num(pkg.ptr);
                  const ptd = num(pkg.ptd);
                  const calc = ptr > 0 && ptd > 0 ? calcPkg(ptr, ptd, m.units) : null;
                  return (
                    <tr key={k} className={!pkg.enabled ? "opacity-50" : ""}>
                      <td className="px-3 py-1.5">
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={pkg.enabled}
                            onChange={(e) => updatePackageDraft(k, "enabled", e.target.checked)}
                          />
                          <span className="font-medium text-neutral-200">{pkgName(k)}</span>
                        </label>
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={pkg.ptd}
                          onChange={(e) => updatePackageDraft(k, "ptd", e.target.value)}
                          placeholder="0.00"
                          className="w-24 rounded border border-neutral-700 bg-neutral-900 px-1.5 py-0.5 text-right text-neutral-100"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={pkg.ptr}
                          onChange={(e) => updatePackageDraft(k, "ptr", e.target.value)}
                          placeholder="0.00"
                          className="w-24 rounded border border-neutral-700 bg-neutral-900 px-1.5 py-0.5 text-right text-neutral-100"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right text-neutral-400">
                        {calc ? fmtDollar(calc["gp$"]) : "—"}
                      </td>
                      <td className="px-2 py-1.5 text-right text-neutral-400">
                        {calc ? fmtPct(calc.gp_pct) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="text-sm font-semibold text-neutral-300">Cans</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {CAN_KEYS.map((k) => (
              <BatchFormCard
                key={k}
                packageKey={k}
                pkg={draft.packages[k]}
                batchCost={draft.batchCost}
                liveDefaults={formDefaults}
                onChange={(field, value) => updatePackageDraft(k, field, value)}
              />
            ))}
          </div>

          <div className="text-sm font-semibold text-neutral-300">Kegs</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {KEG_KEYS.map((k) => (
              <BatchFormCard
                key={k}
                packageKey={k}
                pkg={draft.packages[k]}
                batchCost={draft.batchCost}
                liveDefaults={formDefaults}
                onChange={(field, value) => updatePackageDraft(k, field, value)}
              />
            ))}
          </div>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => screenWipe(cancelForm)}
              className="rounded-md border border-neutral-700 px-4 py-2 text-sm font-medium text-neutral-300 hover:bg-neutral-900"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || !formCompany}
              className="rounded-md bg-white px-4 py-2 text-sm font-medium text-black hover:bg-neutral-200 disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save Analysis"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// "Try different numbers" card (Chad, 2026-12-09): fixed costs, three
// sliders (our price, distributor margin, store margin), what that means, and
// the margin targets block. Nothing here is saved.
function TryNumbersCard({
  k,
  shownKeys,
  costs,
  saved,
  cur,
  isNew,
  targetsNew,
  shelfNew,
  onShelfTouch,
  ekos,
  details,
  onPick,
  onTouch,
  onChange,
  onReset,
  onTargetsTouch,
  remoteTick,
}: {
  k: PriceListPackageKey;
  shownKeys: PriceListPackageKey[];
  costs: { batchCost: number; packCost: number; labor: number; yieldAmt: number };
  saved: TryState;
  cur: TryState;
  isNew: boolean;
  targetsNew: boolean;
  shelfNew: boolean;
  onShelfTouch: () => void;
  // "Pull latest batch cost from Ekos" — moved here from the page header
  // (Chad, 2026-12-09: "lets move the pull latest batch cost from ekos down
  // into the try different numbers block").
  ekos: { busy: boolean; isNew: boolean; line: { ok: boolean; text: string } | null; onPull: () => void };
  // What the detail pop-ups need (Chad, 2026-12-09: "click on things and
  // have a popup with the details, batch cost, packaging cost per case, labor").
  details: {
    isCider: boolean;
    packOverride: boolean;
    laborOverride: boolean;
    packagingPrices: Record<string, number>;
    batchUpdated: string;
    loadEkosBatch: () => Promise<EkosBatchCostRow | null>;
    isNew: boolean;
    onOpen: () => void;
  };
  onPick: (k: PriceListPackageKey) => void;
  onTouch: () => void;
  onChange: (patch: Partial<TryState>) => void;
  onReset: () => void;
  onTargetsTouch: () => void;
  remoteTick: number; // goes up each time someone else changes this package
}) {
  const m = PKG_META[k];
  const per = m.isKeg ? "keg" : "case";
  const c = calcMargins(k, costs, cur.ourPrice, cur.dist / 100, cur.store / 100);
  const priced = cur.ourPrice > 0;
  const tone = c.profitPer >= 0 ? "text-emerald-400" : "text-red-400";

  // "Shelf price you want" (2026-12-09, per Chad): typing a shelf price works
  // backward to our price to the distributor, keeping the distributor and
  // store margins where they're set. Cleared when another number is moved,
  // the package changes or Reset is clicked.
  // Typed text only lives while this person is typing (null = not typing →
  // the box shows the current shared number). 2026-12-10: a typed number used
  // to stay in the box, so someone else's price change never showed there.
  const [shelf, setShelf] = useState<{ k: PriceListPackageKey; text: string | null }>({ k, text: null });
  const shelfText = shelf.k === k ? shelf.text : null;
  const setShelfText = (text: string | null) => setShelf({ k, text });
  const onShelf = (text: string) => {
    setShelfText(text);
    const want = parseFloat(text);
    if (!Number.isFinite(want) || want <= 0) return;
    const ourPrice = Math.round(want * m.units * (1 - cur.dist / 100) * (1 - cur.store / 100) * 100) / 100;
    onChange({ ourPrice, shelfHold: want });
  };

  // "Set our price by" — our margin target OR the shelf price, one at a time
  // (Chad, 2026-12-09: "its almost like an either or"). The price slider is
  // gone; these are the only two ways to set our price here.
  const [priceBy, setPriceBy] = useState<"margin" | "shelf">("margin");
  const [target, setTarget] = useState<{ k: PriceListPackageKey; text: string | null }>({ k, text: null });
  const targetText = target.k === k ? target.text : null;
  // Someone else changed this package → drop what this screen had typed so
  // the boxes show the new shared numbers.
  const [seenRemote, setSeenRemote] = useState(remoteTick);
  if (seenRemote !== remoteTick) {
    setSeenRemote(remoteTick);
    setShelf({ k, text: null });
    setTarget({ k, text: null });
  }
  const onTarget = (text: string) => {
    setTarget({ k, text });
    const t = parseFloat(text);
    if (!Number.isFinite(t) || t < 0 || t >= 100) return;
    onChange({ ourPrice: priceForMargin(c.costPer, t / 100), shelfHold: undefined });
  };
  const change = (patch: Partial<TryState>) => {
    // 2026-12-10, per Chad: "lets not have the store and distributor margin
    // change the shelf price". Moving either margin slider now holds the shelf
    // price where it is and works our price to the distributor back from it
    // (the distributor or store takes more → we get less). A typed margin
    // target no longer matches, so its box is cleared; a typed shelf price
    // still does, so it stays.
    if (priceBy === "margin") setTarget({ k, text: null });
    if (cur.ourPrice > 0 && (patch.dist !== undefined || patch.store !== undefined)) {
      const hold = cur.shelfHold ?? c.shelfUnit;
      const d = patch.dist ?? cur.dist;
      const s = patch.store ?? cur.store;
      const ourPrice = Math.round(hold * m.units * (1 - d / 100) * (1 - s / 100) * 100) / 100;
      onChange({ ...patch, ourPrice, shelfHold: hold });
      return;
    }
    onChange(patch);
  };

  // Detail pop-ups.
  const [detail, setDetail] = useState<"batch" | "pack" | "labor" | null>(null);
  const [ekosBatch, setEkosBatch] = useState<{ loading: boolean; row: EkosBatchCostRow | null }>({ loading: false, row: null });
  const openDetail = (which: "batch" | "pack" | "labor") => {
    details.onOpen();
    setDetail(which);
    if (which === "batch") {
      setEkosBatch({ loading: true, row: null });
      details
        .loadEkosBatch()
        .then((row) => setEkosBatch({ loading: false, row }))
        .catch(() => setEkosBatch({ loading: false, row: null }));
    }
  };
  const yieldN = costs.yieldAmt > 0 ? costs.yieldAmt : m.defaultYield;

  const fixedRow = (label: string, value: string, which: "batch" | "pack" | "labor") => (
    <button
      type="button"
      onClick={() => openDetail(which)}
      className="flex w-full items-baseline justify-between rounded-lg border border-neutral-800 bg-neutral-950 px-3.5 py-2.5 text-left"
    >
      <span className="text-sm text-neutral-300">
        {label}
        <span className="ml-2 text-[11px] text-neutral-500">details ›</span>
        {details.isNew && <NewBadge inline />}
      </span>
      <span className="font-semibold tabular-nums text-neutral-50">{value}</span>
    </button>
  );

  const slider = (
    label: string,
    value: number,
    savedValue: number,
    min: number,
    max: number,
    step: number,
    fmt: (n: number) => string,
    set: (n: number) => void
  ) => {
    const changed = Math.abs(value - savedValue) > 1e-9;
    const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
    return (
      <div className="rounded-lg border border-neutral-800 bg-neutral-950 px-3.5 pb-2.5 pt-2.5">
        <div className="mb-1.5 flex items-baseline justify-between">
          <span className="text-sm text-neutral-300">{label}</span>
          <span
            className={`font-semibold tabular-nums ${changed ? "text-[color:var(--fcb-accent)]" : "text-neutral-50"}`}
          >
            {fmt(value)}
          </span>
        </div>
        <input
          type="range"
          className="ma-range"
          min={min}
          max={max}
          step={step}
          value={value}
          style={{ ["--p" as string]: `${pct}%` }}
          onPointerDown={onTouch}
          onFocus={onTouch}
          onChange={(e) => set(parseFloat(e.target.value))}
        />
        <div className="mt-1 flex justify-between text-[11px] text-neutral-500">
          <span>{fmt(min)}</span>
          <span>Saved: {fmt(savedValue)}</span>
          <span>{fmt(max)}</span>
        </div>
      </div>
    );
  };

  const resultRow = (label: string, sub: string, value: React.ReactNode, big = false) => (
    <div className="flex items-baseline justify-between gap-3 border-b border-neutral-900 py-2.5 last:border-b-0">
      <span className="text-sm text-neutral-400">
        {label}
        {sub && <span className="block text-[11px] text-neutral-500">{sub}</span>}
      </span>
      <span className={`text-right tabular-nums font-light text-neutral-50 ${big ? "text-2xl" : "text-xl"}`}>
        {value}
      </span>
    </div>
  );


  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-950 p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-neutral-100">
            Try different numbers
            {isNew && <NewBadge inline />}
          </div>
          <div className="text-xs text-neutral-500">
            Drag a slider to see what happens to the margins and prices. Everyone looking at this
            brand sees your changes live, and you see theirs. Your saved numbers stay the same.
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setShelfText(null);
            setTarget({ k, text: null });
            onReset();
          }}
          className="rounded-md border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-900"
        >
          Reset to saved numbers
        </button>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {shownKeys.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => onPick(key)}
            className={`${PILL} ${key === k ? PILL_ON : PILL_OFF}`}
          >
            {pkgName(key)}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.25fr_1fr]">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <div className={GROUP_LABEL}>Our costs</div>
            <button
              type="button"
              onClick={ekos.onPull}
              disabled={ekos.busy}
              className={`${PILL} ${PILL_OFF} disabled:opacity-50`}
            >
              {ekos.busy ? "Pulling…" : "Pull latest batch cost from Ekos"}
              {ekos.isNew && <NewBadge inline />}
            </button>
          </div>
          {ekos.line && (
            <div className={`text-xs ${ekos.line.ok ? "text-[color:var(--fcb-accent)]" : "text-amber-400"}`}>
              {ekos.line.text}
            </div>
          )}
          {fixedRow(`Batch cost (ingredients, ${STANDARD_BATCH_BBL} BBL batch)`, moneyRounded(costs.batchCost), "batch")}
          {!m.isKeg && fixedRow("Packaging cost per case", money(costs.packCost), "pack")}
          {fixedRow("Labor (whole batch)", money(costs.labor), "labor")}
          <div className={`${GROUP_LABEL} mt-2`}>Prices &amp; margins</div>
          <div className="rounded-lg border border-neutral-800 bg-neutral-950 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm text-neutral-300">
                Set our price by
                {(targetsNew || shelfNew) && <NewBadge inline />}
              </span>
              <div className="flex gap-1.5">
                {(
                  [
                    ["margin", "Our margin target"],
                    ["shelf", "Shelf price"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      onTargetsTouch();
                      onShelfTouch();
                      setPriceBy(key);
                    }}
                    className={`${PILL} ${priceBy === key ? PILL_ON : PILL_OFF}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-3">
              <label className="text-sm text-neutral-300">
                {priceBy === "margin" ? "Our margin you want" : `Shelf price you want (per ${SHELF_UNIT[k]})`}
              </label>
              <div className="flex items-center gap-1.5">
                {priceBy === "shelf" && <span className="text-neutral-400">$</span>}
                <input
                  type="number"
                  step={priceBy === "margin" ? "0.5" : "0.01"}
                  min="0"
                  value={
                    priceBy === "margin"
                      ? targetText ?? (priced ? (c.ourMargin * 100).toFixed(1) : "")
                      : shelfText ?? (priced ? c.shelfUnit.toFixed(2) : "")
                  }
                  placeholder={
                    priced ? (priceBy === "margin" ? (c.ourMargin * 100).toFixed(1) : c.shelfUnit.toFixed(2)) : ""
                  }
                  onFocus={() => {
                    onTargetsTouch();
                    onShelfTouch();
                  }}
                  onBlur={() => {
                    setShelfText(null);
                    setTarget({ k, text: null });
                  }}
                  onChange={(e) => (priceBy === "margin" ? onTarget(e.target.value) : onShelf(e.target.value))}
                  className="w-24 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-right text-sm text-neutral-100 focus:outline-none"
                />
                {priceBy === "margin" && <span className="text-neutral-400">%</span>}
              </div>
            </div>
            <div className="mt-2 flex items-baseline justify-between border-t border-neutral-900 pt-2">
              <span className="text-sm text-neutral-400">Our price to the distributor (per {per})</span>
              <span
                className={`font-semibold tabular-nums ${
                  Math.abs(cur.ourPrice - saved.ourPrice) > 1e-9 ? "text-[color:var(--fcb-accent)]" : "text-neutral-50"
                }`}
              >
                {priced ? money(cur.ourPrice) : "—"}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-neutral-500">
              {priceBy === "margin"
                ? "Worked out from our cost and the margin you want."
                : "Worked out from the shelf price, keeping the distributor and store margins below."}{" "}
              Saved: {money(saved.ourPrice)}
            </div>
          </div>
          {slider("Distributor margin", cur.dist, saved.dist, 15, 40, 0.5, fmtPctN, (n) => change({ dist: n }))}
          {slider("Store margin", cur.store, saved.store, 15, 45, 0.5, fmtPctN, (n) => change({ store: n }))}
        </div>

        <div className="flex flex-col gap-2">
          <div className={GROUP_LABEL}>What that means</div>
          <div className="rounded-lg border border-neutral-800 bg-neutral-950 px-4 py-1">
            {resultRow(
              "Our margin",
              "our profit ÷ our price to the distributor",
              priced ? <span className={tone}>{fmtPct(c.ourMargin)}</span> : "—",
              true
            )}
            {resultRow(`Our cost per ${per}`, `ingredients + ${m.isKeg ? "" : "packaging + "}labor`, money(c.costPer))}
            {resultRow(`Our profit per ${per}`, "", priced ? <span className={tone}>{money(c.profitPer)}</span> : "—", true)}
            {resultRow(
              "Our profit on the whole batch",
              `${costs.yieldAmt} ${per}s`,
              priced ? <span className={tone}>{moneyRounded(c.batchProfit)}</span> : "—"
            )}
            {resultRow(
              "Distributor's price to the store",
              `per ${per} · ${fmtPctN(cur.dist)} distributor margin`,
              priced ? money(c.toStore) : "—"
            )}
            {resultRow(
              "Shelf price",
              `per ${SHELF_UNIT[k]}${m.isKeg ? "" : ` · ${priced ? money(c.shelfCase) : "—"} per case`} · ${fmtPctN(cur.store)} store margin`,
              priced ? money(c.shelfUnit) : "—",
              true
            )}
          </div>
        </div>
      </div>

      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" onClick={() => setDetail(null)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex w-full max-w-lg flex-col gap-3 rounded-xl border border-neutral-700 bg-neutral-950 p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-base font-semibold text-neutral-100">
                  {detail === "batch" ? "Batch cost" : detail === "pack" ? "Packaging cost per case" : "Labor"}
                </div>
                <div className="text-xs text-neutral-500">
                  {pkgName(k)} · {STANDARD_BATCH_BBL} BBL batch − {STANDARD_LOSS_BBL} BBL loss = {yieldN} {per}s
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-md border border-neutral-700 px-2.5 py-1 text-xs text-neutral-300 hover:bg-neutral-900"
              >
                Close
              </button>
            </div>

            {detail === "batch" && (
              <div className="flex flex-col gap-2 text-sm">
                <DetailLine
                  label={`Batch cost saved on this brand (${new Date(details.batchUpdated).toLocaleDateString()})`}
                  value={money(costs.batchCost)}
                  strong
                />
                {ekosBatch.loading ? (
                  <div className="text-xs text-neutral-400">Looking for the latest Ekos batch…</div>
                ) : !ekosBatch.row ? (
                  <div className="text-xs text-neutral-400">No Ekos batch of this beer found yet.</div>
                ) : (
                  (() => {
                    const r = ekosBatch.row;
                    const bbl = Number(r.yield_bbl);
                    const scale = bbl > 0 ? STANDARD_BATCH_BBL / bbl : 1;
                    const groups = ingredientGroups(r.ingredient_lines ?? null, scale);
                    const total = groups.reduce((sum, g) => sum + g.total, 0);
                    return (
                      <>
                        <div className="text-xs text-neutral-400">
                          From Ekos batch <span className="text-neutral-200">{r.batch_title}</span>
                          {r.product_name ? ` · ${r.product_name}` : ""}
                          {r.start_date ? ` · brewed ${new Date(r.start_date + "T12:00:00").toLocaleDateString()}` : ""}
                          {bbl > 0 ? ` · ${bbl} BBL brewed, scaled to a ${STANDARD_BATCH_BBL} BBL batch` : ""}
                        </div>
                        {groups.length === 0 ? (
                          <div className="text-xs text-neutral-400">
                            Ekos hasn&apos;t sent this batch&apos;s ingredient lines yet (the morning sync saves them while the batch is in a tank).
                          </div>
                        ) : (
                          <div className="max-h-[50vh] overflow-y-auto pr-1">
                            {groups.map((g) => (
                              <div key={g.label} className="mb-2">
                                <div className="flex items-baseline justify-between text-xs font-semibold uppercase tracking-wider text-[color:var(--fcb-accent)]">
                                  <span>{g.label}</span>
                                  <span className="tabular-nums">{money(g.total)}</span>
                                </div>
                                {g.items.map((it) => (
                                  <div key={it.name} className="flex items-baseline justify-between gap-3 py-0.5 text-xs">
                                    <span className="text-neutral-300">
                                      {it.name}
                                      <span className="ml-1.5 text-neutral-500">
                                        {fmtQty(it.qty)} {it.uom}
                                      </span>
                                    </span>
                                    <span className="tabular-nums text-neutral-200">{money(it.cost)}</span>
                                  </div>
                                ))}
                              </div>
                            ))}
                          </div>
                        )}
                        {groups.length > 0 && (
                          <DetailLine label={`Ingredients, ${STANDARD_BATCH_BBL} BBL batch`} value={money(total)} strong />
                        )}
                        {groups.length > 0 && Math.abs(total - costs.batchCost) >= 1 && (
                          <div className="text-[11px] text-amber-400">
                            The batch cost saved on this brand is different from this Ekos batch. &quot;Pull latest batch cost from Ekos&quot; updates it.
                          </div>
                        )}
                      </>
                    );
                  })()
                )}
              </div>
            )}

            {detail === "pack" && (
              <div className="flex flex-col gap-2 text-sm">
                {details.packOverride ? (
                  <>
                    <DetailLine label="Saved on this brand (Edit form)" value={money(costs.packCost)} strong />
                    <DetailLine
                      label={`Packaging for the whole batch: ${money(costs.packCost)} × ${yieldN} cases`}
                      value={money(costs.packCost * yieldN)}
                      strong
                    />
                  </>
                ) : (
                  <>
                    <div className="grid grid-cols-[1fr_auto_auto_auto_auto] gap-x-4 gap-y-1.5 text-xs">
                      <span className="text-neutral-500">Part</span>
                      <span className="text-right text-neutral-500">Per case</span>
                      <span className="text-right text-neutral-500">Each</span>
                      <span className="text-right text-neutral-500">Cost per case</span>
                      <span className="text-right text-neutral-500">{yieldN} cases</span>
                      {Object.entries(PACKAGE_COMPOSITION[k] ?? {}).map(([part, qty]) => {
                        const each = details.packagingPrices[part] ?? 0;
                        return (
                          <Fragment key={part}>
                            <span className="text-neutral-300">{(PACKAGING_COMPONENT_LABELS[part] ?? part).replace(/ \(per .*\)$/, "")}</span>
                            <span className="text-right tabular-nums text-neutral-300">{qty}</span>
                            <span className="text-right tabular-nums text-neutral-300">{fmtEach(each)}</span>
                            <span className="text-right tabular-nums text-neutral-100">{money(qty * each)}</span>
                            <span className="text-right tabular-nums text-neutral-100">{money(qty * each * yieldN)}</span>
                          </Fragment>
                        );
                      })}
                    </div>
                    <DetailLine label="Packaging per case" value={money(costs.packCost)} strong />
                    <DetailLine
                      label={`Packaging for the whole batch: ${money(costs.packCost)} × ${yieldN} cases`}
                      value={money(costs.packCost * yieldN)}
                      strong
                    />
                    <div className="text-[11px] text-neutral-500">Part prices come from Sales → Cost Per Case.</div>
                  </>
                )}
              </div>
            )}

            {detail === "labor" && (
              <div className="flex flex-col gap-2 text-sm">
                {details.laborOverride ? (
                  <DetailLine label="Saved on this brand (Edit form)" value={money(costs.labor)} strong />
                ) : (
                  <>
                    <div className="grid grid-cols-[1fr_auto_auto_auto_auto] gap-x-4 gap-y-1.5 text-xs">
                      <span className="text-neutral-500">Step</span>
                      <span className="text-neutral-500">Who</span>
                      <span className="text-right text-neutral-500">Hours</span>
                      <span className="text-right text-neutral-500">Pay per hour</span>
                      <span className="text-right text-neutral-500">Cost</span>
                      {laborLines(k, details.isCider).map((l) => (
                        <Fragment key={l.step}>
                          <span className="text-neutral-300">{l.step}</span>
                          <span className="text-neutral-400">{l.who}</span>
                          <span className="text-right tabular-nums text-neutral-300">{l.hours}</span>
                          <span className="text-right tabular-nums text-neutral-300">{l.rateLabel}</span>
                          <span className="text-right tabular-nums text-neutral-100">{money(l.cost)}</span>
                        </Fragment>
                      ))}
                    </div>
                    <DetailLine label="Labor for the whole batch" value={money(costs.labor)} strong />
                    <DetailLine label={`Per ${per}: ${money(costs.labor)} ÷ ${yieldN} ${per}s`} value={money(costs.labor / yieldN)} />
                    <div className="text-[11px] text-neutral-500">
                      Pay: John $25, Juan $25, Ruben $20 → $23.33 average. Wages only — no payroll taxes or cellar time.
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function DetailLine({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-neutral-900 pt-2 first:border-t-0 first:pt-0">
      <span className="text-neutral-400">{label}</span>
      <span className={`tabular-nums ${strong ? "font-semibold text-neutral-50" : "text-neutral-200"}`}>{value}</span>
    </div>
  );
}

const fmtEach = (n: number) => (n < 1 ? `$${n.toFixed(3)}` : money(n));
const fmtQty = (n: number) => (n >= 100 ? Math.round(n).toLocaleString() : (Math.round(n * 100) / 100).toLocaleString());

// Ekos Bill of Materials groups (grain / kettle / dry / fruit / yeast, from the
// Tanks sync) → Grain / Hops / Yeast / Other, scaled to a 30 BBL batch.
function ingredientGroups(
  lines: { key: string; items: { name: string; qty: number; uom: string; cost: number }[] }[] | null,
  scale: number
) {
  const order: { label: string; keys: string[] }[] = [
    { label: "Grain", keys: ["grain"] },
    { label: "Hops", keys: ["kettle", "dry"] },
    { label: "Yeast", keys: ["yeast"] },
    { label: "Other", keys: ["fruit"] },
  ];
  const known = new Set(order.flatMap((o) => o.keys));
  return order
    .map((o) => {
      const merged = new Map<string, { name: string; qty: number; uom: string; cost: number }>();
      for (const g of lines ?? []) {
        if (!(o.keys.includes(g.key) || (o.label === "Other" && !known.has(g.key)))) continue;
        for (const it of g.items ?? []) {
          const key = `${it.name}|${it.uom}`;
          const m = merged.get(key);
          if (m) {
            m.qty += Number(it.qty) * scale;
            m.cost += Number(it.cost) * scale;
          } else merged.set(key, { name: it.name, uom: it.uom, qty: Number(it.qty) * scale, cost: Number(it.cost) * scale });
        }
      }
      const items = [...merged.values()].sort((a, b) => b.cost - a.cost);
      return { label: o.label, items, total: items.reduce((s, i) => s + i.cost, 0) };
    })
    .filter((g) => g.items.length > 0);
}

function BatchFormCard({
  packageKey,
  pkg,
  batchCost,
  liveDefaults,
  onChange,
}: {
  packageKey: PriceListPackageKey;
  pkg: PackageDraft;
  batchCost: string;
  liveDefaults: LiveDefaults;
  onChange: (field: keyof PackageDraft, value: string) => void;
}) {
  const m = PKG_META[packageKey];
  const defaults = liveDefaults[packageKey];
  const bc = previewFor(pkg, packageKey, batchCost, liveDefaults);

  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-950 p-3">
      <div className="mb-2 text-sm font-semibold text-neutral-200">
        {pkgName(packageKey)}
      </div>
      {!m.isKeg && (
        <div className="mb-2 flex items-center justify-between gap-2 text-xs">
          <span className="text-neutral-500">Packaging cost $ per case</span>
          <input
            type="number"
            step="0.01"
            min="0"
            value={pkg.packCost}
            onChange={(e) => onChange("packCost", e.target.value)}
            placeholder={defaults.packCost.toFixed(2)}
            className="w-20 rounded border border-neutral-700 bg-neutral-900 px-1.5 py-0.5 text-right text-neutral-100"
          />
        </div>
      )}
      <div className="mb-2 flex items-center justify-between gap-2 text-xs">
        <span className="text-neutral-500">Labor $ (whole batch)</span>
        <input
          type="number"
          step="0.01"
          min="0"
          value={pkg.labor}
          onChange={(e) => onChange("labor", e.target.value)}
          placeholder={defaults.labor.toFixed(2)}
          className="w-20 rounded border border-neutral-700 bg-neutral-900 px-1.5 py-0.5 text-right text-neutral-100"
        />
      </div>
      <div className="mb-2 flex items-center justify-between gap-2 text-xs">
        <span className="text-neutral-500">Yield ({m.isKeg ? "kegs" : "cases"})</span>
        <input
          type="number"
          step="1"
          min="1"
          value={pkg.yieldAmt}
          onChange={(e) => onChange("yieldAmt", e.target.value)}
          placeholder={String(m.defaultYield)}
          className="w-20 rounded border border-neutral-700 bg-neutral-900 px-1.5 py-0.5 text-right text-neutral-100"
        />
      </div>
      <hr className="my-2 border-neutral-800" />
      {!bc ? (
        <p className="text-xs italic text-neutral-600">Set both prices + batch cost to see the batch profit</p>
      ) : (
        <div className="space-y-1 text-xs">
          <div className="flex justify-between">
            <span className="text-neutral-500">Revenue</span>
            <span className="text-neutral-200">{fmtRounded(bc.revenue)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-neutral-500">Total Cost</span>
            <span className="text-neutral-200">{fmtRounded(bc.total)}</span>
          </div>
          <div
            className={`flex justify-between font-semibold ${
              bc.profit >= 0 ? "text-emerald-400" : "text-red-400"
            }`}
          >
            <span>Profit {fmtRounded(bc.profit)}</span>
            <span>{fmtPct(bc.margin)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
