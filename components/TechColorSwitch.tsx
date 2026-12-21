"use client";

// Color switch in the top header, right of Customize (2026-12-21, facelift 2
// — per Chad: "up top, next to the customize button, i want a button that
// switches from blue to green"; then "lets add one other color along side the
// blue and green switch, add in a metallic grey"). Each click goes to the
// next color: green → blue → grey → green. The button names the color you get
// next. Saved per person with their Customize settings
// (components/SiteAppearanceProvider.tsx), so it follows them to every
// device. Green unless they switch.
//
// New! badge until this person clicks it once (lives in the header, so the
// badge is on the button itself — same as Customize).
import NewBadge from "@/components/NewBadge";
import { useSiteAppearance } from "@/components/SiteAppearanceProvider";
import type { TechColor } from "@/lib/ernie/appearance";
import { useNewFeature } from "@/lib/newFeatures";

const NEXT: Record<TechColor, { color: TechColor; label: string; dot: string }> = {
  green: { color: "blue", label: "Blue", dot: "#38beff" },
  blue: { color: "grey", label: "Grey", dot: "#b4bdc7" },
  grey: { color: "green", label: "Green", dot: "#6abc46" },
};

export default function TechColorSwitch() {
  const { appearance, setTechColor } = useSiteAppearance();
  const switchNew = useNewFeature("feature:tech-color-switch");
  const next = NEXT[appearance.techColor ?? "green"];

  return (
    <button
      type="button"
      onClick={() => {
        switchNew.dismiss();
        setTechColor(next.color);
      }}
      title={`Switch the site to ${next.label.toLowerCase()} (just for you)`}
      className="inline-flex h-10 items-center gap-2 rounded-md border border-white/10 bg-white/[0.03] px-4 text-sm font-medium text-neutral-200 hover:bg-white/[0.07]"
    >
      <span
        aria-hidden="true"
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: next.dot, boxShadow: `0 0 8px ${next.dot}` }}
      />
      Switch to {next.label}
      {switchNew.isNew && <NewBadge inline />}
    </button>
  );
}
