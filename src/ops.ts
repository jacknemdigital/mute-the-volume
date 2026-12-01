import { z } from "zod";
import { Background, Layer, Slide, Slideshow, dims } from "./model.js";
import { layerPrefix, newId } from "./ids.js";
import { getTextStyle, scaledSize } from "./styles.js";

/**
 * Edit operations. A batch is applied atomically: every op succeeds or the
 * document is left untouched and the failing op is reported.
 */
export const Op = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("add_slide"),
    index: z.number().int().min(0).optional(),
    background: Background.optional(),
    layers: z.array(z.record(z.string(), z.any())).optional(),
  }),
  z.object({ op: z.literal("duplicate_slide"), slide_id: z.string(), index: z.number().int().min(0).optional() }),
  z.object({ op: z.literal("delete_slide"), slide_id: z.string() }),
  z.object({ op: z.literal("move_slide"), slide_id: z.string(), index: z.number().int().min(0) }),
  z.object({ op: z.literal("set_slide_background"), slide_id: z.string(), background: Background }),
  z.object({ op: z.literal("set_slide_layers"), slide_id: z.string(), layers: z.array(z.record(z.string(), z.any())) }),
  z.object({
    op: z.literal("add_layer"),
    slide_id: z.string(),
    layer: z.record(z.string(), z.any()),
    index: z.number().int().min(0).optional(),
  }),
  z.object({
    op: z.literal("update_layer"),
    slide_id: z.string(),
    layer_id: z.string(),
    patch: z.record(z.string(), z.any()),
  }),
  z.object({ op: z.literal("duplicate_layer"), slide_id: z.string(), layer_id: z.string() }),
  z.object({ op: z.literal("delete_layer"), slide_id: z.string(), layer_id: z.string() }),
  z.object({ op: z.literal("move_layer"), slide_id: z.string(), layer_id: z.string(), index: z.number().int().min(0) }),
]);
export type Op = z.infer<typeof Op>;

export class OpError extends Error {
  constructor(public index: number, message: string) {
    super(`op ${index}: ${message}`);
  }
}

function buildLayer(input: Record<string, any>, doc: Slideshow): Layer {
  const d = dims(doc.format);
  const type = input.type;
  if (!type || !(type in layerPrefix)) throw new Error(`layer.type must be one of ${Object.keys(layerPrefix).join(", ")}`);
  const defaults =
    type === "fade"
      ? { x: 0, y: d.height / 2, w: d.width, h: d.height / 2 }
      : { x: 80, y: 200, w: d.width - 160, h: 400 };
  const deckStyle = type === "text" ? getTextStyle(doc.text_style) : undefined;
  const style = deckStyle?.fields ?? {};
  // the agent writes sizes on one scale (hook ~110, body ~66); the deck style decides how big that really is
  const size = type === "text" && deckStyle ? { size: scaledSize(typeof input.size === "number" ? input.size : 64, deckStyle) } : {};
  const parsed = Layer.safeParse({ ...defaults, ...style, ...input, ...size, id: input.id ?? newId(layerPrefix[type]) });
  if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
  return parsed.data;
}

function cloneLayers(layers: Layer[]): Layer[] {
  return layers.map((l) => ({ ...structuredClone(l), id: newId(layerPrefix[l.type]) }));
}

export interface ApplyResult {
  doc: Slideshow;
  created: string[];
  touched: Set<string>;
  warnings: string[];
}

