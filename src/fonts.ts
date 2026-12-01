import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import opentype from "opentype.js";

const require = createRequire(import.meta.url);

/**
 * Bundled families. Add one by `npm i @fontsource/<name>` and a line here
 * (and in FONT_FAMILIES in model.ts).
 */
const FAMILIES: { family: string; pkg: string; slug: string; weights: number[]; italic?: number[] }[] = [
  { family: "TikTok Sans", pkg: "@fontsource/tiktok-sans", slug: "tiktok-sans", weights: [400, 500, 600, 700, 800, 900] },
  { family: "Inter", pkg: "@fontsource/inter", slug: "inter", weights: [400, 700, 800, 900] },
  { family: "Montserrat", pkg: "@fontsource/montserrat", slug: "montserrat", weights: [400, 600, 700, 800, 900] },
  { family: "Poppins", pkg: "@fontsource/poppins", slug: "poppins", weights: [400, 600, 700, 800, 900] },
  { family: "Anton", pkg: "@fontsource/anton", slug: "anton", weights: [400] },
  { family: "Bebas Neue", pkg: "@fontsource/bebas-neue", slug: "bebas-neue", weights: [400] },
  { family: "Playfair Display", pkg: "@fontsource/playfair-display", slug: "playfair-display", weights: [400, 700], italic: [400, 700] },
];

export interface LoadedFont {
  family: string;
  weight: number;
  style: "normal" | "italic";
  data: Buffer;
  font: opentype.Font;
}

function pkgDir(pkg: string) {
  return require.resolve(`${pkg}/package.json`).replace(/package\.json$/, "");
}

function load(family: string, pkg: string, file: string, weight: number, style: "normal" | "italic"): LoadedFont {
  const data = readFileSync(`${pkgDir(pkg)}files/${file}`);
  const font = opentype.parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  return { family, weight, style, data, font };
}

export const FONTS: LoadedFont[] = FAMILIES.flatMap((f) => [
  ...f.weights.map((w) => load(f.family, f.pkg, `${f.slug}-latin-${w}-normal.woff`, w, "normal")),
  ...(f.italic ?? []).map((w) => load(f.family, f.pkg, `${f.slug}-latin-${w}-italic.woff`, w, "italic")),
]);

export const FONT_WEIGHTS: Record<string, number[]> = Object.fromEntries(FAMILIES.map((f) => [f.family, f.weights]));

/** Fonts in the shape satori expects. */
export const satoriFonts = FONTS.map((f) => ({ name: f.family, data: f.data, weight: f.weight as any, style: f.style }));

/** Closest available face, mirroring CSS font matching closely enough for layout. */
export function pickFont(family: string, weight: number, italic: boolean): { face: LoadedFont; substituted: boolean } {
  const fam = FONTS.filter((f) => f.family === family);
  const pool = fam.length ? fam : FONTS.filter((f) => f.family === "TikTok Sans");
  const styled = pool.filter((f) => f.style === (italic ? "italic" : "normal"));
  const candidates = styled.length ? styled : pool;
  const face = candidates.reduce((a, b) => (Math.abs(b.weight - weight) < Math.abs(a.weight - weight) ? b : a));
  return { face, substituted: !fam.length || face.weight !== weight || face.style !== (italic ? "italic" : "normal") };
}

// ---------- emoji (Twemoji, CC-BY 4.0) ----------

const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[‍️⃣]|[\u{1f3fb}-\u{1f3ff}]/u;
const twemojiDir = pkgDir("@twemoji/svg");

export function isEmoji(ch: string) {
  return EMOJI_RE.test(ch);
}

export function emojiSvg(segment: string): string | null {
  const cps = [...segment].map((c) => c.codePointAt(0)!.toString(16));
  for (const name of [cps.join("-"), cps.filter((c) => c !== "fe0f").join("-")]) {
    const path = `${twemojiDir}${name}.svg`;
    if (existsSync(path)) return `data:image/svg+xml;base64,${readFileSync(path).toString("base64")}`;
  }
  return null;
}

/** Satori hook: draw emoji with Twemoji instead of leaving blanks. */
export async function loadAdditionalAsset(code: string, segment: string) {
  if (code === "emoji") return emojiSvg(segment) ?? "";
  return [];
}

export function missingGlyphs(face: LoadedFont, text: string): string[] {
  const missing = new Set<string>();
  for (const ch of text) {
    if (/\s/.test(ch) || isEmoji(ch)) continue;
    if (face.font.charToGlyphIndex(ch) === 0) missing.add(ch);
  }
  return [...missing];
}

/**
 * Advance width with pair kerning. Walks glyphs directly: opentype.js's
 * shaping pipeline throws on some GSUB lookups these fonts use.
 * Emoji are measured as 1.2em squares, which is how satori lays them out.
 */
export function measure(face: LoadedFont, text: string, size: number, letterSpacing: number): number {
  const font = face.font;
  const scale = size / font.unitsPerEm;
  let width = 0;
  let prev: opentype.Glyph | null = null;
  for (const ch of text) {
    if (isEmoji(ch)) {
      if (!/[‍️⃣\u{1f3fb}-\u{1f3ff}]/u.test(ch)) width += size * 1.2 + letterSpacing;
      prev = null;
      continue;
    }
    const g = font.charToGlyph(ch);
    width += (g.advanceWidth ?? 0) * scale + letterSpacing;
    if (prev) width += font.getKerningValue(prev, g) * scale;
    prev = g;
  }
  return width;
}
