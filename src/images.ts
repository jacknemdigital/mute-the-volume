import sharp from "sharp";

/**
 * Image search across providers, tried in order until there are enough results:
 *   web:   no key: DuckDuckGo images (the default; the whole web incl. Pinterest)
 *   keyed: SERPER_API_KEY (Google Images), BRAVE_API_KEY, GOOGLE_CSE_KEY + GOOGLE_CSE_ID
 *          (the whole web incl. Pinterest: the TikTok slideshow look)
 *   stock: PEXELS_API_KEY, UNSPLASH_ACCESS_KEY
 *   free:  Openverse (no key, Creative Commons photos, lower quality)
 * Override the order with IMAGE_SOURCES, e.g. "pexels,web,openverse".
 */
export interface ImageResult {
  url: string; // full-size image to use as src
  thumb: string;
  width: number;
  height: number;
  author: string;
  license: string;
  source: string; // provider
  page: string; // attribution page
}

export type Orientation = "portrait" | "landscape" | "square" | "any";
const UA = { "user-agent": "mute-the-volume (+https://github.com/)" };

async function getJson(url: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
  return res.json() as Promise<any>;
}

export const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/**
 * Keyless web image search through DuckDuckGo. Unofficial: it needs a per-query
 * token scraped from the search page, and can rate-limit (HTTP 403/429) if hit
 * too fast, so callers fall through to the next provider on any error.
 */
