"use client";

// The Chains Dashboard's Drop Box face (2026-12-03, per Chad) — the box looks
// like a hole in the page. Only the look: dropping, uploading and the file
// list pop-up (Preview / Download / Delete) stay in DistributorFilesBox, which
// renders this when look="hole". Styles: ChainsDropHole.module.css.

import s from "@/components/ChainsDropHole.module.css";

// The green how-to line used on the Chains Dashboard (soft green band, bright bold text).
export const HOWTO = "inline-flex rounded-lg bg-[#6abc46]/10 px-3 py-2 text-[15px] font-semibold leading-snug text-neutral-100";

// A spreadsheet page: white paper, gray column-letter row + row-number column, cell grid, data in the cells.
function Sheet({ i, w, h, className, style }: { i: number; w: number; h: number; className?: string; style?: React.CSSProperties }) {
  const W = 54;
  const H = 70;
  const cw = 8;
  const rh = 6;
  const lines: React.ReactNode[] = [];
  for (let x = 10; x < W; x += cw) lines.push(<line key={`x${x}`} x1={x} y1={0} x2={x} y2={H} stroke="#b9c0bc" strokeWidth={0.5} />);
  for (let y = 8; y < H; y += rh) lines.push(<line key={`y${y}`} x1={0} y1={y} x2={W} y2={y} stroke="#b9c0bc" strokeWidth={0.5} />);
  const data: React.ReactNode[] = [];
  const first = [6, 5, 6, 4, 6, 5, 3, 6, 5];
  const widths = [4, 5, 3, 5];
  for (let r = 0; r < 9; r++) {
    data.push(<rect key={`a${r}`} x={11.5} y={9.6 + r * rh} width={first[r]} height={2.6} fill="#55605a" />);
    for (let c = 1; c < 5; c++) {
      if ((r + c + i) % 3) data.push(<rect key={`d${r}-${c}`} x={11.5 + c * cw + (7 - widths[c - 1])} y={9.6 + r * rh} width={widths[c - 1]} height={2.6} fill="#7c8782" />);
    }
  }
  return (
    <svg className={className} style={style} width={w} height={h} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <rect width={W} height={H} fill="#f4f6f5" />
      <rect width={W} height={8} fill="#dde2df" />
      <rect width={10} height={H} fill="#dde2df" />
      <rect x={0} y={8} width={W} height={rh} fill="#cfe5c4" />
      {lines}
      {data}
    </svg>
  );
}

const PER_ROW = 5;
const MAX_SHOWN = 10;

export default function ChainsDropHole({
  title,
  howTo,
  count,
  loading,
  dragging,
  badge,
  compact,
}: {
  title: string;
  howTo: string;
  count: number;
  loading: boolean;
  dragging: boolean;
  badge?: React.ReactNode;
  compact?: boolean; // the small version next to the page title (holeCompactClass on the box)
}) {
  return (
    <>
      <i className={s.wallTop} aria-hidden="true" />
      <i className={s.wallLeft} aria-hidden="true" />
      <i className={s.wallRight} aria-hidden="true" />
      <span className={s.floor} aria-hidden="true" />
      {/* One page on the floor per file — 5 in a row, then a row below (10 shown at most). */}
      {Array.from({ length: Math.min(count, MAX_SHOWN) }, (_, i) => (
        <Sheet
          key={i}
          i={i}
          w={compact ? 20 : 39}
          h={compact ? 26 : 50}
          className={s.sheet}
          style={
            compact
              ? { left: `${64 + (i % PER_ROW) * 5.6}%`, top: 24 + Math.floor(i / PER_ROW) * 32 }
              : { left: `${63 + (i % PER_ROW) * 5.5}%`, top: 46 + Math.floor(i / PER_ROW) * 60 }
          }
        />
      ))}
      <span className={s.dropSpot} aria-hidden="true">
        <Sheet i={0} w={compact ? 16 : 24} h={compact ? 21 : 31} className={s.carried} />
        <svg className={s.arrow} width={compact ? 24 : 34} height={compact ? 24 : 34} viewBox="0 0 24 24" fill="none" stroke="#6abc46" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 12h13" />
          <path d="m12.5 7.5 4.5 4.5-4.5 4.5" />
        </svg>
      </span>
      <span className={s.title}>
        <span className={`${s.titleText} flex items-center gap-2`}>
          {title}
          {badge}
        </span>
        <span className={compact ? "mt-1.5 inline-flex rounded-md bg-[#6abc46]/10 px-2 py-1 text-[12.5px] font-semibold leading-snug text-neutral-100" : `${HOWTO} mt-2`}>{howTo}</span>
      </span>
      <span className={s.count}>{loading ? "…" : `${count} file${count === 1 ? "" : "s"} ▾`}</span>
      <svg className={s.ants} aria-hidden="true">
        <rect rx="20" ry="20" />
      </svg>
      {dragging && <span className="sr-only">Drop to save</span>}
    </>
  );
}

export const holeClass = s.hole;
export const holeDraggingClass = s.dragging;
export const holeCompactClass = s.compact;
