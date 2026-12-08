// Which tank tasks count as overdue — ONE rule, shared by the Tanks page's
// "Action items" box (components/tanks/TankStatus.tsx) and the red number next
// to Tanks in the sidebar (app/api/tanks/overdue-count, added 2026-12-08 per
// Chad: "if there are overdue items, for example 2, i want a red 2 next to the
// Tanks name in the sidebar"), so the two can never disagree.
//
// The rule (2026-10-23): only tanks with beer in them; a task counts when it
// isn't Completed and its due date is before today (brewery time), or Ekos
// already flagged it overdue. "Close Batch" never counts (Chad: it only gets
// completed when we're done with the tank). Tasks due today are NOT overdue.

export type TankTask = { title: string; date: string | null; due?: string | null; status?: string; overdue: boolean };

export const CLOSE_BATCH = /^close\s+batch$/i;

export const tankIsFull = (t: { volume_bbl: number | string | null }) => Number(t.volume_bbl ?? 0) > 0.05;

/** "overdue", "today" (due today), or null (not yet due / done / never counts). */
export function tankTaskState(task: TankTask, today: string): "overdue" | "today" | null {
  if (CLOSE_BATCH.test(task.title.trim())) return null;
  if (task.status === "Completed") return null;
  const due = task.due ?? task.date;
  if (task.overdue || (!!due && due < today)) return "overdue";
  if (due === today) return "today";
  return null;
}

/** How many overdue tasks there are across every full tank. */
export function countOverdueTankTasks(
  tanks: { volume_bbl: number | string | null; tasks_left: TankTask[] | null }[],
  today: string,
): number {
  let n = 0;
  for (const t of tanks) {
    if (!tankIsFull(t)) continue;
    for (const task of t.tasks_left ?? []) if (tankTaskState(task, today) === "overdue") n++;
  }
  return n;
}
