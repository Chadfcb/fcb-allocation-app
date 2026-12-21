"use client";

// Distributor Files (2026-11-12, per Chad: "in the localist section, id like a
// button at the top, that looks different from the others, where we can drag
// and drop files into it ... lets do that for all distributors").
// A wide dashed drop box at the top of every distributor page. Drop files on
// it (or on the pop-up) to save them to that distributor; click it to open the
// pop-up list with Preview / Download / Delete. Each distributor keeps its own
// files. Same storage pattern as POS → Sales Sheets.
// SQL: sql/distributor_files.sql (table distributor_files, bucket distributor-files).
//
// Sales Dashboard Files (2026-11-12, per Chad: "can we add the same thing to
// the sales dashboard, id like to throw files in there too"). Same box with
// dist = "Sales Dashboard", storage folder sales-dashboard/, gated by Sales
// Dashboard access. SQL: sql/sales_dashboard_files.sql.
//
// Chains Dashboard Drop Box (2026-12-03, per Chad): same box with
// dist = "Chains Dashboard", folder chains-dashboard/, Sales Dashboard access
// (sql/chains_dashboard_files.sql). Its "Download Spreadsheet → Add to Drop Box"
// buttons hand a made spreadsheet to this box through FILES_ADD_EVENT.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { logChange } from "@/lib/audit";
import type { DistributorFile } from "@/lib/types/db";
import NewBadge from "@/components/NewBadge";
import { useNewFeature } from "@/lib/newFeatures";
import { fileExtension, fileIcon, formatBytes, isImageFile, storageFileName } from "@/lib/events";
import ChainsDropHole, { holeClass, holeCompactClass, holeDraggingClass } from "@/components/ChainsDropHole";

export const DISTRIBUTOR_FILES_BUCKET = "distributor-files";
// Another part of the page can save files into a box: window.dispatchEvent(
// new CustomEvent(FILES_ADD_EVENT, { detail: { slug, files: File[] } })).
export const FILES_ADD_EVENT = "fcb:files-add";
const PREVIEW_ROWS = 500;

// Spreadsheet preview, laid out like the sheet itself (Chad, 2026-12-03: "i need
// it to look how its laid out in the spreadsheet ... more landscape style"):
// the sheet's own column widths, merged cells, bold / italics / font size /
// text color / fill color / wrapping / alignment, row heights, every tab.
type PCell = { t: string; st?: React.CSSProperties; cs?: number; rs?: number; skip?: boolean; wrap?: boolean };
type PSheet = { name: string; widths: number[]; heights: (number | null)[]; rows: PCell[][]; total: number };
export type SheetPreview = { sheets: PSheet[] };

function fmtWhen(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toLocaleDateString("en-US");
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("result" in o) return cellText(o.result);
    if ("text" in o) return String(o.text ?? "");
    if ("richText" in o && Array.isArray(o.richText)) return (o.richText as { text?: string }[]).map((r) => r.text ?? "").join("");
    if ("hyperlink" in o) return String(o.hyperlink ?? "");
    return "";
  }
  return String(v);
}

// Excel column letters → number (A=1, AA=27).
function colNum(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
function argbCss(c: unknown): string | undefined {
  const argb = (c as { argb?: string } | undefined)?.argb;
  if (!argb || argb.length < 6) return undefined;
  return `#${argb.slice(-6)}`;
}
// Numbers shown the way the cell's format asks (money, %, commas, decimals).
function fmtNumber(n: number, fmt: string | undefined): string {
  const f = fmt ?? "";
  const dec = (f.match(/0\.(0+)/)?.[1].length ?? (Number.isInteger(n) ? 0 : Math.min(2, String(n).split(".")[1]?.length ?? 0)));
  if (f.includes("%")) return `${(n * 100).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec })}%`;
  const body = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: f.includes(",") || !f });
  const money = f.includes("$");
  return `${n < 0 ? "-" : ""}${money ? "$" : ""}${body}`;
}