export function applyOps(original: Slideshow, rawOps: unknown[]): ApplyResult {
  const doc: Slideshow = structuredClone(original);
  const created: string[] = [];
  const touched = new Set<string>();
  const warnings: string[] = [];

  const slideAt = (id: string) => {
    const i = doc.slides.findIndex((s) => s.id === id);
    if (i < 0) throw new Error(`no slide ${id}`);
    return { i, slide: doc.slides[i] };
  };
  const layerAt = (slide: Slide, id: string) => {
    const i = slide.layers.findIndex((l) => l.id === id);
    if (i < 0) throw new Error(`no layer ${id} on slide ${slide.id}`);
    return { i, layer: slide.layers[i] };
  };
  const clampIndex = (n: number | undefined, len: number) => (n === undefined ? len : Math.max(0, Math.min(n, len)));
  const noteTruncation = (l: Record<string, any>) => {
    if (typeof l.text === "string" && l.text.length > 2000) {
      l.text = l.text.slice(0, 2000);
      warnings.push(`text on ${l.id ?? "new layer"} was cut to 2000 characters`);
    }
  };

  rawOps.forEach((raw, index) => {
    try {
      const parsed = Op.safeParse(raw);
      if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
      const op = parsed.data;
      switch (op.op) {
        case "add_slide": {
          const slide: Slide = {
            id: newId("sld"),
            background: op.background ?? { type: "color", color: "#111111" },
            layers: [],
          };
          for (const l of op.layers ?? []) {
            noteTruncation(l);
            const layer = buildLayer(l, doc);
            slide.layers.push(layer);
            created.push(layer.id);
          }
          doc.slides.splice(clampIndex(op.index, doc.slides.length), 0, slide);
          created.push(slide.id);
          touched.add(slide.id);
          break;
        }
        case "duplicate_slide": {
          const { i, slide } = slideAt(op.slide_id);
          const copy: Slide = { id: newId("sld"), background: structuredClone(slide.background), layers: cloneLayers(slide.layers) };
          doc.slides.splice(clampIndex(op.index ?? i + 1, doc.slides.length), 0, copy);
          created.push(copy.id, ...copy.layers.map((l) => l.id));
          touched.add(copy.id);
          break;
        }
        case "delete_slide": {
          const { i } = slideAt(op.slide_id);
          if (doc.slides.length === 1) throw new Error("cannot delete the last slide");
          doc.slides.splice(i, 1);
          break;
        }
        case "move_slide": {
          const { i, slide } = slideAt(op.slide_id);
          doc.slides.splice(i, 1);
          doc.slides.splice(clampIndex(op.index, doc.slides.length), 0, slide);
          touched.add(slide.id);
          break;
        }
        case "set_slide_background": {
          const { slide } = slideAt(op.slide_id);
          slide.background = op.background;
          touched.add(slide.id);
          break;
        }
        case "set_slide_layers": {
          const { slide } = slideAt(op.slide_id);
          slide.layers = op.layers.map((l) => {
            noteTruncation(l);
            const layer = buildLayer(l, doc);
            if (!l.id) created.push(layer.id);
            return layer;
          });
          touched.add(slide.id);
          break;
        }
        case "add_layer": {
          const { slide } = slideAt(op.slide_id);
          noteTruncation(op.layer);
          const layer = buildLayer(op.layer, doc);
          slide.layers.splice(clampIndex(op.index, slide.layers.length), 0, layer);
          created.push(layer.id);
          touched.add(slide.id);
          break;
        }
        case "update_layer": {
          const { slide } = slideAt(op.slide_id);
          const { i, layer } = layerAt(slide, op.layer_id);
          const patch = { ...op.patch };
          delete patch.id;
          if (patch.type && patch.type !== layer.type) throw new Error("update_layer cannot change a layer's type");
          noteTruncation({ ...patch, id: layer.id });
          if (typeof patch.text === "string") patch.text = patch.text.slice(0, 2000);
          const next = Layer.safeParse({ ...layer, ...patch });
          if (!next.success) throw new Error(z.prettifyError(next.error));
          slide.layers[i] = next.data;
          touched.add(slide.id);
          break;
        }
        case "duplicate_layer": {
          const { slide } = slideAt(op.slide_id);
          const { i, layer } = layerAt(slide, op.layer_id);
          const [copy] = cloneLayers([layer]);
          copy.x += 20;
          copy.y += 20;
          slide.layers.splice(i + 1, 0, copy);
          created.push(copy.id);
          touched.add(slide.id);
          break;
        }
        case "delete_layer": {
          const { slide } = slideAt(op.slide_id);
          const { i } = layerAt(slide, op.layer_id);
          slide.layers.splice(i, 1);
          touched.add(slide.id);
          break;
        }
        case "move_layer": {
          const { slide } = slideAt(op.slide_id);
          const { i, layer } = layerAt(slide, op.layer_id);
          slide.layers.splice(i, 1);
          slide.layers.splice(clampIndex(op.index, slide.layers.length), 0, layer);
          touched.add(slide.id);
          break;
        }
      }
    } catch (e) {
      throw new OpError(index, (e as Error).message);
    }
  });

  return { doc, created, touched, warnings };
}
