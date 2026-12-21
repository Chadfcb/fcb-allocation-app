"use client";

// Morph animations (2026-12-21, facelift 2 — per Chad: "when i click on a
// button or category that takes me to another page, or popup, can we have it
// like morph into that page or popup, a simple animation?").
//
// One small piece in the (app) layout does it for every page and pop-up, so
// no page needs changing:
//
// - Pages (changed 2026-12-21 12:40, per Chad: "when i click go to ingentory
//   $ allocations, i want the screen to collapse from right to left to an
//   empty area, then open from left to right into the page we are opening";
//   no moving line): clicking a link to another page collapses the page area
//   (not the sidebar or header) from right to left, it stays empty until the
//   new page has filled in, then the new page opens from left to right.
//   Tabs that swap the whole screen without a new address (Sales Dashboard's
//   top buttons, Email Studio tabs, ...) call screenWipe() in
//   lib/screenWipe.ts and get the same wipe.
//   Buttons that change page in code (no link) skip the collapse and just
//   open the new page from left to right.
// - Pop-ups: every pop-up in the app is a dark full-screen layer
//   ("fixed inset-0") with the window inside it. When one appears, its window
//   grows out of the spot that was clicked; when it closes, a copy of it
//   shrinks back into that spot and disappears (the real one is already gone,
//   so nothing on the page waits for the animation).
//
// Nothing moves for people whose computer is set to "reduce motion".
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { setWipeRunner } from "@/lib/screenWipe";

const COLLAPSE_MS = 300;
const OPEN_MS = 420;
const COLLAPSE_EASE = "cubic-bezier(0.6, 0, 0.9, 0.4)";
const CLOSED = "inset(0px 100% 0px 0px)";
const OPEN = "inset(0px 0px 0px 0px)";
const POP_MS = 320;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
// A click only counts as "where the page came from" for this long.
const CLICK_FRESH_MS = 6000;

interface ClickSpot {
  rect: { top: number; left: number; width: number; height: number };
  x: number;
  y: number;
  at: number;
}

function reduceMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// The pop-up layers: full-screen fixed layers that hold a window.
function isPopupLayer(el: Element): el is HTMLElement {
  return el instanceof HTMLElement && el.classList.contains("fixed") && el.classList.contains("inset-0");
}

// The window inside a pop-up layer (its first real child that isn't
// full-screen itself). Empty click-catcher layers (menus) have none.
function popupWindow(layer: HTMLElement): HTMLElement | null {
  for (const child of Array.from(layer.children)) {
    if (!(child instanceof HTMLElement)) continue;
    const r = child.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.width < window.innerWidth * 0.98) return child;
  }
  return null;
}

function findPopupLayers(node: Node): HTMLElement[] {
  if (!(node instanceof HTMLElement)) return [];
  const found: HTMLElement[] = [];
  if (isPopupLayer(node)) found.push(node);
  node.querySelectorAll(".fixed.inset-0").forEach((el) => {
    if (el instanceof HTMLElement) found.push(el);
  });
  return found;
}

// Open the page area from left to right (test round 4, per Chad: "some parts
// seem to be lagging, its not a clean wipe"). The first version uncovered the
// page with a moving cut-out, which made the browser redraw the whole page on
// every frame. This slides the area in like a drawer while its contents slide
// the opposite way by the same amount: the page looks still, the edge moves
// across it, and the browser only has to move finished pictures.
function wipeOpen(main: HTMLElement) {
  const w = main.getBoundingClientRect().width;
  if (!w) return;
  const kids = Array.from(main.children).filter((k): k is HTMLElement => k instanceof HTMLElement && !isPopupLayer(k));
  main.style.overflowX = "clip";
  const options = { duration: OPEN_MS, easing: EASE };
  const anim = main.animate([{ transform: `translateX(${-w}px)` }, { transform: "translateX(0)" }], options);
  const inner = kids.map((k) => k.animate([{ transform: `translateX(${w}px)` }, { transform: "translateX(0)" }], options));
  const done = () => {
    main.style.overflowX = "";
    inner.forEach((a) => a.cancel());
  };
  anim.onfinish = done;
  anim.oncancel = done;
}

interface Closing {
  anim: Animation;
  at: number;
  timer: number;
}