// Reads every tab of an .xlsx (or a .csv) for the preview.
export async function readSheet(blob: Blob, name: string): Promise<SheetPreview> {
  const ext = fileExtension(name);
  if (ext === "csv") {
    const Papa = (await import("papaparse")).default;
    const parsed = Papa.parse<string[]>(await blob.text(), { skipEmptyLines: true });
    const data = parsed.data.map((r) => r.map((c) => String(c ?? "")));
    const width = Math.max(0, ...data.map((r) => r.length));
    const widths = Array.from({ length: width }, (_, i) => Math.min(320, Math.max(64, ...data.slice(0, 200).map((r) => (r[i] ?? "").length * 7 + 12))));
    const rows = data.slice(0, PREVIEW_ROWS).map((r, ri) =>
      Array.from({ length: width }, (_, i) => ({ t: r[i] ?? "", st: ri === 0 ? { fontWeight: 700 } : undefined })),
    );
    return { sheets: [{ name: "Sheet1", widths, heights: rows.map(() => null), rows, total: data.length }] };
  }
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await wb.xlsx.load((await blob.arrayBuffer()) as any);
  const sheets: PSheet[] = [];
  for (const ws of wb.worksheets) {
    if (ws.state && ws.state !== "visible") continue;
    // How far the sheet really goes (ignore empty trailing rows / columns).
    let lastRow = 0;
    let lastCol = 0;
    ws.eachRow({ includeEmpty: false }, (row, r) => {
      row.eachCell({ includeEmpty: false }, (cell, c) => {
        if (cellText(cell.value).trim() || cell.fill) {
          lastRow = Math.max(lastRow, r);
          lastCol = Math.max(lastCol, c);
        }
      });
    });
    const merges: { r1: number; c1: number; r2: number; c2: number }[] = [];
    for (const m of ((ws.model as { merges?: string[] }).merges ?? [])) {
      const g = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(m);
      if (g) merges.push({ c1: colNum(g[1]), r1: +g[2], c2: colNum(g[3]), r2: +g[4] });
    }
    for (const m of merges) lastCol = Math.max(lastCol, m.c2);
    const total = lastRow;
    const nRows = Math.min(lastRow, PREVIEW_ROWS);
    const defW = (ws.properties as { defaultColWidth?: number }).defaultColWidth ?? 8.43;
    const widths: number[] = [];
    for (let c = 1; c <= lastCol; c++) {
      const col = ws.getColumn(c);
      widths.push(col.hidden ? 0 : Math.round((col.width ?? defW) * 7 + 5));
    }
    const heights: (number | null)[] = [];
    const rows: PCell[][] = [];
    for (let r = 1; r <= nRows; r++) {
      const row = ws.getRow(r);
      heights.push(row.hidden ? 0 : row.height ? Math.round(row.height * 1.333) : null);
      const cells: PCell[] = [];
      for (let c = 1; c <= lastCol; c++) {
        const cell = row.getCell(c);
        const v = cell.value as unknown;
        const isNum = typeof v === "number" || (typeof v === "object" && v !== null && typeof (v as { result?: unknown }).result === "number");
        const num = isNum ? (typeof v === "number" ? v : ((v as { result: number }).result)) : 0;
        const t = isNum ? fmtNumber(num, cell.numFmt) : cellText(v);
        const st: React.CSSProperties = {};
        const f = cell.font ?? {};
        if (f.bold) st.fontWeight = 700;
        if (f.italic) st.fontStyle = "italic";
        if (f.underline) st.textDecoration = "underline";
        if (f.size) st.fontSize = `${Math.round(f.size * 1.333)}px`;
        const color = argbCss(f.color);
        if (color && color !== "#000000") st.color = color;
        const fill = cell.fill as { type?: string; pattern?: string; fgColor?: unknown } | undefined;
        const bg = fill?.type === "pattern" && fill.pattern === "solid" ? argbCss(fill.fgColor) : undefined;
        if (bg) st.background = bg;
        const al = cell.alignment ?? {};
        st.textAlign = (al.horizontal as React.CSSProperties["textAlign"]) ?? (isNum ? "right" : "left");
        if (al.horizontal === "centerContinuous") st.textAlign = "center";
        st.verticalAlign = al.vertical === "top" ? "top" : al.vertical === "middle" ? "middle" : "bottom";
        cells.push({ t, st, wrap: !!al.wrapText });
      }
      rows.push(cells);
    }
    // Merged cells span their columns / rows; the cells they cover are skipped.
    for (const m of merges) {
      if (m.r1 > nRows) continue;
      const head = rows[m.r1 - 1]?.[m.c1 - 1];
      if (!head) continue;
      head.cs = m.c2 - m.c1 + 1;
      head.rs = Math.min(m.r2, nRows) - m.r1 + 1;
      for (let r = m.r1; r <= Math.min(m.r2, nRows); r++)
        for (let c = m.c1; c <= m.c2; c++) if (r !== m.r1 || c !== m.c1) rows[r - 1][c - 1].skip = true;
    }
    // Like Excel, text that doesn't wrap runs on into the empty cells to its right.
    for (const cells of rows) {
      for (let i = 0; i < cells.length; i++) {
        const x = cells[i];
        if (x.skip || x.cs || x.wrap || !x.t || x.st?.background || x.st?.textAlign !== "left") continue;
        let j = i + 1;
        while (j < cells.length && !cells[j].skip && !cells[j].cs && !cells[j].t && !cells[j].st?.background) j++;
        if (j - i > 1) {
          x.cs = j - i;
          for (let k = i + 1; k < j; k++) cells[k].skip = true;
        }
      }
    }
    sheets.push({ name: ws.name, widths, heights, rows, total });
  }
  return { sheets };
}

