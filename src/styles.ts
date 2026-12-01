/**
 * Deck-wide text styles. A slideshow gets one (random by default) and every
 * text layer inherits it unless a field is set explicitly, so a deck is
 * consistent but decks don't all look the same.
 *
 * Only styles with random: true are picked at random: the looks that read as
 * current TikTok (small lowercase text, native text boxes). The louder ones
 * stay available by name.
 */
export interface TextStyle {
  id: string;
  name: string;
  /** fields merged into text layers (layer fields win) */
  fields: Record<string, unknown>;
  /** multiplier on the size the agent asked for (aesthetic styles run smaller) */
  size_scale: number;
  /** suggested dim for photo backgrounds under this style */
  dim: number;
  random: boolean;
}

const base = { background: null, stroke: null, shadow: false, uppercase: false, lowercase: false, letter_spacing: 0 };

export const TEXT_STYLES: TextStyle[] = [
  {
    id: "aesthetic-lowercase",
    name: "Aesthetic lowercase",
    fields: { ...base, font: "TikTok Sans", weight: 500, color: "#ffffff", shadow: true, lowercase: true, line_height: 1.3 },
    size_scale: 0.72,
    dim: 0.2,
    random: true,
  },
  {
    id: "native-box",
    name: "Native box",
    fields: { ...base, font: "TikTok Sans", weight: 600, color: "#000000", background: "#ffffff", background_style: "lines", line_height: 1.28 },
    size_scale: 0.8,
    dim: 0.05,
    random: true,
  },
  {
    id: "native-box-dark",
    name: "Native box (dark)",
    fields: { ...base, font: "TikTok Sans", weight: 600, color: "#ffffff", background: "#000000b3", background_style: "lines", line_height: 1.28 },
    size_scale: 0.8,
    dim: 0.05,
    random: true,
  },
  {
    id: "soft-classic",
    name: "Soft classic",
    fields: { ...base, font: "TikTok Sans", weight: 600, color: "#ffffff", stroke: { color: "#000000", width: 2.5 }, line_height: 1.25 },
    size_scale: 0.8,
    dim: 0.1,
    random: false, // renderer centres the outline on the glyph edge, which looks scratchy at this weight
  },
  {
    id: "quiet-minimal",
    name: "Quiet minimal",
    fields: { ...base, font: "Inter", weight: 400, color: "#ffffff", shadow: true, lowercase: true, line_height: 1.4 },
    size_scale: 0.66,
    dim: 0.3,
    random: true,
  },
  // ---- by name only ----
  {
    id: "classic-outline",
    name: "Classic outline",
    fields: { ...base, font: "TikTok Sans", weight: 700, color: "#ffffff", stroke: { color: "#000000", width: 6 }, line_height: 1.2 },
    size_scale: 1,
    dim: 0.1,
    random: false,
  },
  {
    id: "bold-headline",
    name: "Bold headline",
    fields: { ...base, font: "Anton", weight: 400, color: "#ffffff", shadow: true, uppercase: true, line_height: 1.05, letter_spacing: 1 },
    size_scale: 1,
    dim: 0.4,
    random: false,
  },
  {
    id: "yellow-caption",
    name: "Yellow caption",
    fields: { ...base, font: "TikTok Sans", weight: 900, color: "#ffe14d", stroke: { color: "#000000", width: 6 }, shadow: true, uppercase: true, line_height: 1.15 },
    size_scale: 1,
    dim: 0.15,
    random: false,
  },
  {
    id: "clean-sans",
    name: "Clean sans",
    fields: { ...base, font: "Montserrat", weight: 800, color: "#ffffff", shadow: true, line_height: 1.15, letter_spacing: -1 },
    size_scale: 0.9,
    dim: 0.35,
    random: false,
  },
  {
    id: "serif-editorial",
    name: "Serif editorial",
    fields: { ...base, font: "Playfair Display", weight: 700, color: "#ffffff", shadow: true, line_height: 1.15 },
    size_scale: 0.9,
    dim: 0.4,
    random: false,
  },
  {
    id: "condensed-poster",
    name: "Condensed poster",
    fields: { ...base, font: "Bebas Neue", weight: 400, color: "#ffffff", shadow: true, uppercase: true, line_height: 1.0, letter_spacing: 2 },
    size_scale: 1,
    dim: 0.35,
    random: false,
  },
];

export function getTextStyle(id: string | undefined): TextStyle | undefined {
  return id ? TEXT_STYLES.find((s) => s.id === id) : undefined;
}

export function randomTextStyle(exclude?: string): TextStyle {
  const pool = TEXT_STYLES.filter((s) => s.random && s.id !== exclude);
  return pool[Math.floor(Math.random() * pool.length)];
}

/** Resolve "random" / an id / undefined into a style id. */
export function resolveTextStyle(choice: string | undefined, current?: string): string {
  if (!choice || choice === "random") return randomTextStyle(current).id;
  if (!getTextStyle(choice)) throw new Error(`no text style ${choice}; choose random or one of ${TEXT_STYLES.map((s) => s.id).join(", ")}`);
  return choice;
}

/** Size for a layer under a style, given the size the agent asked for (unscaled). */
export function scaledSize(requested: number, style: TextStyle | undefined): number {
  return Math.round(requested * (style?.size_scale ?? 1));
}
