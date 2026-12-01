import satori from "satori";
import sharp from "sharp";
import { Resvg } from "@resvg/resvg-js";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, isAbsolute, join } from "node:path";
import { Background, Layer, Slide, Slideshow, TextLayer, dims } from "./model.js";
import { loadAdditionalAsset, measure, missingGlyphs, pickFont, satoriFonts } from "./fonts.js";
import { DATA_DIR } from "./store.js";
import { libraryPath } from "./library.js";
import { BROWSER_UA, proxiedImageUrl } from "./images.js";

type El = { type: string; props: Record<string, any> };
const h = (type: string, style: Record<string, any>, children?: any, extra: Record<string, any> = {}): El => ({
  type,
  props: { style, children, ...extra },
});

export const ASSET_DIR = join(DATA_DIR, "assets");

// ---------- images ----------

const CACHE_DIR = join(DATA_DIR, "cache");
mkdirSync(CACHE_DIR, { recursive: true });
const imageCache = new Map<string, string | null>();

/**
 * Normalize any image (webp, avif, heic-less jpeg/png, huge photos, EXIF
 * rotation) to a <=2160px JPEG/PNG the renderer can draw quickly. Remote
 * images are cached on disk so slides keep rendering if the source vanishes.
 */
async function normalize(buf: Buffer): Promise<string> {
  const img = sharp(buf, { failOn: "none" }).rotate().resize({ width: 2160, height: 2160, fit: "inside", withoutEnlargement: true });
  const { hasAlpha } = await sharp(buf, { failOn: "none" }).metadata();
  const out = hasAlpha ? await img.png().toBuffer() : await img.jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  return `data:image/${hasAlpha ? "png" : "jpeg"};base64,${out.toString("base64")}`;
}

