// Per-person appearance — the color/font/text-size MODEL (added 2026-09-23
// for Ernie; made SITE-WIDE 2026-09-29).
//
// Per Chad, after Shanelle asked Ernie to "change the background to white
// and the text to black": "If shanelle isnt happy with the color of ernie she
// wont use him." Originally this only changed the Ernie page. On 2026-09-29
// Chad asked for the same Customize feature "for everyone for the entire
// website": there is now ONE setting per person, picked from the Customize
// button in the top header, and it applies to every page, Ernie included.
// Saved per person in ernie_user_preferences (sql/ernie_user_preferences.sql
// — the table name is a leftover from when this was Ernie-only; the same
// rows are used site-wide, so anyone who had already customized Ernie keeps
// those choices as their site-wide setting).
//
// This file: the settings themselves + how they turn into Ernie's own --e-*
// chat colors. lib/appearance.ts turns the same settings into the site-wide
// colors/fonts/text size. The default ("FCB Dark") reproduces the original
// hand-picked colors exactly, so anyone who never opens Customize sees no
// change at all.

export type ErnieFontKey = "standard" | "simple" | "serif" | "rounded" | "typewriter";
export type ErnieTextSize = "small" | "medium" | "large" | "xlarge";
export type ErniePresetKey = "fcb-dark" | "light" | "fcb-green" | "midnight" | "high-contrast" | "custom";

// The five colors a person can set by hand. Everything else is derived.
export interface ErnieBaseColors {
  background: string; // chat panel background
  text: string; // main text
  accent: string; // buttons, links, highlights
  userBubble: string; // your own message bubbles
  ernieBubble: string | null; // Ernie's replies (null = no bubble, just text)
}

export interface ErnieAppearance {
  preset: ErniePresetKey;
  colors: ErnieBaseColors; // only used when preset === "custom"
  font: ErnieFontKey;
  textSize: ErnieTextSize;
  // Facelift 2 (2026-12-21, per Chad): the header's Blue / Green switch.
  // Missing = green (FCB green). Blue swaps the accent and the gray scale
  // for the tech blue look — see techColorVars() in lib/appearance.ts.
  techColor?: TechColor;
}

export type TechColor = "green" | "blue" | "grey";

export interface ErniePreset {
  key: Exclude<ErniePresetKey, "custom">;
  label: string;
  mode: "light" | "dark";
  colors: ErnieBaseColors;
  // Optional exact overrides for derived tokens (used by FCB Dark so the
  // default is pixel-identical to the original design).
  exact?: Partial<ErnieTokens>;
}

export const ERNIE_PRESETS: ErniePreset[] = [
  {
    // Facelift 2026-10-03: FCB Dark now matches the rest of the app's new
    // look (green-tinted charcoal, soft green highlight for your own
    // messages) — see app/globals.css and claude/app-facelift-direction.md.
    key: "fcb-dark",
    label: "FCB Dark (default)",
    mode: "dark",
    colors: { background: "#0d1210", text: "#e8edea", accent: "#6ABC46", userBubble: "#6ABC46", ernieBubble: null },
    exact: {
      "--e-panel": "#0d1210",
      "--e-modal": "#0f1512",
      "--e-surface": "#141a17",
      "--e-border": "#24302a",
      "--e-divider": "#1a211d",
      "--e-text": "#e8edea",
      "--e-muted": "#8a948f",
      "--e-faint": "#5f6964",
      "--e-accent": "#6ABC46",
      "--e-accent-hover": "#7fce5c",
      "--e-accent-dark": "#4c8a32",
      "--e-on-accent": "#0b0e09",
      "--e-deep": "#080b0a",
      "--e-user-bg": "#1a2b15",
      "--e-user-text": "#f2f7f0",
    },
  },
  {
    key: "light",
    label: "White & Black",
    mode: "light",
    colors: { background: "#ffffff", text: "#111111", accent: "#3f8f24", userBubble: "#3f8f24", ernieBubble: null },
  },
  {
    key: "fcb-green",
    label: "FCB Green",
    mode: "light",
    colors: { background: "#f2f8ee", text: "#16210f", accent: "#4c8a32", userBubble: "#6ABC46", ernieBubble: "#ffffff" },
  },
  {
    key: "midnight",
    label: "Midnight Blue",
    mode: "dark",
    colors: { background: "#0f1624", text: "#e8edf6", accent: "#5b9cff", userBubble: "#5b9cff", ernieBubble: null },
  },
  {
    key: "high-contrast",
    label: "High Contrast",
    mode: "dark",
    colors: { background: "#000000", text: "#ffffff", accent: "#ffd400", userBubble: "#ffd400", ernieBubble: null },
  },
];

