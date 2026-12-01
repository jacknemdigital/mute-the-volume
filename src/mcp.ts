import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EDITOR_GUIDE } from "./guide.js";
import { TEMPLATES } from "./templates.js";
import { DATA_DIR, deleteSlideshow, editSlideshow, getSlideshow, listSlideshows } from "./store.js";
import { createSlideshow, exportZip, renderSlides, summarize } from "./service.js";
import { Slideshow, dims } from "./model.js";
import { searchImages, thumbnails } from "./images.js";
import { addSearchResults, createPack, getPack, importFolder, importPinterest, librarySrc, listPacks, packThumb, removeImage } from "./library.js";
import { applyPack, setTextStyle } from "./service.js";
import { TEXT_STYLES } from "./styles.js";

export const PUBLIC_URL = () => process.env.OPENCAROUSEL_URL ?? `http://localhost:${process.env.PORT ?? 3333}`;

const json = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: (e as Error).message }] });
const editorLink = (id: string) => `${PUBLIC_URL()}/#/s/${id}`;

const OpSchema = z
  .object({
    op: z.enum([
      "add_slide",
      "duplicate_slide",
      "delete_slide",
      "move_slide",
      "set_slide_background",
      "set_slide_layers",
      "add_layer",
      "update_layer",
      "duplicate_layer",
      "delete_layer",
      "move_layer",
    ]),
  })
  .passthrough()
  .describe('One edit; shape depends on `op` (see get_editor_guide). e.g. {"op":"update_layer","slide_id":"sld_..","layer_id":"txt_..","patch":{"text":"Hi"}}');

function shapeResult(doc: Slideshow, touched: Set<string>, returns: string) {
  const mode = returns === "auto" ? (doc.slides.length > 8 ? "changed" : "full") : returns;
  if (mode === "ids") return { id: doc.id, revision: doc.revision, slide_ids: doc.slides.map((s) => s.id) };
  if (mode === "changed") return { ...doc, slides: doc.slides.filter((s) => touched.has(s.id)) };
  return doc;
}