export async function fetchImageBytes(src: string): Promise<Buffer | null> {
  if (src.startsWith("data:")) return Buffer.from(src.split(",")[1] ?? "", "base64");
  const lib = libraryPath(src);
  if (lib) return existsSync(lib) ? readFileSync(lib) : null;
  if (/^https?:\/\//.test(src)) {
    const get = async (u: string) => {
      const res = await fetch(u, { signal: AbortSignal.timeout(15_000), headers: { "user-agent": BROWSER_UA, accept: "image/*,*/*;q=0.8" } });
      const type = res.headers.get("content-type") ?? "";
      return res.ok && !type.startsWith("text/") ? Buffer.from(await res.arrayBuffer()) : null;
    };
    const direct = await get(src).catch(() => null);
    if (direct || src.includes("external-content.duckduckgo.com")) return direct;
    return get(proxiedImageUrl(src)).catch(() => null); // hotlink-protected sites
  }
  const rel = src.replace(/^asset:\/\//, "");
  const path = isAbsolute(rel) ? rel : join(ASSET_DIR, rel);
  return existsSync(path) ? readFileSync(path) : null;
}

async function resolveImage(src: string): Promise<string | null> {
  if (!src) return null;
  if (imageCache.has(src)) return imageCache.get(src)!;
  const key = createHash("sha1").update(src).digest("hex");
  const cached = join(CACHE_DIR, key);
  let out: string | null = null;
  try {
    if (existsSync(cached)) out = readFileSync(cached, "utf8");
    else {
      if (src.startsWith("data:image/svg") || extname(src.split("?")[0]).toLowerCase() === ".svg") {
        const buf = await fetchImageBytes(src);
        out = buf ? `data:image/svg+xml;base64,${buf.toString("base64")}` : null;
      } else {
        const buf = await fetchImageBytes(src);
        out = buf ? await normalize(buf) : null;
      }
      if (out && !src.startsWith("data:") && !src.startsWith("library://")) writeFileSync(cached, out);
    }
  } catch {
    out = null;
  }
  if (imageCache.size > 200) imageCache.clear();
  imageCache.set(src, out);
  return out;
}

// ---------- text fitting ----------

function wrapLines(text: string, maxWidth: number, measureFn: (s: string) => number): string[] | null {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      if (measureFn(word) > maxWidth) return null; // a single word overflows
      const candidate = line ? `${line} ${word}` : word;
      if (measureFn(candidate) <= maxWidth) line = candidate;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

const linePad = (size: number) => Math.round(size * 0.32);
const usesLineBoxes = (l: TextLayer) => !!l.background && l.background_style === "lines";

export function layoutText(layer: TextLayer, size: number): string[] | null {
  const { face } = pickFont(layer.font, layer.weight, layer.italic);
  const text = layer.uppercase ? layer.text.toUpperCase() : layer.lowercase ? layer.text.toLowerCase() : layer.text;
  const innerW = Math.max(1, layer.w - layer.padding * 2 - (usesLineBoxes(layer) ? linePad(size) * 2 : 0));
  return wrapLines(text, innerW * 0.97, (s) => measure(face, s, size, layer.letter_spacing));
}

export function fitText(layer: TextLayer): { size: number; overflow: boolean; lines: string[] | null } {
  const innerH = Math.max(1, layer.h - layer.padding * 2);
  const fits = (size: number) => {
    const lines = layoutText(layer, size);
    return lines !== null && lines.length * size * layer.line_height <= innerH;
  };
  let size = layer.size;
  if (!fits(size) && layer.auto_fit) {
    let lo = 8,
      hi = layer.size;
    while (hi - lo > 0.5) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    size = Math.floor(lo);
  }
  return { size, overflow: !fits(size), lines: layoutText(layer, size) };
}

// ---------- layer -> satori element ----------

const VALIGN = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;
const HALIGN = { left: "flex-start", center: "center", right: "flex-end" } as const;
const FADE_DIR = { "to-top": "to top", "to-bottom": "to bottom", "to-left": "to left", "to-right": "to right" } as const;

function rgba(color: string, alpha: number): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  let hex = m[1];
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join("");
  const n = parseInt(hex, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function boxStyle(l: Layer) {
  return {
    position: "absolute",
    left: l.x,
    top: l.y,
    width: l.w,
    height: l.h,
    opacity: l.opacity,
    display: "flex",
    ...(l.rotation ? { transform: `rotate(${l.rotation}deg)` } : {}),
  };
}

export interface RenderIssue {
  slide: number;
  layer?: string;
  message: string;
}

async function layerEl(l: Layer, slideNo: number, issues: RenderIssue[]): Promise<El | null> {
  if (l.hidden) return null;
  switch (l.type) {
    case "text": {
      const { face, substituted } = pickFont(l.font, l.weight, l.italic);
      if (substituted) issues.push({ slide: slideNo, layer: l.id, message: `${l.font} ${l.weight}${l.italic ? " italic" : ""} not available; drawn in ${face.family} ${face.weight} ${face.style}` });
      const missing = missingGlyphs(face, l.text);
      if (missing.length) issues.push({ slide: slideNo, layer: l.id, message: `font cannot draw: ${missing.join(" ")}` });
      const { size, overflow, lines } = fitText(l);
      if (size < l.size) issues.push({ slide: slideNo, layer: l.id, message: `auto_fit shrank text from ${l.size} to ${size}` });
      if (overflow) issues.push({ slide: slideNo, layer: l.id, message: "text overflows its box" });
      const typo = {
        fontFamily: l.font,
        fontWeight: face.weight,
        fontStyle: face.style,
        fontSize: size,
        lineHeight: l.line_height,
        letterSpacing: l.letter_spacing,
        color: l.color,
        ...(l.uppercase ? { textTransform: "uppercase" } : l.lowercase ? { textTransform: "lowercase" } : {}),
        ...(l.shadow ? { textShadow: "0 3px 14px rgba(0,0,0,0.6)" } : {}),
        // outline scales down with the text so small lines don't turn to mush
        ...(l.stroke ? { WebkitTextStroke: `${Math.max(1.5, Math.min(l.stroke.width, size * 0.055)).toFixed(1)}px ${l.stroke.color}` } : {}),
      };
      const outer = { ...boxStyle(l), flexDirection: "column", justifyContent: VALIGN[l.valign], alignItems: HALIGN[l.align], padding: l.padding };

      if (usesLineBoxes(l) && lines) {
        // TikTok-style: one rounded box per wrapped line, boxes touching.
        const pad = linePad(size);
        const radius = l.radius || Math.round(size * 0.24);
        return h(
          "div",
          outer,
          lines.map((line) =>
            h("div", { display: "flex", ...typo, whiteSpace: "pre", backgroundColor: l.background, padding: `0 ${pad}px`, borderRadius: radius }, line || " "),
          ),
        );
      }
      const inner = h(
        "div",
        {
          display: "flex",
          maxWidth: "100%",
          textAlign: l.align,
          whiteSpace: "pre-wrap",
          ...typo,
          ...(l.background ? { backgroundColor: l.background, padding: `${Math.round(size * 0.2)}px ${Math.round(size * 0.35)}px`, borderRadius: l.radius || Math.round(size * 0.24) } : {}),
        },
        l.text,
      );
      return h("div", outer, inner);
    }
    case "image": {
      const data = await resolveImage(l.src);
      if (!data) {
        issues.push({ slide: slideNo, layer: l.id, message: `image failed to load: ${l.src.slice(0, 120)}` });
        return h("div", { ...boxStyle(l), backgroundColor: "#3a3a3a", borderRadius: l.radius });
      }
      return h("div", { ...boxStyle(l), overflow: "hidden", borderRadius: l.radius }, [
        h("img", { width: l.w, height: l.h, objectFit: l.fit }, undefined, { src: data, width: l.w, height: l.h }),
      ]);
    }
    case "shape":
      return h("div", {
        ...boxStyle(l),
        backgroundColor: l.fill,
        borderRadius: l.shape === "ellipse" ? "50%" : l.radius,
        ...(l.stroke ? { border: `${l.stroke.width}px solid ${l.stroke.color}` } : {}),
      });
    case "fade":
      return h("div", {
        ...boxStyle(l),
        backgroundImage: `linear-gradient(${FADE_DIR[l.direction]}, ${rgba(l.color, l.from_opacity)}, ${rgba(l.color, l.to_opacity)})`,
      });
  }
}

async function backgroundEls(bg: Background, w: number, hgt: number, slideNo: number, issues: RenderIssue[]): Promise<El[]> {
  const full = { position: "absolute", left: 0, top: 0, width: w, height: hgt, display: "flex" };
  if (bg.type === "color") return [h("div", { ...full, backgroundColor: bg.color })];
  if (bg.type === "gradient") return [h("div", { ...full, backgroundImage: `linear-gradient(${bg.angle}deg, ${bg.from}, ${bg.to})` })];
  const data = await resolveImage(bg.src);
  const out: El[] = [h("div", { ...full, backgroundColor: "#222" })];
  if (!data) issues.push({ slide: slideNo, message: `background image failed to load: ${bg.src.slice(0, 120)}` });
  else out.push(h("img", { ...full, objectFit: bg.fit }, undefined, { src: data, width: w, height: hgt }));
  if (bg.dim > 0) out.push(h("div", { ...full, backgroundColor: `rgba(0,0,0,${bg.dim})` }));
  return out;
}

// ---------- public API ----------

export async function slideToSvg(doc: Slideshow, slide: Slide, slideNo: number, issues: RenderIssue[] = []): Promise<string> {
  const { width, height } = dims(doc.format);
  const children: El[] = await backgroundEls(slide.background, width, height, slideNo, issues);
  for (const l of slide.layers) {
    const el = await layerEl(l, slideNo, issues);
    if (el) children.push(el);
  }
  const root = h("div", { display: "flex", position: "relative", width, height, overflow: "hidden", fontFamily: "Inter" }, children);
  return satori(root as any, { width, height, fonts: satoriFonts as any, loadAdditionalAsset });
}

export function svgToPng(svg: string, width: number): Buffer {
  return new Resvg(svg, { fitTo: { mode: "width", value: width }, font: { loadSystemFonts: false } }).render().asPng();
}

const svgCache = new Map<string, string>();

/** SVG for a slide, cached by slideshow revision so the editor and agent share one render. */
export async function cachedSlideSvg(doc: Slideshow, index: number): Promise<{ svg: string; issues: RenderIssue[] }> {
  const slide = doc.slides[index];
  if (!slide) throw new Error(`slide ${index + 1} does not exist`);
  const key = `${doc.id}:${doc.format}:${index}:${hash(JSON.stringify(slide))}`;
  const issues: RenderIssue[] = [];
  const hit = svgCache.get(key);
  if (hit) return { svg: hit, issues: JSON.parse(svgCache.get(key + ":issues") ?? "[]") };
  const svg = await slideToSvg(doc, slide, index + 1, issues);
  if (svgCache.size > 500) svgCache.clear();
  svgCache.set(key, svg);
  svgCache.set(key + ":issues", JSON.stringify(issues));
  return { svg, issues };
}

function hash(s: string): string {
  let x = 5381;
  for (let i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0;
  return (x >>> 0).toString(36);
}
