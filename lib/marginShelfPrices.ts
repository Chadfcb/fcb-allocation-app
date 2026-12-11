"use client";

// Saved, shared shelf price boxes for Analytics → Margin Analysis →
// Proposed Price Changes (page "proposed") and ABC Price Changes (page "abc")
// (2026-12-11, per Chad: "needs to keep whatever price we put in there, so it
// cannot change when the page reloads"). Table: margin_shelf_prices
// (sql/margin_shelf_prices.sql). Every box is saved a moment after the last
// keystroke, and everyone with the page open sees the change right away.
// A box that's blank or not a number isn't saved (the last good price stays).

import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

export type ShelfPage = "proposed" | "abc";

interface ShelfRow {
  page: ShelfPage;
  price_key: string;
  shelf: number;
}

// Box key for a product with its own shelf price (Nectarine).
export const ownPriceKey = (brandId: string, size: string) => `own:${brandId}:${size}`;

const asText = (n: number) => Number(n).toFixed(2);

/**
 * values = what each box shows (starts at `defaults`, then the saved prices).
 * setValue = type into a box (saves + shares).
 */
export function useSharedShelfPrices(supabase: SupabaseClient, page: ShelfPage, defaults: Record<string, string>) {
  const [values, setValues] = useState<Record<string, string>>(defaults);
  const [ready, setReady] = useState(false);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const valuesRef = useRef(values);
  useEffect(() => {
    valuesRef.current = values;
  }, [values]);

  // Defaults for boxes that show up later (e.g. Nectarine once its row loads) —
  // never over a saved or typed price.
  const defaultsKey = JSON.stringify(defaults);
  useEffect(() => {
    const d = JSON.parse(defaultsKey) as Record<string, string>;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fills in new boxes only
    setValues((prev) => ({ ...d, ...prev }));
  }, [defaultsKey]);

  useEffect(() => {
    let gone = false;
    supabase
      .from("margin_shelf_prices")
      .select("page, price_key, shelf")
      .eq("page", page)
      .then(({ data, error }) => {
        if (gone) return;
        if (error) console.error("Shelf prices load failed:", error.message);
        const saved: Record<string, string> = {};
        for (const r of (data as ShelfRow[] | null) ?? []) saved[r.price_key] = asText(r.shelf);
        setValues((prev) => ({ ...prev, ...saved }));
        setReady(true);
      });
    const channel = supabase
      .channel(`margin-shelf-${page}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "margin_shelf_prices", filter: `page=eq.${page}` },
        (payload) => {
          if (payload.eventType === "DELETE") return;
          const r = payload.new as ShelfRow;
          // While this screen is still typing in that box, skip what comes back.
          if (timers.current[r.price_key]) return;
          const text = asText(r.shelf);
          if (parseFloat(valuesRef.current[r.price_key] ?? "") === Number(r.shelf)) return;
          setValues((prev) => ({ ...prev, [r.price_key]: text }));
        },
      )
      .subscribe();
    return () => {
      gone = true;
      supabase.removeChannel(channel);
    };
  }, [supabase, page]);

  // Text still waiting to be saved, per box (saved right away if the page is left).
  const pendingText = useRef<Record<string, string>>({});

  const save = useCallback(
    async (key: string, text: string) => {
      const shelf = parseFloat(text.replace(/[$,]/g, ""));
      if (!(shelf > 0) || !isFinite(shelf)) return; // blank / not a number → keep the last saved price
      const { data: auth } = await supabase.auth.getUser();
      // A Supabase request only runs once it's awaited / .then()'d.
      const { error } = await supabase.from("margin_shelf_prices").upsert(
        {
          page,
          price_key: key,
          shelf: Math.round(shelf * 100) / 100,
          updated_by: auth.user?.id ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "page,price_key" },
      );
      if (error) console.error("Shelf price save failed:", error.message);
    },
    [supabase, page],
  );

  const setValue = useCallback(
    (key: string, text: string) => {
      setValues((prev) => ({ ...prev, [key]: text }));
      pendingText.current[key] = text;
      const pending = timers.current[key];
      if (pending) clearTimeout(pending);
      timers.current[key] = setTimeout(() => {
        delete timers.current[key];
        delete pendingText.current[key];
        void save(key, text).catch((e) => console.error("Shelf price save failed:", e));
      }, 400);
    },
    [save],
  );

  // Leaving the page: save anything still waiting instead of dropping it.
  useEffect(() => {
    const t = timers.current;
    const waiting = pendingText.current;
    return () => {
      for (const k of Object.keys(t)) {
        clearTimeout(t[k]);
        delete t[k];
        if (waiting[k] != null) void save(k, waiting[k]).catch(() => {});
        delete waiting[k];
      }
    };
  }, [save]);

  return { values, setValue, ready };
}