export function buildMcpServer(source = "agent"): McpServer {
  const server = new McpServer(
    { name: "opencarousel", version: "0.1.0" },
    {
      instructions:
        "OpenCarousel builds TikTok slideshows and Instagram carousels. Call get_editor_guide once before your first edit. Build with create_slideshow + edit_slideshow; the user watches changes land live in their editor. Always render_slideshow to check your work, then export_slideshow and give the user the download link (a zip of JPEGs ready to post) plus a caption with hashtags.",
    },
  );

  server.registerTool("get_editor_guide", { description: "The manual: canvas sizes, every layer field, fonts, ops, and what a good slideshow looks like. Read once before your first edit." }, async () => ({
    content: [{ type: "text", text: EDITOR_GUIDE }],
  }));

  server.registerTool("list_templates", { description: "Starter templates with id, name and description." }, async () =>
    json(TEMPLATES.map((t) => ({ id: t.id, name: t.name, description: t.description, slides: t.build("tiktok").length }))),
  );

  server.registerTool(
    "list_slideshows",
    { description: "Slideshows, newest first.", inputSchema: { limit: z.number().int().min(1).max(200).default(50) } },
    async ({ limit }) =>
      json(listSlideshows().slice(0, limit).map((s) => ({ id: s.id, title: s.title, format: s.format, slides: s.slides.length, updated_at: s.updated_at, link: editorLink(s.id) }))),
  );

  server.registerTool(
    "create_slideshow",
    {
      description: `Start a new slideshow from a template and get its document back. The user sees it appear in their editor. Templates: ${TEMPLATES.map((t) => t.id).join(", ")}.`,
      inputSchema: {
        format: z.enum(["tiktok", "instagram"]).describe("tiktok = 1080x1920 (9:16); instagram = 1080x1350 (4:5)"),
        template: z.string().default("blank"),
        text_style: z.string().optional().describe(`Deck-wide text look every text layer inherits. Default "random" for blank decks; designed templates keep their own look unless you pass one. Options: random, ${TEXT_STYLES.map((s) => s.id).join(", ")}`),
        title: z.string().optional(),
        caption: z.string().max(4000).optional(),
        ops: z.array(OpSchema).max(40).optional().describe("Edits to apply immediately, same as edit_slideshow."),
      },
    },
    async (args) => {
      try {
        const r = createSlideshow({ ...args, source });
        return json({ link: editorLink(r.doc.id), created: r.created, warnings: r.warnings, slideshow: args.ops?.length ? shapeResult(r.doc, r.touched, "ids") : r.doc });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "get_slideshow",
    {
      description: "The document. Read it before editing so you address real ids. view=summary gives each slide's layers in brief.",
      inputSchema: { id: z.string(), view: z.enum(["full", "summary", "ids"]).default("full") },
    },
    async ({ id, view }) => {
      try {
        const doc = getSlideshow(id);
        if (view === "summary") return json(summarize(doc));
        if (view === "ids") return json({ id, revision: doc.revision, slide_ids: doc.slides.map((s) => s.id) });
        return json(doc);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "edit_slideshow",
    {
      description:
        "Apply up to 40 ops atomically (all apply or none; a failure names the op). The user's open editor updates live, so edit a slide at a time. Returns new ids in `created`.",
      inputSchema: {
        id: z.string(),
        ops: z.array(OpSchema).max(40).default([]),
        title: z.string().optional(),
        caption: z.string().max(4000).optional(),
        base_revision: z.number().int().optional().describe("Reject the edit if the doc has moved past this revision."),
        returns: z.enum(["auto", "changed", "full", "ids"]).default("auto"),
      },
    },
    async ({ id, ops, title, caption, base_revision, returns }) => {
      try {
        const r = editSlideshow(id, ops, { title, caption, base_revision, source });
        return json({ ops_applied: ops.length, created: r.created, warnings: r.warnings, slideshow: shapeResult(r.doc, r.touched, returns) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "render_slideshow",
    {
      description:
        "Render slides to PNG and look at them — exactly what the editor shows. Reports images that failed to load, characters no font can draw, substituted fonts, and text that auto_fit shrank or that overflows. Up to 6 slides per call.",
      inputSchema: {
        id: z.string(),
        slides: z.array(z.number().int().min(1)).max(6).optional().describe("1-based slide numbers; default first 6"),
        detail: z.enum(["preview", "full"]).default("preview"),
      },
    },
    async ({ id, slides, detail }) => {
      try {
        const { doc, images, issues } = await renderSlides(id, slides, detail === "full" ? 1080 : 540);
        return {
          content: [
            { type: "text" as const, text: JSON.stringify({ link: editorLink(id), slides_total: doc.slides.length, issues }, null, 2) },
            ...images.flatMap((img) => [
              { type: "text" as const, text: `Slide ${img.slide}` },
              { type: "image" as const, data: img.png.toString("base64"), mimeType: "image/png" },
            ]),
          ],
        };
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "export_slideshow",
    { description: "The finish line: a zip of every slide as a full-size JPEG (1080 wide, Slide 1.jpg, Slide 2.jpg…) saved on disk, plus a download link. Render and check the slides first, then give the user the download link and the caption so they can post.", inputSchema: { id: z.string() } },
    async ({ id }) => {
      try {
        const { zip, doc } = await exportZip(id);
        const dir = join(DATA_DIR, "exports");
        mkdirSync(dir, { recursive: true });
        const path = join(dir, `${doc.id}-r${doc.revision}.zip`);
        writeFileSync(path, zip);
        return json({ path, download: `${PUBLIC_URL()}/api/slideshows/${id}/export.zip`, slides: doc.slides.length, size: dims(doc.format) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "search_images",
    {
      description:
        "Search images across the whole web (Pinterest included), no key needed; keyed providers and Openverse are fallbacks. For the TikTok look, add words like \"aesthetic\" to the query. Returns numbered previews to look at plus each image's url: use it as an image layer's src or an image background ({type:\"image\", src, dim}). Search with concrete visual words (\"woman running on beach at sunrise\"), not abstract topics. Default orientation portrait suits full-bleed TikTok backgrounds.",
      inputSchema: {
        query: z.string().min(1),
        count: z.number().int().min(1).max(12).default(6),
        orientation: z.enum(["portrait", "landscape", "square", "any"]).default("portrait"),
        previews: z.boolean().default(true),
      },
    },
    async ({ query, count, orientation, previews }) => {
      try {
        const { results, errors } = await searchImages(query, count, orientation);
        if (!results.length) return fail(new Error(`no images for "${query}"${errors.length ? ` (${errors.join("; ")})` : ""}. Try simpler, more visual words.`));
        const thumbs = previews ? await thumbnails(results) : [];
        return {
          content: [
            { type: "text" as const, text: JSON.stringify({ results: results.map((r, i) => ({ n: i + 1, ...r })), errors }, null, 2) },
            ...results.flatMap((_, i) =>
              thumbs[i] ? [{ type: "text" as const, text: `#${i + 1}` }, { type: "image" as const, data: thumbs[i]!.toString("base64"), mimeType: "image/jpeg" }] : [],
            ),
          ],
        };
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "set_text_style",
    {
      description: `Restyle every text layer in a deck with one look. "random" picks a different one (use it when the user wants to try another look). Options: ${TEXT_STYLES.map((s) => `${s.id} (${s.name})`).join(", ")}`,
      inputSchema: { id: z.string(), style: z.string().default("random") },
    },
    async ({ id, style }) => {
      try {
        const r = setTextStyle(id, style, { source });
        return json({ text_style: r.style.id, name: r.style.name, revision: r.doc.revision, link: editorLink(id) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---------- image library (packs) ----------

  server.registerTool(
    "list_packs",
    {
      description:
        "The image library: packs of photos that share one aesthetic (cozy indoor, dark & moody, gym…). Prefer a pack over web search for backgrounds: one pack per slideshow keeps every slide looking like the same post. Shows a cover of each pack.",
      inputSchema: { previews: z.boolean().default(true) },
    },
    async ({ previews }) => {
      const packs = listPacks();
      if (!packs.length) return json({ packs: [], hint: "No packs yet. create_pack then add_to_pack (search, folder or urls), or run `npm run seed` for starter packs." });
      const content: any[] = [{ type: "text", text: JSON.stringify(packs.map((p) => ({ pack: p.slug, name: p.name, description: p.description, images: p.images.length })), null, 2) }];
      if (previews)
        for (const p of packs) {
          const t = p.images[0] && (await packThumb(p.slug, p.images[0].file, 160));
          if (t) content.push({ type: "text", text: p.slug }, { type: "image", data: t.toString("base64"), mimeType: "image/jpeg" });
        }
      return { content };
    },
  );

  server.registerTool(
    "get_pack",
    {
      description: "Look at a pack's images (numbered previews) and get each one's src to use as a background ({type:\"image\", src, dim}) or image layer. Choose images that fit each slide's words.",
      inputSchema: { pack: z.string(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(16).default(12), previews: z.boolean().default(true) },
    },
    async ({ pack, offset, limit, previews }) => {
      try {
        const p = getPack(pack);
        const page = p.images.slice(offset, offset + limit);
        const content: any[] = [
          {
            type: "text",
            text: JSON.stringify({ pack: p.slug, total: p.images.length, offset, images: page.map((i, k) => ({ n: offset + k + 1, src: librarySrc(p.slug, i.file), w: i.width, h: i.height, tags: i.tags })) }, null, 2),
          },
        ];
        if (previews)
          for (const [k, i] of page.entries()) {
            const t = await packThumb(p.slug, i.file);
            if (t) content.push({ type: "text", text: `#${offset + k + 1}` }, { type: "image", data: t.toString("base64"), mimeType: "image/jpeg" });
          }
        return { content };
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "create_pack",
    { description: "Create an empty image pack named for its aesthetic (e.g. \"Cozy Indoor\").", inputSchema: { name: z.string().min(1), description: z.string().default("") } },
    async ({ name, description }) => json(createPack(name, description)),
  );

  server.registerTool(
    "add_to_pack",
    {
      description:
        "Fill a pack (created if missing). Sources: `search` (image search, saved into the pack), `folder` (absolute path of images on this computer), `urls`, or `pinterest` (needs APIFY_TOKEN).",
      inputSchema: {
        pack: z.string(),
        search: z.object({ query: z.string(), count: z.number().int().min(1).max(30).default(10), orientation: z.enum(["portrait", "landscape", "square", "any"]).default("portrait") }).optional(),
        folder: z.string().optional(),
        urls: z.array(z.string().url()).max(30).optional(),
        pinterest: z.object({ query: z.string(), limit: z.number().int().min(10).max(100).default(30) }).optional(),
      },
    },
    async ({ pack, search, folder, urls, pinterest }) => {
      try {
        const p = createPack(pack);
        const out: Record<string, unknown> = { pack: p.slug };
        if (search) {
          const { results, errors } = await searchImages(search.query, search.count, search.orientation);
          out.search = { found: results.length, added: await addSearchResults(p.slug, results, search.query), errors };
        }
        if (folder) out.folder = await importFolder(p.slug, folder);
        if (urls?.length) out.urls = { added: await addSearchResults(p.slug, urls.map((u) => ({ url: u, source: "url" }) as any)) };
        if (pinterest) out.pinterest = await importPinterest(p.slug, pinterest.query, pinterest.limit);
        out.total = getPack(p.slug).images.length;
        return json(out);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "apply_pack",
    {
      description: "Fast path: give slides photo backgrounds from a pack (random, no repeats). For better results, look with get_pack and set backgrounds per slide yourself. Then render to check text is readable.",
      inputSchema: { id: z.string(), pack: z.string(), slides: z.array(z.number().int().min(1)).optional().describe("1-based; default all"), dim: z.number().min(0).max(1).optional().describe("default: what the deck's text style needs") },
    },
    async ({ id, pack, slides, dim }) => {
      try {
        const r = applyPack(id, pack, { slides, dim, source });
        return json({ applied: r.touched.size, revision: r.doc.revision, link: editorLink(id) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "remove_from_pack",
    { description: "Delete one image from a pack (src from get_pack).", inputSchema: { src: z.string() } },
    async ({ src }) => {
      const m = /^library:\/\/([a-z0-9-]+)\/([\w.-]+)$/.exec(src);
      if (!m) return fail(new Error("src must look like library://pack/file.jpg"));
      try {
        removeImage(m[1], m[2]);
        return json({ removed: src });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool("delete_slideshow", { description: "Permanently delete a slideshow.", inputSchema: { id: z.string() } }, async ({ id }) => {
    try {
      getSlideshow(id);
      deleteSlideshow(id);
      return json({ deleted: id });
    } catch (e) {
      return fail(e);
    }
  });

  return server;
}
