// Test Site button (2026-12-21, per Chad: "a button somewhere, that only i
// have access to, that i can click, and it takes me to the same exact app,
// however its showing a test push"). Only Chad's account sees it.
//
// How the test site works: changes are pushed to the "test" branch first;
// Vercel builds that branch at TEST_SITE_URL — the whole app, same data.
// Once it looks right there, the test branch is merged into main and goes
// live at fcb-data.com. On the test site this button reads "Live Site" and
// goes back.
// test.fcb-data.com (added in Vercel 2026-12-21, pointed at the test
// branch) — the vercel.app address got a Google "dangerous site" warning.
const TEST_SITE_URL = "https://test.fcb-data.com";
const LIVE_SITE_URL = "https://www.fcb-data.com";
const OWNER_EMAIL = "chad@fullcirclebrewing.com";

// True only for Chad's login on the test site: the one place the blue / grey
// color switch exists (app/(app)/layout.tsx).
export function isOwnerOnTestSite(email: string | null | undefined): boolean {
  return process.env.VERCEL_GIT_COMMIT_REF === "test" && (email ?? "").toLowerCase() === OWNER_EMAIL;
}

export default function TestSiteButton({ email }: { email: string | null | undefined }) {
  if ((email ?? "").toLowerCase() !== OWNER_EMAIL) return null;
  // Vercel tells each build which branch it came from.
  const onTestSite = process.env.VERCEL_GIT_COMMIT_REF === "test";
  return (
    <a
      href={onTestSite ? LIVE_SITE_URL : TEST_SITE_URL}
      title={onTestSite ? "Back to the live site (fcb-data.com)" : "Open the test site — the whole app with the latest test push (only you see this button)"}
      className="inline-flex h-10 items-center rounded-md border border-amber-400/40 px-4 text-sm font-medium text-amber-300 hover:bg-amber-400/10"
    >
      {onTestSite ? "Live Site" : "Test Site"}
    </a>
  );
}
