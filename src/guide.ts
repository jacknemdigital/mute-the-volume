import { FONT_FAMILIES, FORMATS } from "./model.js";
import { FONT_WEIGHTS } from "./fonts.js";
import { TEXT_STYLES } from "./styles.js";
import { TEMPLATES } from "./templates.js";

export const EDITOR_GUIDE = `# Mute the Volume editor guide

## Canvas
${Object.entries(FORMATS).map(([k, v]) => `- ${k}: ${v.width}x${v.height} (${v.label})`).join("\n")}
Coordinates are pixels from the top-left. Keep text 70px+ from the edges; on tiktok keep the bottom ~300px and right ~140px clear of the app's UI.

## Document
slideshow { id, title, format, caption, revision, slides[] }
slide { id (sld_...), background, layers[] }  — layers draw in order, first is at the back.

background is one of:
- { type: "color", color: "#111" }
- { type: "gradient", from, to, angle (deg, default 180) }
- { type: "image", src, dim (0-1 black overlay), fit: cover|contain }

Every layer: id, type, name?, x, y, w, h, rotation=0, opacity=1, hidden=false

- text:  text (<=2000 chars, \\n for line breaks; emoji render), font (${FONT_FAMILIES.join(" | ")}, default TikTok Sans),
         weight (${Object.entries(FONT_WEIGHTS).map(([f, w]) => `${f} ${w.join("/")}`).join("; ")}),
         italic, size, color, align left|center|right, valign top|middle|bottom, line_height=1.15, letter_spacing=0,
         uppercase, auto_fit=true (shrinks to fit the box), background (box color or null),
         background_style lines|block (lines = a rounded box per line, TikTok's native text style), padding, radius,
         shadow (bool), stroke { color, width } | null
- image: src (https URL, data: URI, or a file name in data/assets), fit cover|contain, radius
- shape: shape rect|ellipse, fill, radius, stroke
- fade:  direction to-top|to-bottom|to-left|to-right, color, from_opacity, to_opacity  (a gradient scrim to make text readable over photos)

## Ops (edit_slideshow, atomic, max 40 per call)
- { op: "add_slide", index?, background?, layers?: [layer without id] }
- { op: "duplicate_slide", slide_id, index? }
- { op: "delete_slide", slide_id }
- { op: "move_slide", slide_id, index }
- { op: "set_slide_background", slide_id, background }
- { op: "set_slide_layers", slide_id, layers }  (replaces all layers)
- { op: "add_layer", slide_id, layer, index? }
- { op: "update_layer", slide_id, layer_id, patch }  (merge fields)
- { op: "duplicate_layer", slide_id, layer_id }
- { op: "delete_layer", slide_id, layer_id }
- { op: "move_layer", slide_id, layer_id, index }

## Templates
${TEMPLATES.map((t) => `- ${t.id}: ${t.description}`).join("\n")}

## Text styles (one per deck)
Each slideshow has a text_style (random by default) that every new text layer inherits.
Write text layers with just text, x, y, w, h, size (plus align/valign if needed) and let the style supply
font, weight, colors, outline, boxes and case. Only set those fields when the user asks for a specific look.
Change the whole deck's look with set_text_style (style "random" for a different one).
Styles: ${TEXT_STYLES.map((s) => s.id).join(", ")}
Write sizes on this scale and the style shrinks them as needed: hook 100-120, body 66-72, small 44-48.
Write text in normal sentence case; lowercase styles lowercase it for you.

## TikTok-native text recipes (when overriding by hand)
- Classic caption: font "TikTok Sans", weight 700, color "#ffffff", shadow true (or stroke { color: "#000000", width: 3 })
- Text background: font "TikTok Sans", weight 700, color "#000000", background "#ffffff", background_style "lines", size 56-72
- Inverse: color "#ffffff", background "#000000cc", background_style "lines"
- Big hook: weight 900, size 90-130, uppercase optional, over an image background with dim 0.25-0.4 or a fade layer

## Photos
search_images returns previews and urls. Use a photo as the slide background ({ type: "image", src, dim: 0.3 })
for full-bleed slides, or as an image layer. Pick photos that clearly show the subject; prefer one photo per slide.

## What good looks like
- Slide 1 is the hook: one bold claim or question, readable in under 2 seconds.
- One idea per slide. 5-9 slides is the sweet spot.
- Last slide is a call to action (follow, save, comment, link in bio).
- Big type (60px+ body, 100px+ headlines). High contrast; use a fade layer over busy photos.
- Always render_slideshow after edits and fix anything flagged before saying you're done.
`;
