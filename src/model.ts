import { z } from "zod";

export const FORMATS = {
  tiktok: { width: 1080, height: 1920, label: "TikTok 9:16" },
  instagram: { width: 1080, height: 1350, label: "Instagram 4:5" },
} as const;
export type Format = keyof typeof FORMATS;

export const FONT_FAMILIES = ["TikTok Sans", "Inter", "Montserrat", "Poppins", "Anton", "Bebas Neue", "Playfair Display"] as const;

const Box = {
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
  rotation: z.number().default(0),
  opacity: z.number().min(0).max(1).default(1),
  hidden: z.boolean().default(false),
  name: z.string().optional(),
};

export const TextLayer = z.object({
  id: z.string(),
  type: z.literal("text"),
  ...Box,
  text: z.string().max(2000),
  font: z.enum(FONT_FAMILIES).default("TikTok Sans"),
  weight: z.number().int().min(100).max(900).default(700),
  italic: z.boolean().default(false),
  size: z.number().positive().default(64),
  color: z.string().default("#ffffff"),
  align: z.enum(["left", "center", "right"]).default("center"),
  valign: z.enum(["top", "middle", "bottom"]).default("middle"),
  line_height: z.number().positive().default(1.15),
  letter_spacing: z.number().default(0),
  uppercase: z.boolean().default(false),
  lowercase: z.boolean().default(false),
  auto_fit: z.boolean().default(true),
  background: z.string().nullable().default(null),
  /** lines: a rounded box behind each line (TikTok's text background). block: one box behind the whole text. */
  background_style: z.enum(["lines", "block"]).default("lines"),
  padding: z.number().min(0).default(0),
  radius: z.number().min(0).default(0),
  shadow: z.boolean().default(false),
  stroke: z.object({ color: z.string(), width: z.number().positive() }).nullable().default(null),
});

export const ImageLayer = z.object({
  id: z.string(),
  type: z.literal("image"),
  ...Box,
  src: z.string(),
  fit: z.enum(["cover", "contain"]).default("cover"),
  radius: z.number().min(0).default(0),
});

export const ShapeLayer = z.object({
  id: z.string(),
  type: z.literal("shape"),
  ...Box,
  shape: z.enum(["rect", "ellipse"]).default("rect"),
  fill: z.string().default("#000000"),
  radius: z.number().min(0).default(0),
  stroke: z.object({ color: z.string(), width: z.number().positive() }).nullable().default(null),
});

export const FadeLayer = z.object({
  id: z.string(),
  type: z.literal("fade"),
  ...Box,
  direction: z.enum(["to-top", "to-bottom", "to-left", "to-right"]).default("to-top"),
  color: z.string().default("#000000"),
  from_opacity: z.number().min(0).max(1).default(0.9),
  to_opacity: z.number().min(0).max(1).default(0),
});

export const Layer = z.discriminatedUnion("type", [TextLayer, ImageLayer, ShapeLayer, FadeLayer]);
export type Layer = z.infer<typeof Layer>;
export type TextLayer = z.infer<typeof TextLayer>;

export const Background = z.discriminatedUnion("type", [
  z.object({ type: z.literal("color"), color: z.string() }),
  z.object({
    type: z.literal("gradient"),
    from: z.string(),
    to: z.string(),
    angle: z.number().default(180),
  }),
  z.object({
    type: z.literal("image"),
    src: z.string(),
    dim: z.number().min(0).max(1).default(0),
    fit: z.enum(["cover", "contain"]).default("cover"),
  }),
]);
export type Background = z.infer<typeof Background>;

export const Slide = z.object({
  id: z.string(),
  background: Background,
  layers: z.array(Layer),
});
export type Slide = z.infer<typeof Slide>;

export const Slideshow = z.object({
  id: z.string(),
  title: z.string(),
  format: z.enum(["tiktok", "instagram"]),
  caption: z.string().default(""),
  /** deck-wide text style id (see styles.ts); new text layers inherit it */
  text_style: z.string().optional(),
  revision: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
  slides: z.array(Slide),
});
export type Slideshow = z.infer<typeof Slideshow>;

export function dims(format: Format) {
  return FORMATS[format];
}