export const ERNIE_FONTS: { key: ErnieFontKey; label: string }[] = [
  { key: "standard", label: "Standard" },
  { key: "simple", label: "Simple" },
  { key: "serif", label: "Classic serif" },
  { key: "rounded", label: "Rounded" },
  { key: "typewriter", label: "Typewriter" },
];

export const ERNIE_TEXT_SIZES: { key: ErnieTextSize; label: string; scale: number }[] = [
  { key: "small", label: "Small", scale: 0.9 },
  { key: "medium", label: "Medium", scale: 1 },
  { key: "large", label: "Large", scale: 1.15 },
  { key: "xlarge", label: "Extra large", scale: 1.3 },
];

export const DEFAULT_ERNIE_APPEARANCE: ErnieAppearance = {
  preset: "fcb-dark",
  colors: { ...ERNIE_PRESETS[0].colors },
  font: "standard",
  textSize: "medium",
};

export type ErnieTokens = Record<
  | "--e-panel"
  | "--e-modal"
  | "--e-surface"
  | "--e-border"
  | "--e-divider"
  | "--e-text"
  | "--e-muted"
  | "--e-faint"
  | "--e-accent"
  | "--e-accent-hover"
  | "--e-accent-dark"
  | "--e-on-accent"
  | "--e-deep"
  | "--e-user-bg"
  | "--e-user-text"
  | "--e-ernie-bg"
  | "--e-ernie-text"
  | "--e-ernie-pad",
  string
>;

// ---- color math -------------------------------------------------------

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export function isHexColor(v: unknown): v is string {
  return typeof v === "string" && HEX_RE.test(v.trim());
}

function toRgb(hex: string): [number, number, number] {
  let h = hex.trim().replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
  return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}

// weight = how much of `b` to mix into `a` (0..1)
export function mix(a: string, b: string, weight: number): string {
  const x = toRgb(a);
  const y = toRgb(b);
  return toHex([x[0] + (y[0] - x[0]) * weight, x[1] + (y[1] - x[1]) * weight, x[2] + (y[2] - x[2]) * weight]);
}

function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// Black or white — whichever reads better on this color.
export function readableOn(bg: string): string {
  return contrastRatio(bg, "#0b0e09") >= contrastRatio(bg, "#ffffff") ? "#0b0e09" : "#ffffff";
}

// ---- resolving settings into CSS variables ----------------------------

export function baseColorsFor(a: ErnieAppearance): ErnieBaseColors {
  if (a.preset === "custom") return a.colors;
  return (ERNIE_PRESETS.find((p) => p.key === a.preset) ?? ERNIE_PRESETS[0]).colors;
}

export function isDarkBackground(hex: string): boolean {
  return luminance(hex) < 0.2;
}

