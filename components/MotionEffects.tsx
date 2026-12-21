"use client";

// Morph animations (2026-12-21, facelift 2 — per Chad: "when i click on a
// button or category that takes me to another page, or popup, can we have it
// like morph into that page or popup, a simple animation?").
//
// One small piece in the (app) layout does it for every page and pop-up, so
// no page needs changing:
//
// - Pages: we remember where the last click was (the button, link or sidebar
//   category). When the page changes, the new page grows out of that spot to
//   full size (~0.45 s).
// - Pop-ups: every pop-up in the app is a dark full-screen layer
//   ("fixed inset-0") with the window inside it. When one appears, its window
//   grows out of the spot that was clicked; when it closes, a copy of it
//   shrinks back into that spot and disappears (the real one is already gone,
//   so nothing on the page waits for the animation).
//
// Nothing moves for people whose computer is set to "reduce motion".
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

const PAGE_MS = 450;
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

export default function MotionEffects() {
  const pathname = usePathname();
  const lastClick = useRef<ClickSpot | null>(null);
  const firstPath = useRef(true);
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

  // Pages: the new page grows out of the clicked spot.
  // Fix 2026-12-21 (Chad: clicking Go to Distributor Inventory "did not do
  // any morph"): the address changes before the new page has its data —
  // pages come up as a near-empty shell and fill in a moment later, so the
  // morph used to play on the empty shell and was over before the real page
  // showed (Distributor Inventory: a 71 px loading strip for ~0.5 s, then
  // the 2,800 px page). Now the new page stays hidden until it's filled in —
  // if it comes up short (under 40% of the screen) we wait for it to grow,
  // then for it to stop changing size — and then it grows out of the click.
  // Never waits more than 1.5 s.
  useEffect(() => {
    if (firstPath.current) {
      firstPath.current = false;
      return;
    }
    if (reduceMotion()) return;
    const main = document.querySelector<HTMLElement>(".site-theme main");
    if (!main) return;
    const spot = lastClick.current;
    lastClick.current = null;
    const fresh = spot && Date.now() - spot.at <= CLICK_FRESH_MS ? spot : null;

    main.style.opacity = "0";
    const started = performance.now();
    let lastChange = started;
    let frame = 0;
    let done = false;
    const ro = new ResizeObserver(() => {
      lastChange = performance.now();
    });
    ro.observe(main);

    function play() {
      if (done || !main) return;
      done = true;
      ro.disconnect();
      main.style.opacity = "";
      const m = main.getBoundingClientRect();
      if (!fresh || m.width === 0 || m.height === 0) {
        main.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, easing: "ease-out" });
        return;
      }
      // The clicked spot, measured inside the page area (a sidebar category
      // sits left of it, so it starts from the page's left edge).
      const left = Math.min(Math.max(fresh.rect.left - m.left, 0), Math.max(m.width - 40, 0));
      const top = Math.min(Math.max(fresh.rect.top - m.top, 0), Math.max(m.height - 20, 0));
      const width = Math.min(Math.max(fresh.rect.width, 40), m.width - left);
      const height = Math.min(Math.max(fresh.rect.height, 20), m.height - top);
      const right = Math.max(m.width - left - width, 0);
      const bottom = Math.max(m.height - top - height, 0);
      main.animate(
        [
          { clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px)`, opacity: 0.35 },
          { clipPath: "inset(0px 0px 0px 0px)", opacity: 1 },
        ],
        { duration: PAGE_MS, easing: EASE },
      );
    }

    const firstHeight = main.getBoundingClientRect().height;
    let stillLoading = firstHeight < window.innerHeight * 0.4;

    function wait() {
      const now = performance.now();
      if (stillLoading && main!.getBoundingClientRect().height >= firstHeight + 100) {
        stillLoading = false; // the real page arrived
        lastChange = now;
      }
      // Filled in = not a short loading strip, and no size change for 350 ms
      // (Purchase Orders fills in two steps ~0.3 s apart: 620 px, then 1,688 px).
      if ((!stillLoading && now - started > 100 && now - lastChange > 350) || now - started > 1500) {
        play();
        return;
      }
      frame = requestAnimationFrame(wait);
    }
    frame = requestAnimationFrame(wait);

    return () => {
      // Another page change before this one played: show the page, stop waiting.
      cancelAnimationFrame(frame);
      ro.disconnect();
      if (!done) main.style.opacity = "";
      done = true;
    };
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