// The spreadsheet itself: white like Excel, its own column widths, scrolls both
// ways, tab buttons at the bottom when there is more than one tab.
export function SheetView({ preview, tab, onTab }: { preview: SheetPreview; tab: number; onTab: (i: number) => void }) {
  const cur = Math.min(tab, preview.sheets.length - 1);
  const sh = preview.sheets[cur];
  return (
    <div className="flex h-full flex-col">
      {sh.total > PREVIEW_ROWS && <p className="px-3 pt-2 text-xs text-neutral-400">First {PREVIEW_ROWS} of {sh.total} rows — download for the rest</p>}
      <div className="m-3 flex-1 overflow-auto rounded border border-neutral-700 bg-white">
        {!sh.rows.length ? (
          <p className="p-6 text-sm text-neutral-500">This tab is empty.</p>
        ) : (
          <table
            className="border-collapse text-[14.5px] leading-tight text-black"
            style={{ tableLayout: "fixed", width: sh.widths.reduce((a, b) => a + b, 0), fontFamily: "Calibri, Carlito, Arial, sans-serif" }}
          >
            <colgroup>
              {sh.widths.map((w, i) => (
                <col key={i} style={{ width: w }} />
              ))}
            </colgroup>
            <tbody>
              {sh.rows.map((r, ri) =>
                sh.heights[ri] === 0 ? null : (
                  <tr key={ri} style={{ height: sh.heights[ri] ?? 20 }}>
                    {r.map((c, ci) =>
                      c.skip || sh.widths[ci] === 0 ? null : (
                        <td
                          key={ci}
                          colSpan={c.cs}
                          rowSpan={c.rs}
                          className={`border border-[#e1e1e1] px-1 ${
                            c.wrap
                              ? "whitespace-pre-wrap break-words"
                              : c.st?.background && c.st.textAlign === "left" && !r[ci + 1]?.t
                                ? "relative z-[1] overflow-visible whitespace-nowrap" // filled cell: its text runs on, its color stays in its own cell (like Excel)
                                : "overflow-hidden whitespace-nowrap"
                          }`}
                          style={c.st}
                        >
                          {c.t}
                        </td>
                      ),
                    )}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        )}
      </div>
      {preview.sheets.length > 1 && (
        <div className="flex flex-wrap gap-1.5 px-3 pb-3">
          {preview.sheets.map((x, i) => (
            <button
              key={x.name + i}
              type="button"
              onClick={() => onTab(i)}
              aria-pressed={i === cur}
              className={`rounded-md border px-3 py-1 text-xs ${i === cur ? "border-[#6abc46]/45 bg-[#6abc46]/15 text-neutral-50" : "border-neutral-700 text-neutral-300 hover:bg-neutral-800"}`}
            >
              {x.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function DistributorFilesBox({
  dist,
  slug,
  viewerName,
  featureId,
  look = "strip",
  title,
  compact,
}: {
  dist: string; // whose files: a distributor name, or "Sales Dashboard"
  slug: string; // storage folder: the page slug (the-localist, sales-dashboard)
  viewerName: string | null;
  featureId?: string; // New! tag id (default: feature:dist-files-<slug>)
  look?: "strip" | "hole"; // "hole" = the Chains Dashboard's sunken Drop Box (ChainsDropHole)
  title?: string; // box title for look="hole" (default "<dist> Files")
  compact?: boolean; // look="hole" only: the small version (Chains Dashboard, next to the title — 2026-12-04)
}) {
  const supabase = useMemo(() => createClient(), []);
  const [files, setFiles] = useState<DistributorFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [preview, setPreview] = useState<DistributorFile | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetPreview | null>(null);
  const [tab, setTab] = useState(0);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const dragDepth = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isNew = useNewFeature(featureId ?? `feature:dist-files-${slug}`);

  const load = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    setUserId(user?.id ?? null);
    const { data } = await supabase
      .from("distributor_files")
      .select("*")
      .eq("dist", dist)
      .order("uploaded_at", { ascending: false });
    setFiles((data as DistributorFile[]) ?? []);
    setLoading(false);
  }, [supabase, dist]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional fetch-on-mount
    load();
    const channel = supabase
      .channel(`distributor-files-${slug}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "distributor_files" }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, load, slug]);

  async function upload(list: FileList | File[]) {
    const all = Array.from(list);
    if (!all.length || !userId) return;
    isNew.dismiss();
    setMsg(null);
    const failed: string[] = [];
    let saved = 0;
    for (let i = 0; i < all.length; i++) {
      const file = all[i];
      setUploading(all.length > 1 ? `Uploading ${i + 1} of ${all.length}…` : `Uploading ${file.name}…`);
      const path = `${slug}/${storageFileName(file.name)}`;
      const { error: upErr } = await supabase.storage.from(DISTRIBUTOR_FILES_BUCKET).upload(path, file);
      if (upErr) {
        failed.push(`${file.name} (${upErr.message})`);
        continue;
      }
      const { error: rowErr } = await supabase.from("distributor_files").insert({
        dist,
        file_name: file.name,
        storage_path: path,
        mime_type: file.type || null,
        size_bytes: file.size,
        uploaded_by: userId,
        uploaded_by_name: viewerName,
      });
      if (rowErr) {
        await supabase.storage.from(DISTRIBUTOR_FILES_BUCKET).remove([path]);
        failed.push(`${file.name} (${rowErr.message})`);
        continue;
      }
      saved++;
    }
    if (saved) {
      await logChange(supabase, {
        weekId: null,
        tableName: "distributor_files",
        recordId: userId,
        fieldName: "distributor_files",
        oldValue: null,
        newValue: `${dist}: ${saved} file(s) added`,
        changedBy: userId,
      });
    }
    setUploading(null);
    setMsg(
      failed.length
        ? { text: `Couldn't save: ${failed.join(", ")}`, bad: true }
        : { text: `Saved ${saved} file${saved === 1 ? "" : "s"} to ${dist}.`, bad: false },
    );
    await load();
  }

  // Files handed over by the page (Add to Drop Box) → save them and open the list.
  const uploadRef = useRef(upload);
  useEffect(() => {
    uploadRef.current = upload;
  });
  useEffect(() => {
    const onAdd = (e: Event) => {
      const d = (e as CustomEvent<{ slug?: string; files?: File[] }>).detail;
      if (!d || d.slug !== slug || !d.files?.length) return;
      setOpen(true);
      void uploadRef.current(d.files);
    };
    window.addEventListener(FILES_ADD_EVENT, onAdd);
    return () => window.removeEventListener(FILES_ADD_EVENT, onAdd);
  }, [slug]);

  async function signedUrl(path: string): Promise<string | null> {
    const { data } = await supabase.storage.from(DISTRIBUTOR_FILES_BUCKET).createSignedUrl(path, 300);
    return data?.signedUrl ?? null;
  }

  async function download(f: DistributorFile) {
    setDownloadingId(f.id);
    try {
      const { data, error } = await supabase.storage.from(DISTRIBUTOR_FILES_BUCKET).download(f.storage_path);
      if (error || !data) {
        setMsg({ text: `Couldn't download ${f.file_name}: ${error?.message ?? "unknown error"}`, bad: true });
        return;
      }
      const objectUrl = URL.createObjectURL(data);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = f.file_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
    } finally {
      setDownloadingId(null);
    }
  }

  async function remove(f: DistributorFile) {
    if (!userId) return;
    if (!window.confirm(`Delete "${f.file_name}" from ${dist}? This can't be undone.`)) return;
    await supabase.storage.from(DISTRIBUTOR_FILES_BUCKET).remove([f.storage_path]);
    const { error } = await supabase.from("distributor_files").delete().eq("id", f.id);
    if (error) {
      setMsg({ text: `Couldn't delete ${f.file_name}: ${error.message}`, bad: true });
      return;
    }
    await logChange(supabase, {
      weekId: null,
      tableName: "distributor_files",
      recordId: f.id,
      fieldName: "distributor_files",
      oldValue: `${dist}: ${f.file_name}`,
      newValue: null,
      changedBy: userId,
    });
    if (preview?.id === f.id) closePreview();
    setMsg(null);
    await load();
  }

  async function openPreview(f: DistributorFile) {
    setPreview(f);
    setPreviewUrl(null);
    setSheet(null);
    setTab(0);
    setPreviewErr(null);
    const ext = fileExtension(f.file_name);
    try {
      if (ext === "xlsx" || ext === "csv") {
        const { data, error } = await supabase.storage.from(DISTRIBUTOR_FILES_BUCKET).download(f.storage_path);
        if (error || !data) throw new Error(error?.message ?? "couldn't load the file");
        setSheet(await readSheet(data, f.file_name));
      } else if (isImageFile(f.file_name) || ext === "pdf") {
        const url = await signedUrl(f.storage_path);
        if (!url) throw new Error("couldn't load the file");
        setPreviewUrl(url);
      }
    } catch (e) {
      setPreviewErr(e instanceof Error ? e.message : String(e));
    }
  }

  function closePreview() {
    setPreview(null);
    setPreviewUrl(null);
    setSheet(null);
    setPreviewErr(null);
  }

  // Drag-and-drop handlers, shared by the box and the pop-up.
  const dropProps = {
    onDragEnter: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      dragDepth.current++;
      setDragging(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      if (e.dataTransfer.files?.length) upload(e.dataTransfer.files);
    },
  };

  const count = files.length;
  const ext = preview ? fileExtension(preview.file_name) : "";

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) upload(e.target.files);
          e.target.value = "";
        }}
      />
      {look === "hole" ? (
        <div className="flex flex-col gap-1.5">
          <div
            role="button"
            tabIndex={0}
            aria-label={`${title ?? `${dist} Files`}: drag files here, or click to see them`}
            {...(open ? {} : dropProps)}
            onClick={() => {
              setOpen(true);
              isNew.dismiss();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setOpen(true);
                isNew.dismiss();
              }
            }}
            className={`${holeClass} ${compact ? holeCompactClass : ""} ${dragging && !open ? holeDraggingClass : ""}`}
          >
            <ChainsDropHole
              title={title ?? `${dist} Files`}
              howTo={uploading ?? (dragging && !open ? `Drop to save to ${title ?? dist}` : "Drag Files here, or click to see them")}
              count={count}
              loading={loading}
              dragging={dragging && !open}
              badge={isNew.isNew ? <NewBadge inline /> : undefined}
              compact={compact}
            />
          </div>
          {msg && !open && <p className={`text-[13px] ${msg.bad ? "text-red-300" : "text-[#9be07c]"}`}>{msg.text}</p>}
        </div>
      ) : (
      <div className="flex flex-col gap-1.5">
        <button
          type="button"
          {...(open ? {} : dropProps)}
          onClick={() => {
            setOpen(true);
            isNew.dismiss();
          }}
          className={`flex w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-xl border-2 border-dashed px-4 py-3.5 text-sm transition-colors ${
            dragging && !open
              ? "border-sky-400 bg-sky-400/15 text-sky-100"
              : "border-sky-500/50 bg-sky-500/5 text-neutral-200 hover:border-sky-400 hover:bg-sky-500/10"
          }`}
        >
          <span className="text-xl" aria-hidden>
            📂
          </span>
          {uploading ? (
            <span className="font-semibold">{uploading}</span>
          ) : dragging && !open ? (
            <span className="font-semibold">Drop to save to {dist}</span>
          ) : (
            <>
              <span className="font-semibold text-neutral-100">{dist} Files</span>
              <span className="text-neutral-400">Drag files here, or click to see them</span>
              <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-xs font-semibold text-sky-200">
                {loading ? "…" : `${count} file${count === 1 ? "" : "s"}`}
              </span>
            </>
          )}
          {isNew.isNew && <NewBadge inline />}
        </button>
        {msg && !open && (
          <p className={`text-[13px] ${msg.bad ? "text-red-300" : "text-[#9be07c]"}`}>{msg.text}</p>
        )}
      </div>
      )}

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" onClick={() => setOpen(false)}>
          <div
            {...dropProps}
            className={`flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border bg-neutral-950 ${
              dragging ? "border-sky-400 ring-2 ring-sky-400/50" : "border-neutral-700"
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-neutral-800 px-4 py-3">
              <div>
                <h2 className="text-base font-semibold text-neutral-100">📂 {dist} Files</h2>
                <p className="text-xs text-neutral-500">
                  {count} file{count === 1 ? "" : "s"} · drag files onto this window to add more
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  disabled={!!uploading}
                  className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-black hover:bg-neutral-200 disabled:opacity-50"
                >
                  {uploading ?? "+ Add files"}
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-md border border-neutral-700 px-3 py-1.5 text-sm text-neutral-300 hover:bg-neutral-900"
                >
                  Close
                </button>
              </div>
            </div>
            {msg && <p className={`border-b border-neutral-800 px-4 py-2 text-[13px] ${msg.bad ? "text-red-300" : "text-[#9be07c]"}`}>{msg.text}</p>}
            <div className="flex-1 overflow-y-auto">
              {dragging ? (
                <p className="py-16 text-center text-sm font-semibold text-sky-200">Drop to save to {dist}</p>
              ) : loading ? (
                <p className="p-4 text-sm text-neutral-400">Loading…</p>
              ) : !count ? (
                <p className="py-16 text-center text-sm text-neutral-500">No {dist} files yet.</p>
              ) : (
                <ul className="divide-y divide-neutral-800">
                  {files.map((f) => (
                    <li key={f.id} className="flex items-center gap-3 px-4 py-2.5">
                      <span className="text-2xl" aria-hidden>
                        {fileIcon(f.file_name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm text-neutral-100" title={f.file_name}>
                          {f.file_name}
                        </div>
                        <div className="text-xs text-neutral-500">
                          {formatBytes(f.size_bytes)} · {f.uploaded_by_name ? `${f.uploaded_by_name} · ` : ""}
                          {fmtWhen(f.uploaded_at)}
                        </div>
                      </div>
                      <div className="flex shrink-0 gap-1.5 text-xs">
                        <button
                          type="button"
                          onClick={() => openPreview(f)}
                          className="rounded-md border border-neutral-700 px-2.5 py-1 text-neutral-300 hover:bg-neutral-900"
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => download(f)}
                          disabled={downloadingId === f.id}
                          className="rounded-md border border-neutral-700 px-2.5 py-1 text-neutral-300 hover:bg-neutral-900 disabled:opacity-50"
                        >
                          {downloadingId === f.id ? "…" : "Download"}
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(f)}
                          className="rounded-md border border-neutral-700 px-2.5 py-1 text-neutral-400 hover:bg-neutral-900 hover:text-red-400"
                        >
                          Delete
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {preview && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-6" onClick={closePreview}>
          <div
            className={`flex max-h-full w-full flex-col overflow-hidden rounded-lg border border-neutral-700 bg-neutral-950 ${
              ext === "xlsx" || ext === "csv" ? "h-[90vh] max-w-[96vw]" : "max-w-5xl"
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-neutral-800 px-4 py-3">
              <span className="truncate text-sm font-medium text-neutral-100" title={preview.file_name}>
                {preview.file_name}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => download(preview)}
                  className="rounded-md border border-neutral-700 px-2 py-1 text-xs text-neutral-300 hover:bg-neutral-900"
                >
                  Download
                </button>
                <button
                  type="button"
                  onClick={closePreview}
                  className="rounded-md border border-neutral-700 px-2 py-1 text-xs text-neutral-300 hover:bg-neutral-900"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-neutral-900">
              {previewErr ? (
                <p className="p-6 text-sm text-red-300">Couldn&apos;t show a preview: {previewErr}</p>
              ) : ext === "xlsx" || ext === "csv" ? (
                !sheet ? (
                  <p className="p-6 text-sm text-neutral-500">Loading preview…</p>
                ) : !sheet.sheets.length ? (
                  <p className="p-6 text-sm text-neutral-500">This sheet is empty.</p>
                ) : (
                  <SheetView preview={sheet} tab={tab} onTab={setTab} />
                )
              ) : isImageFile(preview.file_name) ? (
                previewUrl ? (
                  <div className="flex items-center justify-center p-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={previewUrl} alt={preview.file_name} className="max-h-[75vh] max-w-full object-contain" />
                  </div>
                ) : (
                  <p className="p-6 text-sm text-neutral-500">Loading preview…</p>
                )
              ) : ext === "pdf" ? (
                previewUrl ? (
                  <iframe src={previewUrl} title={preview.file_name} className="h-[75vh] w-full bg-white" />
                ) : (
                  <p className="p-6 text-sm text-neutral-500">Loading preview…</p>
                )
              ) : (
                <div className="flex flex-col items-center gap-3 py-14 text-center">
                  <span className="text-5xl">{fileIcon(preview.file_name)}</span>
                  <p className="text-sm text-neutral-400">No preview for this kind of file — Download to open it.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