export function resolveErnieTokens(a: ErnieAppearance): ErnieTokens {
  const c = baseColorsFor(a);
  const dark = isDarkBackground(c.background);
  const tokens: ErnieTokens = {
    "--e-panel": c.background,
    "--e-modal": c.background,
    "--e-surface": mix(c.background, c.text, dark ? 0.05 : 0.04),
    "--e-border": mix(c.background, c.text, dark ? 0.12 : 0.14),
    "--e-divider": mix(c.background, c.text, dark ? 0.07 : 0.09),
    "--e-text": c.text,
    "--e-muted": mix(c.text, c.background, 0.42),
    "--e-faint": mix(c.text, c.background, 0.6),
    "--e-accent": c.accent,
    "--e-accent-hover": dark ? mix(c.accent, "#ffffff", 0.15) : mix(c.accent, "#000000", 0.15),
    "--e-accent-dark": mix(c.accent, "#000000", 0.28),
    "--e-on-accent": readableOn(c.accent),
    "--e-deep": dark ? mix(c.background, "#000000", 0.4) : mix(c.background, "#000000", 0.05),
    "--e-user-bg": c.userBubble,
    "--e-user-text": readableOn(c.userBubble),
    "--e-ernie-bg": c.ernieBubble ?? "transparent",
    "--e-ernie-text": c.ernieBubble ? readableOn(c.ernieBubble) : c.text,
    "--e-ernie-pad": c.ernieBubble ? "0.625rem" : "0px",
  };
  if (a.preset !== "custom") {
    const exact = ERNIE_PRESETS.find((p) => p.key === a.preset)?.exact;
    if (exact) Object.assign(tokens, exact);
  }
  // The header's color switch (2026-12-21, per Chad: "ernie, is still having
  // green on his pages"). Same colors as techColorVars() in lib/appearance.ts.
  if (a.techColor === "blue") {
    Object.assign(tokens, {
      "--e-accent": "#38beff",
      "--e-accent-hover": "#6fd2ff",
      "--e-accent-dark": "#1f74b3",
      "--e-on-accent": "#04121a",
    });
    if (a.preset === "fcb-dark") {
      Object.assign(tokens, {
        "--e-panel": "#0b1018",
        "--e-modal": "#0d131d",
        "--e-surface": "#111824",
        "--e-border": "#223044",
        "--e-divider": "#18212f",
        "--e-text": "#e6edf5",
        "--e-muted": "#8995a5",
        "--e-faint": "#5e6a7a",
        "--e-deep": "#070a10",
        "--e-user-bg": "#0f2b40",
        "--e-user-text": "#eef6fc",
      });
    }
  }
  if (a.techColor === "grey") {
    Object.assign(tokens, {
      "--e-accent": "#b4bdc7",
      "--e-accent-hover": "#d3dae1",
      "--e-accent-dark": "#77818b",
      "--e-on-accent": "#0b0d10",
    });
    if (a.preset === "fcb-dark") {
      Object.assign(tokens, {
        "--e-panel": "#0e1012",
        "--e-modal": "#111316",
        "--e-surface": "#16191c",
        "--e-border": "#2d3238",
        "--e-divider": "#1e2125",
        "--e-text": "#e9ecef",
        "--e-muted": "#92989f",
        "--e-faint": "#676d74",
        "--e-deep": "#090a0c",
        "--e-user-bg": "#2a2f35",
        "--e-user-text": "#f3f5f7",
      });
    }
  }
  return tokens;
}

export function fontStackFor(font: ErnieFontKey): { body: string; head: string } {
  switch (font) {
    case "simple":
      return { body: "Arial, Helvetica, system-ui, sans-serif", head: "Arial, Helvetica, system-ui, sans-serif" };
    case "serif":
      return { body: "Georgia, 'Times New Roman', serif", head: "Georgia, 'Times New Roman', serif" };
    case "rounded":
      return { body: "var(--font-nunito), ui-rounded, system-ui, sans-serif", head: "var(--font-nunito), ui-rounded, system-ui, sans-serif" };
    case "typewriter":
      return { body: "var(--font-plex-mono), ui-monospace, monospace", head: "var(--font-plex-mono), ui-monospace, monospace" };
    default:
      // Oxanium — the app's font since facelift 2 (2026-12-21).
      return { body: "var(--font-oxanium), var(--font-jakarta), system-ui, sans-serif", head: "var(--font-oxanium), var(--font-jakarta), system-ui, sans-serif" };
  }
}