function collapseMain(main: HTMLElement): Animation {
  return main.animate([{ clipPath: OPEN }, { clipPath: CLOSED }], {
    duration: COLLAPSE_MS,
    easing: COLLAPSE_EASE,
    fill: "forwards",
  });
}

// Keep the page area empty until the new content has filled in, then open it.
// Returns a "stop" that shows the content right away.
// - page: see "Pages, step 2" below.
// - view (a tab inside a page): the page around it is already there, so wait
//   for 200 ms with no size change and no "Loading…" left. Never over 1.5 s.
function holdThenOpen(main: HTMLElement, running: Closing | null, kind: "page" | "view"): () => void {
  const started = performance.now();
  let lastChange = started;
  let lastLook = 0;
  let loadingText = false;
  let frame = 0;
  let done = false;
  const ro = new ResizeObserver(() => {
    lastChange = performance.now();
  });
  ro.observe(main);
  const firstHeight = main.getBoundingClientRect().height;
  let stillLoading = kind === "page" && firstHeight < window.innerHeight * 0.4;

  function finish(wipe: boolean) {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    ro.disconnect();
    running?.anim.cancel();
    main.style.clipPath = "";
    if (wipe) wipeOpen(main);
  }

  function ready(now: number): boolean {
    const waited = now - started;
    if (kind === "view") {
      if (now - lastLook > 100) {
        lastLook = now;
        loadingText = /Loading(…|\.\.\.)/.test(main.textContent ?? "");
      }
      return (waited > 120 && now - lastChange > 200 && !loadingText) || waited > 1500;
    }
    if (stillLoading && main.getBoundingClientRect().height >= firstHeight + 100) {
      stillLoading = false; // the real page arrived
      lastChange = now;
    }
    const collapsed = !running || now - running.at >= COLLAPSE_MS;
    return collapsed && ((!stillLoading && waited > 100 && now - lastChange > 350) || waited > (stillLoading ? 4000 : 1500));
  }

  function wait() {
    if (ready(performance.now())) finish(true);
    else frame = requestAnimationFrame(wait);
  }
  frame = requestAnimationFrame(wait);
  return () => finish(false);
}

