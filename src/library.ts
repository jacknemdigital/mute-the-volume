import sharp from "sharp";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from "node:fs";
import { join, extname, basename, isAbsolute } from "node:path";
import { customAlphabet } from "nanoid";
import { DATA_DIR } from "./store.js";
import { ImageResult, proxiedImageUrl } from "./images.js";

/**
 * Image library: "packs" of photos that share an aesthetic (cozy indoor,
 * dark & moody, gym mirror selfies…). A consistent pack is what makes a
 * slideshow look like one post instead of a stock-photo collage.
 *
 * Layout: data/library/<pack-slug>/<file>.jpg + data/library/packs.json
 * Slides reference images as  library://<pack-slug>/<file>
 */
export const LIBRARY_DIR = join(DATA_DIR, "library");
const INDEX = join(LIBRARY_DIR, "packs.json");
mkdirSync(LIBRARY_DIR, { recursive: true });

const shortId = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 8);

export interface PackImage {
  file: string;
  width: number;
  height: number;
  source: string; // upload | folder | pexels | unsplash | openverse | pinterest | url
  author?: string;
  license?: string;
  page?: string;
  tags?: string;
  added_at: string;
}
export interface Pack {
  slug: string;
  name: string;
  description: string;
  images: PackImage[];
}

export const librarySrc = (slug: string, file: string) => `library://${slug}/${file}`;

export function libraryPath(src: string): string | null {
  const m = /^library:\/\/([a-z0-9-]+)\/([\w.-]+)$/.exec(src);
  return m ? join(LIBRARY_DIR, m[1], m[2]) : null;
}

function readIndex(): Pack[] {
  try {
    return JSON.parse(readFileSync(INDEX, "utf8")).packs ?? [];
  } catch {
    return [];
  }
}
function writeIndex(packs: Pack[]) {
  writeFileSync(INDEX, JSON.stringify({ packs }, null, 2));
}

export const slugify = (s: string) =>
  s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || `pack-${shortId()}`;

/** Packs with images whose files still exist. */
export function listPacks(): Pack[] {
  return readIndex().map((p) => ({ ...p, images: p.images.filter((i) => existsSync(join(LIBRARY_DIR, p.slug, i.file))) }));
}

export function getPack(slugOrName: string): Pack {
  const key = slugify(slugOrName);
  const p = listPacks().find((p) => p.slug === key || p.slug === slugOrName || p.name.toLowerCase() === slugOrName.toLowerCase());
  if (!p) throw new Error(`no pack "${slugOrName}". Packs: ${listPacks().map((p) => p.slug).join(", ") || "(none yet: create_pack)"}`);
  return p;
}

export function createPack(name: string, description = ""): Pack {
  const packs = readIndex();
  const slug = slugify(name);
  const existing = packs.find((p) => p.slug === slug);
  if (existing) return existing;
  const pack: Pack = { slug, name, description, images: [] };
  packs.push(pack);
  mkdirSync(join(LIBRARY_DIR, slug), { recursive: true });
  writeIndex(packs);
  return pack;
}

export function deletePack(slug: string) {
  const packs = readIndex().filter((p) => p.slug !== slug);
  rmSync(join(LIBRARY_DIR, slug), { recursive: true, force: true });
  writeIndex(packs);
}

export function removeImage(slug: string, file: string) {
  const packs = readIndex();
  const p = packs.find((p) => p.slug === slug);
  if (!p) throw new Error(`no pack ${slug}`);
  p.images = p.images.filter((i) => i.file !== file);
  rmSync(join(LIBRARY_DIR, slug, basename(file)), { force: true });
  writeIndex(packs);
}