let lastWebSearch = 0;
const webCache = new Map<string, ImageResult[]>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function webOnce(q: string, o: Orientation): Promise<ImageResult[]> {
  const wait = lastWebSearch + 3500 - Date.now(); // space searches out; DDG blocks bursts for minutes
  if (wait > 0) await sleep(wait);
  lastWebSearch = Date.now();
  const headers = { "user-agent": BROWSER_UA, "accept-language": "en-US,en;q=0.9" };
  const page = await fetch(`https://duckduckgo.com/?${new URLSearchParams({ q, iax: "images", ia: "images" })}`, {
    headers,
    signal: AbortSignal.timeout(12_000),
  });
  if (!page.ok) throw Object.assign(new Error(`duckduckgo ${page.status}`), { status: page.status });
  const vqd = /vqd=["']?([\d-]+)["']?/.exec(await page.text())?.[1];
  if (!vqd) throw new Error("duckduckgo: no search token (layout changed or blocked)");
  const layout = { portrait: "layout:Tall", landscape: "layout:Wide", square: "layout:Square", any: "" }[o];
  // f = time,size,color,type,layout,license
  const p = new URLSearchParams({ l: "us-en", o: "json", q, vqd, f: `,size:Large,,type:photo,${layout},`, p: "1" });
  const res = await fetch(`https://duckduckgo.com/i.js?${p}`, {
    headers: { ...headers, referer: "https://duckduckgo.com/", accept: "application/json, text/javascript, */*; q=0.01" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw Object.assign(new Error(`duckduckgo images ${res.status}`), { status: res.status });
  const data: any = await res.json();
  // After bursts DDG answers 202 with a bot-check instead of results. Don't retry: it lasts a while.
  if (data?.challenge || res.status === 202)
    throw Object.assign(new Error("duckduckgo is showing a bot check after too many searches; using fallback sources for now (it clears on its own)"), { status: 202 });
  return (data.results ?? []).map((x: any) => ({
    url: x.image,
    thumb: x.thumbnail ?? x.image,
    width: x.width ?? 0,
    height: x.height ?? 0,
    author: x.source ?? "",
    license: "unknown (web)",
    source: "web",
    page: x.url ?? "",
  }));
}

async function web(q: string, n: number, o: Orientation): Promise<ImageResult[]> {
  const key = `${o}:${q.toLowerCase().trim()}`;
  const hit = webCache.get(key);
  if (hit) return hit.slice(0, Math.max(n * 3, 30));
  let lastErr: unknown;
  // rate-limited (403/429): back off and retry with a fresh token
  for (const backoff of [0, 5_000, 15_000]) {
    if (backoff) await sleep(backoff);
    try {
      const results = await webOnce(q, o);
      if (webCache.size > 300) webCache.clear();
      webCache.set(key, results);
      return results.slice(0, Math.max(n * 3, 30));
    } catch (e: any) {
      lastErr = e;
      if (e?.status !== 403 && e?.status !== 429) break;
    }
  }
  throw lastErr;
}

/** Many sites block hotlinking; DuckDuckGo's image proxy fetches them for us. */
export const proxiedImageUrl = (url: string) => `https://external-content.duckduckgo.com/iu/?u=${encodeURIComponent(url)}&f=1&nofb=1`;

async function serper(q: string, n: number, o: Orientation): Promise<ImageResult[]> {
  const key = process.env.SERPER_API_KEY;
  if (!key) return [];
  const res = await fetch("https://google.serper.dev/images", {
    method: "POST",
    headers: { ...UA, "x-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ q, num: Math.min(Math.max(n * 3, 10), 100) }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`serper ${res.status}`);
  const data: any = await res.json();
  return (data.images ?? []).map((x: any) => ({
    url: x.imageUrl,
    thumb: x.thumbnailUrl ?? x.imageUrl,
    width: x.imageWidth ?? 0,
    height: x.imageHeight ?? 0,
    author: x.source ?? "",
    license: "unknown (web)",
    source: "serper",
    page: x.link ?? "",
  }));
}

async function brave(q: string, n: number): Promise<ImageResult[]> {
  const key = process.env.BRAVE_API_KEY;
  if (!key) return [];
  const p = new URLSearchParams({ q, count: String(Math.min(Math.max(n * 3, 10), 100)), safesearch: "strict" });
  const data = await getJson(`https://api.search.brave.com/res/v1/images/search?${p}`, { "x-subscription-token": key, accept: "application/json" });
  return (data.results ?? []).map((x: any) => ({
    url: x.properties?.url ?? x.thumbnail?.src,
    thumb: x.thumbnail?.src ?? x.properties?.url,
    width: x.properties?.width ?? 0,
    height: x.properties?.height ?? 0,
    author: x.source ?? "",
    license: "unknown (web)",
    source: "brave",
    page: x.url ?? "",
  }));
}

async function googleCse(q: string, n: number): Promise<ImageResult[]> {
  const key = process.env.GOOGLE_CSE_KEY, cx = process.env.GOOGLE_CSE_ID;
  if (!key || !cx) return [];
  const p = new URLSearchParams({ key, cx, q, searchType: "image", num: "10", imgSize: "large", safe: "active" });
  const data = await getJson(`https://www.googleapis.com/customsearch/v1?${p}`);
  return (data.items ?? []).map((x: any) => ({
    url: x.link,
    thumb: x.image?.thumbnailLink ?? x.link,
    width: x.image?.width ?? 0,
    height: x.image?.height ?? 0,
    author: x.displayLink ?? "",
    license: "unknown (web)",
    source: "google",
    page: x.image?.contextLink ?? "",
  }));
}

async function pexels(q: string, n: number, o: Orientation): Promise<ImageResult[]> {
  const key = process.env.PEXELS_API_KEY;
  if (!key) return [];
  const p = new URLSearchParams({ query: q, per_page: String(n), ...(o !== "any" ? { orientation: o } : {}) });
  const data = await getJson(`https://api.pexels.com/v1/search?${p}`, { authorization: key });
  return data.photos.map((x: any) => ({
    url: `${x.src.original}?auto=compress&cs=tinysrgb&w=2160`,
    thumb: x.src.medium,
    width: x.width,
    height: x.height,
    author: x.photographer,
    license: "Pexels License",
    source: "pexels",
    page: x.url,
  }));
}

async function unsplash(q: string, n: number, o: Orientation): Promise<ImageResult[]> {
  const key = process.env.UNSPLASH_ACCESS_KEY;
  if (!key) return [];
  const orient = o === "square" ? "squarish" : o;
  const p = new URLSearchParams({ query: q, per_page: String(n), ...(o !== "any" ? { orientation: orient } : {}) });
  const data = await getJson(`https://api.unsplash.com/search/photos?${p}`, { authorization: `Client-ID ${key}` });
  return data.results.map((x: any) => ({
    url: `${x.urls.raw}&w=2160&q=85&fm=jpg`,
    thumb: x.urls.small,
    width: x.width,
    height: x.height,
    author: x.user?.name ?? "",
    license: "Unsplash License",
    source: "unsplash",
    page: x.links.html,
  }));
}

async function openverse(q: string, n: number, o: Orientation): Promise<ImageResult[]> {
  const aspect = { portrait: "tall", landscape: "wide", square: "square", any: "" }[o];
  // Openverse's filters are strict; loosen them step by step until there are enough results.
  // It also matches every word, so finally retry with the first two words.
  const short = q.split(/\s+/).slice(0, 2).join(" ");
  const attempts: Record<string, string>[] = [
    { q, size: "large", ...(aspect ? { aspect_ratio: aspect } : {}) },
    { q, ...(aspect ? { aspect_ratio: aspect } : { size: "large" }) },
    { q },
    ...(short !== q ? [{ q: short, ...(aspect ? { aspect_ratio: aspect } : {}) }, { q: short }] : []),
  ];
  const seen = new Set<string>();
  const raw: any[] = [];
  for (const extra of attempts) {
    const p = new URLSearchParams({ page_size: String(Math.min(Math.max(n * 2, 10), 20)), mature: "false", category: "photograph", ...extra });
    const data = await getJson(`https://api.openverse.org/v1/images/?${p}`);
    for (const x of data.results ?? []) {
      if (!x.url || seen.has(x.id) || /\.svg($|\?)/i.test(x.url)) continue;
      if (x.width && x.height && Math.min(x.width, x.height) < 700) continue; // too small for a 1080px slide
      seen.add(x.id);
      raw.push(x);
    }
    if (raw.length >= n) break;
  }
  return raw
    .map((x: any) => ({
      url: x.url,
      thumb: x.thumbnail ?? x.url,
      width: x.width ?? 0,
      height: x.height ?? 0,
      author: x.creator ?? "",
      license: `CC ${String(x.license).toUpperCase()} ${x.license_version ?? ""}`.trim(),
      source: "openverse",
      page: x.foreign_landing_url ?? "",
    }));
}

const DEFAULT_ORDER = "web,serper,brave,google,pexels,unsplash,openverse";

const PROVIDERS: Record<string, (q: string, n: number, o: Orientation) => Promise<ImageResult[]>> = {
  web,
  serper,
  brave,
  google: googleCse,
  pexels,
  unsplash,
  openverse,
};

export function activeImageSources(): string[] {
  const keys: Record<string, boolean> = {
    web: true,
    serper: !!process.env.SERPER_API_KEY,
    brave: !!process.env.BRAVE_API_KEY,
    google: !!(process.env.GOOGLE_CSE_KEY && process.env.GOOGLE_CSE_ID),
    pexels: !!process.env.PEXELS_API_KEY,
    unsplash: !!process.env.UNSPLASH_ACCESS_KEY,
    openverse: true,
  };
  return (process.env.IMAGE_SOURCES ?? DEFAULT_ORDER).split(",").map((s) => s.trim()).filter((s) => keys[s]);
}

export async function searchImages(query: string, count = 8, orientation: Orientation = "portrait"): Promise<{ results: ImageResult[]; errors: string[] }> {
  const errors: string[] = [];
  const results: ImageResult[] = [];
  const order = (process.env.IMAGE_SOURCES ?? DEFAULT_ORDER).split(",").map((s) => s.trim());
  for (const name of order) {
    const provider = PROVIDERS[name];
    if (!provider || results.length >= count) continue;
    try {
      const found = (await provider(query, count, orientation)).filter((r) => r.url && /^https?:/.test(r.url));
      // web results don't filter by orientation server-side: prefer tall, skip tiny
      const usable = found.filter((r) => !r.width || Math.min(r.width, r.height) >= 500);
      const ranked = orientation === "portrait" ? [...usable].sort((a, b) => Number(b.height >= b.width) - Number(a.height >= a.width)) : usable;
      results.push(...ranked);
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  return { results: results.slice(0, count), errors };
}

/** Small JPEG previews so an agent can actually look at candidates before choosing. */
export async function thumbnails(results: ImageResult[], width = 240): Promise<(Buffer | null)[]> {
  return Promise.all(
    results.map(async (r) => {
      try {
        const res = await fetch(r.thumb, { headers: { "user-agent": BROWSER_UA }, signal: AbortSignal.timeout(10_000) });
        if (!res.ok) return null;
        return await sharp(Buffer.from(await res.arrayBuffer()), { failOn: "none" }).resize({ width }).jpeg({ quality: 70 }).toBuffer();
      } catch {
        return null;
      }
    }),
  );
}