export default function MotionEffects() {
  const pathname = usePathname();
  const lastClick = useRef<ClickSpot | null>(null);
  const firstPath = useRef(true);
  // The running "collapse" of the page area, started by a click on a link.
  const collapse = useRef<Closing | null>(null);
  // Shows the held-empty area right away (another change came in between).
  const stopHold = useRef<(() => void) | null>(null);
  // Where each open pop-up grew from, so it can shrink back to the same spot.
  const popupOrigin = useRef(new WeakMap<HTMLElement, { x: number; y: number }>());

  // Remember the last click (buttons, links, sidebar categories, rows).
  useEffect(() => {
    function onClick(e: MouseEvent) {
      const target = e.target instanceof Element ? e.target.closest("a, button, [role='button'], label, tr, li") : null;
      const box = (target ?? (e.target instanceof Element ? e.target : null))?.getBoundingClientRect();
      lastClick.current = {
        rect: box
          ? { top: box.top, left: box.left, width: box.width, height: box.height }
          : { top: e.clientY - 20, left: e.clientX - 60, width: 120, height: 40 },
        x: e.clientX,
        y: e.clientY,
        at: Date.now(),
      };
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // Pages, step 1: a click on a link to another page collapses the page
  // area from right to left. If no page change follows within 3 s (link
  // cancelled, download, same page), it opens back up.
  useEffect(() => {
    function leave() {
      const main = document.querySelector<HTMLElement>(".site-theme main");
      if (!main || collapse.current || reduceMotion()) return;
      const anim = collapseMain(main);
      const timer = window.setTimeout(() => {
        // No page change came: open the page back up.
        if (collapse.current?.anim !== anim) return;
        collapse.current = null;
        anim.cancel();
        wipeOpen(main);
      }, 3000);
      collapse.current = { anim, at: performance.now(), timer };
    }

    // A tab that swaps the whole screen (lib/screenWipe.ts). A second click
    // while it's still closing just replaces the first one.
    let next: (() => void) | null = null;
    function view(change: () => void) {
      const main = document.querySelector<HTMLElement>(".site-theme main");
      if (next) {
        next = change;
        return;
      }
      if (!main || collapse.current || reduceMotion()) {
        change();
        return;
      }
      stopHold.current?.();
      next = change;
      const anim = collapseMain(main);
      const at = performance.now();
      window.setTimeout(() => {
        const go = next;
        next = null;
        go?.();
        stopHold.current = holdThenOpen(main, { anim, at, timer: 0 }, "view");
      }, COLLAPSE_MS);
    }
    setWipeRunner({ view, leave });

    function onLinkClick(e: MouseEvent) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (reduceMotion()) return;
      const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      leave();
    }
    // Capture phase: the app's links (next/link) cancel the browser's own
    // click to change page themselves, so we look before they do.
    document.addEventListener("click", onLinkClick, true);
    return () => {
      setWipeRunner(null);
      document.removeEventListener("click", onLinkClick, true);
    };
  }, []);

  // Pages, step 2: when the page has changed, keep the area empty until the
  // new page has filled in, then open it from left to right.
  // (Pages come up as a near-empty shell and fill in a moment later — e.g.
  // Distributor Inventory: a 71 px loading strip for ~0.5 s, then the
  // 2,800 px page; Purchase Orders fills in two steps ~0.3 s apart. So: if it
  // comes up short (under 40% of the screen) wait for it to grow, then for
  // 350 ms with no size change. Never more than 1.5 s — or 4 s while it is
  // still only a loading strip: Margin Analysis took 1.4 s to arrive.)
  useEffect(() => {
    if (firstPath.current) {
      firstPath.current = false;
      return;
    }
    const main = document.querySelector<HTMLElement>(".site-theme main");
    if (!main) return;
    stopHold.current?.();
    const running = collapse.current;
    collapse.current = null;
    if (running) window.clearTimeout(running.timer);
    if (reduceMotion()) {
      running?.anim.cancel();
      return;
    }
    // Hold the area empty (a page changed by a button never collapsed).
    if (!running) main.style.clipPath = CLOSED;

    stopHold.current = holdThenOpen(main, running, "page");
    return () => stopHold.current?.();
  }, [pathname]);

  // Pop-ups: grow out of the click when they open, shrink back when they close.
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".site-theme");
    if (!root) return;

    function grow(layer: HTMLElement) {
      if (reduceMotion() || layer.dataset.motionGhost) return;
      const win = popupWindow(layer);
      if (!win) return;
      const spot = lastClick.current;
      const r = win.getBoundingClientRect();
      const x = spot && Date.now() - spot.at < CLICK_FRESH_MS ? spot.x : r.left + r.width / 2;
      const y = spot && Date.now() - spot.at < CLICK_FRESH_MS ? spot.y : r.top + r.height / 2;
      popupOrigin.current.set(layer, { x, y });
      win.style.transformOrigin = `${x - r.left}px ${y - r.top}px`;
      win.animate(
        [
          { transform: "scale(0.06)", opacity: 0 },
          { transform: "scale(1)", opacity: 1 },
        ],
        { duration: POP_MS, easing: EASE },
      );
      layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    }

    function shrink(layer: HTMLElement) {
      if (reduceMotion() || layer.dataset.motionGhost) return;
      const origin = popupOrigin.current.get(layer);
      if (!origin) return;
      // The real pop-up is already gone — animate a look-alike copy in its
      // place, then remove the copy. It can't be clicked or read aloud.
      const ghost = layer.cloneNode(true) as HTMLElement;
      ghost.dataset.motionGhost = "1";
      ghost.setAttribute("aria-hidden", "true");
      ghost.style.pointerEvents = "none";
      root!.appendChild(ghost);
      const win = popupWindow(ghost);
      if (!win) {
        ghost.remove();
        return;
      }
      const r = win.getBoundingClientRect();
      win.style.transformOrigin = `${origin.x - r.left}px ${origin.y - r.top}px`;
      win.animate(
        [
          { transform: "scale(1)", opacity: 1 },
          { transform: "scale(0.06)", opacity: 0 },
        ],
        { duration: POP_MS - 40, easing: EASE, fill: "forwards" },
      );
      const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: POP_MS, easing: "ease-in", fill: "forwards" });
      fade.onfinish = () => ghost.remove();
      setTimeout(() => ghost.remove(), POP_MS + 200);
    }

    const observer = new MutationObserver((records) => {
      for (const rec of records) {
        rec.addedNodes.forEach((n) => findPopupLayers(n).forEach(grow));
        rec.removedNodes.forEach((n) => findPopupLayers(n).forEach(shrink));
      }
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return null;
}
