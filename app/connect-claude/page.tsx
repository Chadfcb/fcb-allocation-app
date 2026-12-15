import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fontVariables } from "@/lib/fonts";
import { checkAuthorizeParams, readAuthorizeParams, type AuthorizeParams } from "@/lib/mcp/oauth";

// Claude connector (2026-12-15): the "Allow Claude" page. Claude opens it
// when someone connects FCB-Data in Claude's connector settings. The person
// signs in to FCB-Data (if they aren't already) and clicks Allow; Claude can
// then look things up AS them — only what their own account can see,
// read-only. See lib/mcp/oauth.ts.
//
// Not in the sidebar or lib/appPages.ts on purpose: nobody opens it on
// their own, only through Claude. It sits outside the (app) layout (no
// sidebar) but uses the same site look (site-theme + card + highlight button).

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const PARAM_KEYS: (keyof AuthorizeParams)[] = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "state",
  "scope",
  "resource",
];

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className={`site-theme ${fontVariables} min-h-screen`}>
      <main className="mx-auto flex min-h-screen w-full max-w-md items-center px-4 py-10">
        <div className="w-full rounded-xl border border-neutral-800 bg-neutral-950 p-8">{children}</div>
      </main>
    </div>
  );
}

export default async function ConnectClaudePage({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams;
  const p = readAuthorizeParams((k) => {
    const v = raw[k];
    return Array.isArray(v) ? v[0] : v;
  });

  const checked = await checkAuthorizeParams(p);
  if (!checked.client) {
    return (
      <Shell>
        <h1 className="mb-2 text-xl font-semibold text-neutral-100">Connect Claude to FCB-Data</h1>
        <p className="text-sm text-neutral-300">{checked.problem}</p>
      </Shell>
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    // Sign in first, then come straight back here.
    const back = new URLSearchParams();
    for (const k of PARAM_KEYS) if (p[k]) back.set(k, p[k]);
    redirect(`/login?next=${encodeURIComponent(`/connect-claude?${back.toString()}`)}`);
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("email, full_name, must_change_password")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile) {
    return (
      <Shell>
        <h1 className="mb-2 text-xl font-semibold text-neutral-100">Connect Claude to FCB-Data</h1>
        <p className="text-sm text-neutral-300">
          This login doesn&apos;t have an FCB-Data account. Accounts are created by an admin — contact Chad if you
          need access.
        </p>
      </Shell>
    );
  }

  if (profile.must_change_password) {
    redirect("/account-setup");
  }

  return (
    <Shell>
      <h1 className="mb-2 text-xl font-semibold text-neutral-100">Connect Claude to FCB-Data</h1>
      <p className="mb-4 text-sm text-neutral-300">
        Claude is asking to look things up in FCB-Data as{" "}
        <span className="font-medium text-neutral-100">{profile.full_name || profile.email}</span>.
      </p>
      <ul className="mb-6 list-disc space-y-1 pl-5 text-sm text-neutral-400">
        <li>Claude sees only what your FCB-Data account can see.</li>
        <li>Look-only: Claude can&apos;t change anything in the app.</li>
        <li>In a meeting, Claude&apos;s answers are shown to everyone in the call.</li>
      </ul>
      <form method="post" action="/api/mcp/oauth/approve" className="flex gap-3">
        {PARAM_KEYS.map((k) => (
          <input key={k} type="hidden" name={k} value={p[k]} />
        ))}
        <button
          type="submit"
          name="decision"
          value="allow"
          className="flex-1 rounded-md bg-white px-4 py-2 text-sm font-medium text-black hover:bg-neutral-200"
        >
          Allow
        </button>
        <button
          type="submit"
          name="decision"
          value="deny"
          className="flex-1 rounded-md border border-neutral-700 px-4 py-2 text-sm font-medium text-neutral-200 hover:bg-neutral-900"
        >
          Cancel
        </button>
      </form>
    </Shell>
  );
}
