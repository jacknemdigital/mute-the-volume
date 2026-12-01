import JSZip from "jszip";
import sharp from "sharp";
import { Format, Slideshow, dims } from "./model.js";
import { newId } from "./ids.js";
import { editSlideshow, getSlideshow, saveSlideshow } from "./store.js";
import { getTemplate } from "./templates.js";
import { RenderIssue, cachedSlideSvg, svgToPng } from "./render.js";
import { getPack, librarySrc, pickImages } from "./library.js";
import { getTextStyle, resolveTextStyle } from "./styles.js";

/**
 * text_style: "random" (default for blank decks), a style id, or "template"
 * (keep a designed template's own look; the default for non-blank templates).
 */
export function createSlideshow(opts: { format: Format; template?: string; title?: string; caption?: string; text_style?: string; ops?: unknown[]; source?: string }) {
  const tpl = getTemplate(opts.template ?? "blank");
  const styleChoice = opts.text_style ?? (tpl.id === "blank" ? "random" : "template");
  const now = new Date().toISOString();
  const doc: Slideshow = {
    id: newId("ss"),
    title: opts.title ?? (tpl.id === "blank" ? "Untitled slideshow" : tpl.name),
    format: opts.format,
    caption: opts.caption ?? "",
    ...(styleChoice !== "template" ? { text_style: resolveTextStyle(styleChoice) } : {}),
    revision: 0,
    created_at: now,
    updated_at: now,
    slides: [],
  };
  saveSlideshow(doc, opts.source);
  const tplOps = tpl.build(opts.format).map((s) => ({ op: "add_slide", background: s.background, layers: s.layers }));
  return editSlideshow(doc.id, [...tplOps, ...(opts.ops ?? [])], { source: opts.source });
}

export async function renderSlides(id: string, slideNumbers: number[] | undefined, width: number) {
  const doc = getSlideshow(id);
  const nums = slideNumbers?.length ? slideNumbers : doc.slides.slice(0, 6).map((_, i) => i + 1);
  const issues: RenderIssue[] = [];
  const images: { slide: number; png: Buffer }[] = [];
  for (const n of nums) {
    const r = await cachedSlideSvg(doc, n - 1);
    issues.push(...r.issues);
    images.push({ slide: n, png: svgToPng(r.svg, width) });
  }
  return { doc, images, issues };
}

export async function exportZip(id: string): Promise<{ zip: Buffer; doc: Slideshow }> {
  const doc = getSlideshow(id);
  const zip = new JSZip();
  const { width } = dims(doc.format);
  for (let i = 0; i < doc.slides.length; i++) {
    const { svg } = await cachedSlideSvg(doc, i);
    // JPEG: what TikTok/Instagram store anyway, ~5x smaller than PNG, quick to AirDrop or upload from a phone.
    zip.file(`Slide ${i + 1}.jpg`, await sharp(svgToPng(svg, width)).jpeg({ quality: 92, mozjpeg: true }).toBuffer());
  }
  return { zip: await zip.generateAsync({ type: "nodebuffer" }), doc };
}

/** A compact view for agents working on large decks. */
export function summarize(doc: Slideshow) {
  return {
    id: doc.id,
    title: doc.title,
    format: doc.format,
    revision: doc.revision,
    slides: doc.slides.map((s, i) => ({
      n: i + 1,
      id: s.id,
      background: s.background.type,
      layers: s.layers.map((l) => ({
        id: l.id,
        type: l.type,
        name: l.name,
        box: [l.x, l.y, l.w, l.h],
        ...(l.type === "text" ? { text: l.text.slice(0, 60) } : {}),
      })),
    })),
  };
}

/** Give slides photo backgrounds from a pack, no repeats until the pack runs out. */
export function applyPack(id: string, packName: string, opts: { slides?: number[]; dim?: number; source?: string } = {}) {
  const doc = getSlideshow(id);
  const pack = getPack(packName);
  const targets = opts.slides?.length ? opts.slides : doc.slides.map((_, i) => i + 1);
  const picks = pickImages(pack, targets.length);
  const ops = targets.map((n, i) => {
    const slide = doc.slides[n - 1];
    if (!slide) throw new Error(`slide ${n} does not exist`);
    return { op: "set_slide_background", slide_id: slide.id, background: { type: "image", src: librarySrc(pack.slug, picks[i].file), dim: opts.dim ?? getTextStyle(doc.text_style)?.dim ?? 0.3 } };
  });
  return editSlideshow(id, ops, { source: opts.source });
}

/** Apply a text style ("random" picks a different one) to the deck and every text layer in it. */
export function setTextStyle(id: string, choice = "random", opts: { source?: string } = {}) {
  const doc = getSlideshow(id);
  const styleId = resolveTextStyle(choice, doc.text_style);
  const style = getTextStyle(styleId)!;
  const oldScale = getTextStyle(doc.text_style)?.size_scale ?? 1;
  const ops = doc.slides.flatMap((s) =>
    s.layers
      .filter((l) => l.type === "text")
      .map((l) => ({ op: "update_layer", slide_id: s.id, layer_id: l.id, patch: { ...style.fields, size: Math.round(((l as any).size / oldScale) * style.size_scale) } })),
  );
  // keep photo backgrounds readable under the new style
  for (const s of doc.slides)
    if (s.background.type === "image") ops.push({ op: "set_slide_background", slide_id: s.id, background: { ...s.background, dim: style.dim } } as any);
  const chunks: unknown[][] = [];
  for (let i = 0; i < ops.length; i += 200) chunks.push(ops.slice(i, i + 200));
  let r = editSlideshow(id, chunks[0] ?? [], { text_style: styleId, source: opts.source });
  for (const c of chunks.slice(1)) r = editSlideshow(id, c, { source: opts.source });
  return { ...r, style };
}
