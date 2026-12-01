import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, extname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildMcpServer, PUBLIC_URL } from "./mcp.js";
import { deleteSlideshow, editSlideshow, events, getSlideshow, listSlideshows } from "./store.js";
import { createSlideshow, exportZip } from "./service.js";
import { ASSET_DIR, cachedSlideSvg } from "./render.js";
import { TEMPLATES } from "./templates.js";
import { FORMATS } from "./model.js";
import { searchImages } from "./images.js";
import { LIBRARY_DIR, addImage, addSearchResults, createPack, deletePack, getPack, librarySrc, listPacks, removeImage } from "./library.js";
import { applyPack, setTextStyle } from "./service.js";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

async function body(req: IncomingMessage, limit = 25 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error("body too large");
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

function send(res: ServerResponse, status: number, data: unknown, type = "application/json") {
  res.writeHead(status, { "content-type": type });
  res.end(type === "application/json" ? JSON.stringify(data) : (data as any));
}

async function handleMcp(req: IncomingMessage, res: ServerResponse) {
  // Stateless: a fresh server + transport per request keeps horizontal scaling trivial.
  const server = buildMcpServer("agent");
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  const parsed = req.method === "POST" ? JSON.parse((await body(req)).toString() || "null") : undefined;
  await transport.handleRequest(req, res, parsed);
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://x");
  const p = url.pathname;
  const m = (re: RegExp) => re.exec(p);
  let r: RegExpExecArray | null;

  if (p === "/mcp") return handleMcp(req, res);

  if (p === "/api/info") return send(res, 200, { mcp_url: `${PUBLIC_URL()}/mcp`, formats: FORMATS });
  if (p === "/api/templates") return send(res, 200, TEMPLATES.map(({ id, name, description }) => ({ id, name, description })));

  if (p === "/api/slideshows" && req.method === "GET")
    return send(res, 200, listSlideshows().map((s) => ({ id: s.id, title: s.title, format: s.format, slides: s.slides.length, updated_at: s.updated_at })));
  if (p === "/api/slideshows" && req.method === "POST") {
    const input = JSON.parse((await body(req)).toString());
    return send(res, 201, createSlideshow({ ...input, source: "editor" }).doc);
  }

  if ((r = m(/^\/api\/slideshows\/(\w+)$/))) {
    if (req.method === "DELETE") {
      deleteSlideshow(r[1]);
      return send(res, 200, { ok: true });
    }
    return send(res, 200, getSlideshow(r[1]));
  }

  if ((r = m(/^\/api\/slideshows\/(\w+)\/ops$/)) && req.method === "POST") {
    const input = JSON.parse((await body(req)).toString());
    const out = editSlideshow(r[1], input.ops ?? [], { title: input.title, caption: input.caption, base_revision: input.base_revision, source: "editor" });
    return send(res, 200, { doc: out.doc, created: out.created, warnings: out.warnings });
  }

  if ((r = m(/^\/api\/slideshows\/(\w+)\/slides\/(\d+)\.svg$/))) {
    const doc = getSlideshow(r[1]);
    const { svg, issues } = await cachedSlideSvg(doc, Number(r[2]) - 1);
    res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store", "x-render-issues": encodeURIComponent(JSON.stringify(issues)) });
    return res.end(svg);
  }

  if ((r = m(/^\/api\/slideshows\/(\w+)\/export\.zip$/))) {
    const { zip, doc } = await exportZip(r[1]);
    res.writeHead(200, { "content-type": "application/zip", "content-disposition": `attachment; filename="${doc.title.replace(/[^\w -]/g, "")}.zip"` });
    return res.end(zip);
  }

  if ((r = m(/^\/api\/slideshows\/(\w+)\/events$/))) {
    const id = r[1];
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    res.write(`data: ${JSON.stringify({ revision: getSlideshow(id).revision })}\n\n`);
    const onChange = (changed: string, revision: number, src: string) => {
      if (changed === id) res.write(`data: ${JSON.stringify({ revision, source: src })}\n\n`);
    };
    const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
    events.on("change", onChange);
    req.on("close", () => {
      clearInterval(ping);
      events.off("change", onChange);
    });
    return;
  }

  // ---- image library ----
  if ((r = m(/^\/library\/([a-z0-9-]+)\/([\w.-]+)$/))) {
    const f = join(LIBRARY_DIR, r[1], r[2]);
    if (!existsSync(f)) return send(res, 404, { error: "not found" });
    res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "public, max-age=31536000, immutable" });
    return res.end(readFileSync(f));
  }
  if (p === "/api/packs" && req.method === "GET")
    return send(res, 200, listPacks().map((pk) => ({ ...pk, images: pk.images.map((i) => ({ ...i, src: librarySrc(pk.slug, i.file), url: `/library/${pk.slug}/${i.file}` })) })));
  if (p === "/api/packs" && req.method === "POST") {
    const { name, description } = JSON.parse((await body(req)).toString());
    return send(res, 201, createPack(name, description));
  }
  if ((r = m(/^\/api\/packs\/([a-z0-9-]+)$/)) && req.method === "DELETE") {
    deletePack(r[1]);
    return send(res, 200, { ok: true });
  }
  if ((r = m(/^\/api\/packs\/([a-z0-9-]+)\/upload$/)) && req.method === "POST") {
    const img = await addImage(getPack(r[1]).slug, await body(req), { source: "upload", tags: url.searchParams.get("name") ?? undefined });
    return send(res, img ? 201 : 400, img ?? { error: "not a usable image (too small, duplicate or unreadable)" });
  }
  if ((r = m(/^\/api\/packs\/([a-z0-9-]+)\/search$/)) && req.method === "POST") {
    const { query, count } = JSON.parse((await body(req)).toString());
    const { results, errors } = await searchImages(query, Math.min(Number(count) || 10, 30), "portrait");
    return send(res, 200, { added: await addSearchResults(getPack(r[1]).slug, results, query), errors });
  }
  if ((r = m(/^\/api\/packs\/([a-z0-9-]+)\/images\/([\w.-]+)$/)) && req.method === "DELETE") {
    removeImage(r[1], r[2]);
    return send(res, 200, { ok: true });
  }
  if ((r = m(/^\/api\/slideshows\/(\w+)\/text-style$/)) && req.method === "POST") {
    const { style } = JSON.parse((await body(req)).toString() || "{}");
    return send(res, 200, { doc: setTextStyle(r[1], style ?? "random", { source: "editor" }).doc });
  }
  if ((r = m(/^\/api\/slideshows\/(\w+)\/apply-pack$/)) && req.method === "POST") {
    const { pack, dim, slides } = JSON.parse((await body(req)).toString());
    // editor sends no dim: let the deck's text style decide
    return send(res, 200, { doc: applyPack(r[1], pack, { dim, slides, source: "editor" }).doc });
  }

  if (p === "/api/images/search") {
    const q = url.searchParams.get("q") ?? "";
    return send(res, 200, await searchImages(q, 12, (url.searchParams.get("orientation") as any) ?? "portrait"));
  }

  if (p === "/api/assets" && req.method === "POST") {
    const name = basename(url.searchParams.get("name") ?? "upload.png").replace(/[^\w.-]/g, "_");
    if (!/\.(png|jpe?g|gif|svg|webp|avif)$/i.test(name)) return send(res, 400, { error: "png, jpg, webp, avif, gif or svg only" });
    mkdirSync(ASSET_DIR, { recursive: true });
    const file = `${Date.now()}-${name}`;
    writeFileSync(join(ASSET_DIR, file), await body(req));
    return send(res, 201, { src: file });
  }

  // static editor
  const file = join(PUBLIC_DIR, p === "/" ? "index.html" : p.replace(/^\/+/, ""));
  if (file.startsWith(PUBLIC_DIR) && existsSync(file)) {
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    return res.end(readFileSync(file));
  }
  send(res, 404, { error: "not found" });
}

export function startHttp(port = Number(process.env.PORT ?? 3333)) {
  const server = createServer((req, res) => {
    route(req, res).catch((e) => {
      if (!res.headersSent) send(res, 400, { error: (e as Error).message });
      else res.end();
    });
  });
  server.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code === "EADDRINUSE") console.error(`[mute-the-volume] port ${port} in use; editor not started (another instance is probably serving it)`);
    else console.error(e);
  });
  server.listen(port, () => console.error(`[mute-the-volume] editor ${PUBLIC_URL()}  ·  MCP ${PUBLIC_URL()}/mcp`));
  return server;
}