export function textScaleFor(size: ErnieTextSize): number {
  return ERNIE_TEXT_SIZES.find((s) => s.key === size)?.scale ?? 1;
}

// Scoped CSS that scales the chat's text-size utility classes. Written as a
// plain (un-layered) stylesheet so it wins over Tailwind's utilities, and
// scoped to .ernie-theme so nothing outside Ernie changes. Only rendered
// when the scale isn't 1.
export function textScaleCss(scale: number): string {
  if (scale === 1) return "";
  const rem = (v: number) => `${(v * scale).toFixed(4)}rem`;
  return [
    `.ernie-theme .text-\\[10px\\]{font-size:${rem(0.625)}}`,
    `.ernie-theme .text-\\[11px\\]{font-size:${rem(0.6875)}}`,
    `.ernie-theme .text-xs{font-size:${rem(0.75)}}`,
    `.ernie-theme .text-sm{font-size:${rem(0.875)}}`,
    `.ernie-theme .text-base{font-size:${rem(1)}}`,
    `.ernie-theme .text-lg{font-size:${rem(1.125)}}`,
    `.ernie-theme .text-xl{font-size:${rem(1.25)}}`,
  ].join("\n");
}

// Accepts whatever is stored in the database (possibly from an older
// version, or hand-edited) and always returns a complete, valid setting.
export function normalizeErnieAppearance(raw: unknown): ErnieAppearance {
  const d = DEFAULT_ERNIE_APPEARANCE;
  if (!raw || typeof raw !== "object") return { ...d, colors: { ...d.colors } };
  const r = raw as Partial<ErnieAppearance> & { colors?: Partial<ErnieBaseColors> };
  const presetKeys: ErniePresetKey[] = [...ERNIE_PRESETS.map((p) => p.key), "custom"];
  const preset = presetKeys.includes(r.preset as ErniePresetKey) ? (r.preset as ErniePresetKey) : d.preset;
  const rc: Partial<ErnieBaseColors> = r.colors ?? {};
  const colors: ErnieBaseColors = {
    background: isHexColor(rc.background) ? rc.background : d.colors.background,
    text: isHexColor(rc.text) ? rc.text : d.colors.text,
    accent: isHexColor(rc.accent) ? rc.accent : d.colors.accent,
    userBubble: isHexColor(rc.userBubble) ? rc.userBubble : d.colors.userBubble,
    ernieBubble: rc.ernieBubble === null ? null : isHexColor(rc.ernieBubble) ? rc.ernieBubble : d.colors.ernieBubble,
  };
  const font = ERNIE_FONTS.some((f) => f.key === r.font) ? (r.font as ErnieFontKey) : d.font;
  const textSize = ERNIE_TEXT_SIZES.some((s) => s.key === r.textSize) ? (r.textSize as ErnieTextSize) : d.textSize;
  const techColor: TechColor = r.techColor === "blue" || r.techColor === "grey" ? r.techColor : "green";
  return { preset, colors, font, textSize, techColor };
}

// Readability problems worth warning about before saving.
export function readabilityWarnings(a: ErnieAppearance): string[] {
  const c = baseColorsFor(a);
  const warnings: string[] = [];
  if (contrastRatio(c.text, c.background) < 4.5) {
    warnings.push("The text color is hard to read on this background.");
  }
  if (c.ernieBubble && contrastRatio(c.ernieBubble, c.background) < 1.08) {
    warnings.push("Ernie's bubble color is almost the same as the background, so it won't stand out.");
  }
  if (contrastRatio(c.accent, c.background) < 2) {
    warnings.push("The accent color blends into the background, so buttons may be hard to see.");
  }
  return warnings;
}
