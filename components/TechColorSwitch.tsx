"use client";

// Blue / Green switch in the top header, right of Customize (2026-12-21,
// facelift 2 — per Chad: "up top, next to the customize button, i want a
// button that switches from blue to green"). One click flips the whole site
// between FCB green and the tech blue look; it's saved per person with their
// Customize settings (components/SiteAppearanceProvider.tsx), so it follows
// them to every device. Green unless they switch.
//
// New! badge until this person clicks it once (lives in the header, so the
// badge is on the button itself — same as Customize).
import NewBadge from "@/components/NewBadge";
import { useSiteAppearance } from "@/components/SiteAppearanceProvider";
import { useNewFeature } from "@/lib/newFeatures";

export default function TechColorSwitch() {
  const { appearance, setTechColor } = useSiteAppearance();
  const switchNew = useNewFeature("feature:tech-color-switch");
  const isBlue = appearance.techColor === "blue";
  const next = isBlue ? "green" : "blue";

  return (
    <button
      type="button"
      onClick={() => {
        switchNew.dismiss();
        setTechColor(next);
      }}
      title={isBlue ? "Switch the site to green (just for you)" : "Switch the site to blue (just for you)"}
      className="inline-flex h-10 items-center gap-2 rounded-md border border-white/10 bg-white/[0.03] px-4 text-sm font-medium text-neutral-200 hover:bg-white/[0.07]"
    >
      <span
        aria-hidden="true"
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        style={{
          backgroundColor: isBlue ? "#6abc46" : "#38beff",
          boxShadow: `0 0 8px ${isBlue ? "#6abc46" : "#38beff"}`,
        }}
      />
      {isBlue ? "Switch to Green" : "Switch to Blue"}
      {switchNew.isNew && <NewBadge inline />}
    </button>
  );
}
