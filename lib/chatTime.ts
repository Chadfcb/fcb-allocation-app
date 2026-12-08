// Date + time shown next to the sender's name on every Ernie chat message
// (Ernie page, Project rooms, Email Studio chat) — added 2026-12-08, Chad:
// "we need date and timestamps for all conversations with ernie … next to
// everyones name". Always Pacific time; the year only shows for messages
// from an earlier year. e.g. "Dec 3, 2:14 PM" / "Dec 30, 2025, 9:05 AM".
const TZ = "America/Los_Angeles";

export function formatChatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const year = (x: Date) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric" }).format(x);
  const sameYear = year(d) === year(new Date());
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}
