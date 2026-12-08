"use client";

// The small color dot in the corner of each distributor cell on Inventory &
// Allocation (2026-12-08). Replaces the browser's own dropdown there: on
// Windows, Chrome painted the cell's current choice in its blue highlight, so
// e.g. a gray "Need Cans" cell looked blue (like "Need Pakteks") when opened.
// This menu always shows every option in its real color, with a check mark and
// green outline on the cell's current color.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { StatusFlag } from "@/lib/types/db";
import { STATUS_FLAG_LABELS, STATUS_FLAG_COLORS } from "@/lib/types/db";
import { tone } from "@/lib/appearance";

type Flag = NonNullable<StatusFlag>;

const MENU_WIDTH = 168;
const ROW_HEIGHT = 26;

export default function CellColorPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: StatusFlag;
  onChange: (next: StatusFlag) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const options: { value: StatusFlag; label: string; color: string | null }[] = [
    { value: null, label: "— (no color)", color: null },
    ...(Object.keys(STATUS_FLAG_LABELS) as Flag[]).map((k) => ({
      value: k,
      label: STATUS_FLAG_LABELS[k],
      color: STATUS_FLAG_COLORS[k],
    })),
  ];

  const place = useCallback(() => {
    const b = buttonRef.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    const menuHeight = options.length * ROW_HEIGHT + 10;
    let top = r.bottom + 4;
    if (top + menuHeight > window.innerHeight - 8) top = Math.max(8, r.top - menuHeight - 4);
    let left = r.left;
    if (left + MENU_WIDTH > window.innerWidth - 8) left = window.innerWidth - MENU_WIDTH - 8;
    setPos({ top, left });
  }, [options.length]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  // Close on a click outside, Escape, scrolling or resizing the window.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || buttonRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  const currentColor = value ? STATUS_FLAG_COLORS[value] : null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label="Color code this cell"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={value ? STATUS_FLAG_LABELS[value] : "Color code this cell"}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className="absolute -right-1 -top-1 h-3 w-3 cursor-pointer rounded-full p-0 disabled:cursor-not-allowed"
        style={{
          backgroundColor: currentColor ?? tone("#525252"),
          borderWidth: 1,
          borderStyle: "solid",
          borderColor: "#0a0a0a",
        }}
      />
      {open && pos && (
        <div
          ref={menuRef}
          role="listbox"
          aria-label="Cell color"
          className="fixed z-50 rounded-lg border border-neutral-800 bg-neutral-950 p-1 shadow-xl"
          style={{ top: pos.top, left: pos.left, width: MENU_WIDTH }}
        >
          {options.map((o) => {
            const selected = (value ?? null) === o.value;
            return (
              <button
                key={o.value ?? "none"}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  setOpen(false);
                  if (!selected) onChange(o.value);
                }}
                className="mb-0.5 flex items-center justify-between rounded px-2 text-left text-xs font-medium last:mb-0"
                style={{
                  display: "flex",
                  width: "100%",
                  height: ROW_HEIGHT - 2,
                  backgroundColor: o.color ?? tone("#404040"),
                  color: o.color ? "#000000" : tone("#f5f5f5"),
                  boxShadow: selected
                    ? "0 0 0 2px #6abc46, 0 0 12px rgba(106,188,70,0.45)"
                    : undefined,
                }}
              >
                <span>{o.label}</span>
                {selected && <span aria-hidden="true">✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