/** Store an image in a pack, normalized to a <=2160px JPEG. Skips tiny/broken files and exact duplicates. */
export async function addImage(slug: string, buf: Buffer, meta: Omit<PackImage, "file" | "width" | "height" | "added_at">): Promise<PackImage | null> {
  if (buf.length < 2048) return null;
  let out: Buffer, info: { width: number; height: number };
  try {
    ({ data: out, info } = await sharp(buf, { failOn: "none" })
      .rotate()
      .resize({ width: 2160, height: 2160, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#000" })
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer({ resolveWithObject: true }));
  } catch {
    return null;
  }
  if (info.width < 300 || info.height < 300) return null;
  const packs = readIndex();
  const p = packs.find((p) => p.slug === slug);
  if (!p) throw new Error(`no pack ${slug}`);
  const dir = join(LIBRARY_DIR, slug);
  mkdirSync(dir, { recursive: true });
  // de-dupe by content size+dims (cheap and good enough for re-imports)
  if (p.images.some((i) => i.width === info.width && i.height === info.height && existsSync(join(dir, i.file)) && statSync(join(dir, i.file)).size === out.length)) return null;
  const img: PackImage = { ...meta, file: `${shortId()}.jpg`, width: info.width, height: info.height, added_at: new Date().toISOString() };
  writeFileSync(join(dir, img.file), out);
  p.images.push(img);
  writeIndex(packs);
  return img;
}

const BROWSER_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

export async function addFromUrl(slug: string, url: string, meta: Partial<PackImage> = {}, headers: Record<string, string> = {}) {
  const get = async (u: string) => {
    const res = await fetch(u, { headers: { "user-agent": BROWSER_UA, ...headers }, signal: AbortSignal.timeout(20_000) });
    return res.ok && !(res.headers.get("content-type") ?? "").startsWith("text/") ? Buffer.from(await res.arrayBuffer()) : null;
  };
  const buf = (await get(url).catch(() => null)) ?? (await get(proxiedImageUrl(url)).catch(() => null));
  return buf ? addImage(slug, buf, { source: "url", ...meta } as any) : null;
}

export async function addSearchResults(slug: string, results: ImageResult[], tags?: string) {
  let added = 0;
  for (const r of results) {
    try {
      if (await addFromUrl(slug, r.url, { source: r.source, author: r.author, license: r.license, page: r.page, tags })) added++;
    } catch {
      /* skip */
    }
  }
  return added;
}

export async function importFolder(slug: string, folder: string) {
  if (!isAbsolute(folder) || !existsSync(folder)) throw new Error(`folder not found: ${folder} (use an absolute path)`);
  let added = 0,
    skipped = 0;
  for (const f of readdirSync(folder)) {
    if (!/\.(jpe?g|png|webp|avif|heic|tiff?)$/i.test(f)) continue;
    const r = await addImage(slug, readFileSync(join(folder, f)), { source: "folder", tags: basename(f, extname(f)) }).catch(() => null);
    r ? added++ : skipped++;
  }
  return { added, skipped };
}

/**
 * Optional Pinterest import through the user's own Apify account. Scraping
 * Pinterest is against its terms; this is opt-in, bring-your-own-token, and
 * the user is responsible for how they use the images.
 */
export async function importPinterest(slug: string, query: string, limit = 30) {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw new Error("Set APIFY_TOKEN to import from Pinterest.");
  const actor = (process.env.APIFY_PINTEREST_ACTOR ?? "fatihtahta/pinterest-scraper-search").replace("/", "~");
  const res = await fetch(`https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ queries: [query], limit: Math.max(10, Math.min(limit, 200)) }),
    signal: AbortSignal.timeout(300_000),
  });
  if (!res.ok) throw new Error(`Apify ${res.status}: ${(await res.text()).slice(0, 200)}`);
  // Actor output shapes vary, so collect every pinimg URL and keep the largest variant of each.
  const blob = JSON.stringify(await res.json());
  const urls = [...new Set((blob.match(/https:\/\/i\.pinimg\.com\/[^"\\\s]+\.(?:jpe?g|png|webp)/gi) ?? []))];
  const rank = (u: string) => (u.includes("/originals/") ? 3 : /\/(736|1200)x\//.test(u) ? 2 : 1);
  const best = new Map<string, string>();
  for (const u of urls) {
    const name = u.split("/").pop()!;
    if (!best.has(name) || rank(u) > rank(best.get(name)!)) best.set(name, u);
  }
  let added = 0;
  for (const u of [...best.values()].slice(0, limit)) {
    if (await addFromUrl(slug, u, { source: "pinterest", tags: query }, { referer: "https://www.pinterest.com/" }).catch(() => null)) added++;
  }
  return { found: best.size, added };
}

/** Pick n images from a pack for a deck: no repeats until the pack runs out. */
export function pickImages(pack: Pack, n: number, orientation: "portrait" | "any" = "portrait"): PackImage[] {
  let pool = pack.images;
  if (orientation === "portrait") {
    const tall = pool.filter((i) => i.height >= i.width);
    if (tall.length >= Math.min(n, 3)) pool = tall;
  }
  if (!pool.length) throw new Error(`pack ${pack.slug} has no images`);
  const shuffled = [...pool].sort(() => Math.random() - 0.5);
  return Array.from({ length: n }, (_, i) => shuffled[i % shuffled.length]);
}

export async function packThumb(slug: string, file: string, width = 200): Promise<Buffer | null> {
  const path = join(LIBRARY_DIR, slug, basename(file));
  if (!existsSync(path)) return null;
  return sharp(path).resize({ width }).jpeg({ quality: 70 }).toBuffer();
}
