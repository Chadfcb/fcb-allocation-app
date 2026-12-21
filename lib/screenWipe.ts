// The screen wipe for buttons that swap the whole screen WITHOUT going to
// another page address (2026-12-21, per Chad: "on the sales dashboard ...
// changing between distributor inventory and some of the other buttons at the
// top, doesnt do the screen wipe, please fix, and check other areas").
//
// Page changes are noticed by components/MotionEffects.tsx on its own. A tab
// inside a page can't be, so its button wraps the change:
//
//   onClick={() => screenWipe(() => setTab("inv"), tab === "inv")}
//
// Use it for tabs that change the whole screen — not for small choices inside
// one box (By store / By item), filters or pop-ups.
export interface WipeRunner {
  view: (change: () => void) => void;
  leave: () => void;
}
let runner: WipeRunner | null = null;

export function setWipeRunner(r: WipeRunner | null) {
  runner = r;
}

// Collapse the screen, make the change, open the screen again.
// `already` = that tab is showing now: just run the change, no wipe.
export function screenWipe(change: () => void, already = false) {
  if (already || !runner) change();
  else runner.view(change);
}

// Collapse the screen right before code goes to another page (router.push).
export function leavePageWipe() {
  runner?.leave();
}
