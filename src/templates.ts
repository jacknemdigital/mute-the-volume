import { Background, Format, dims } from "./model.js";

/**
 * Starter templates. Each returns add_slide ops so a template is just a
 * pre-written edit script — the same thing an agent could produce itself.
 */
type LayerIn = Record<string, any>;
type SlideIn = { background: Background; layers: LayerIn[] };

export interface Template {
  id: string;
  name: string;
  description: string;
  build: (format: Format) => SlideIn[];
}

const ctx = (format: Format) => {
  const { width: W, height: H } = dims(format);
  // y helper: place things proportionally so both canvases look right
  return { W, H, y: (frac: number) => Math.round(H * frac) };
};

export const TEMPLATES: Template[] = [
  {
    id: "blank",
    name: "Blank",
    description: "One empty dark slide.",
    build: () => [{ background: { type: "color", color: "#111111" }, layers: [] }],
  },
  {
    id: "headline-fade",
    name: "Headline over fade",
    description: "Cover with a dark fade and a huge condensed headline, then short essay slides.",
    build: (f) => {
      const { W, H, y } = ctx(f);
      const cover: SlideIn = {
        background: { type: "gradient", from: "#3a4b6b", to: "#0d0f14", angle: 160 },
        layers: [
          { type: "fade", name: "Fade", x: 0, y: y(0.4), w: W, h: H - y(0.4), direction: "to-top", from_opacity: 0.95, to_opacity: 0 },
          { type: "text", name: "Headline", text: "The habit that changed everything", font: "Anton", weight: 400, size: 150, uppercase: true, x: 70, y: y(0.55), w: W - 140, h: y(0.32), valign: "bottom", align: "left", line_height: 1.0 },
        ],
      };
      const body = (n: number, t: string): SlideIn => ({
        background: { type: "color", color: "#0d0f14" },
        layers: [
          { type: "text", name: "Number", text: `${n}.`, font: "Anton", weight: 400, size: 110, color: "#ffcc33", x: 80, y: y(0.18), w: 300, h: 160, align: "left" },
          { type: "text", name: "Body", text: t, weight: 700, size: 64, align: "left", valign: "top", x: 80, y: y(0.18) + 190, w: W - 160, h: y(0.55) },
        ],
      });
      return [cover, body(1, "Write the point in one short sentence."), body(2, "Back it up with something specific."), body(3, "End with what they should do next.")];
    },
  },
  {
    id: "native-text",
    name: "Native text",
    description: "Full-bleed photo with TikTok's own text style: white rounded boxes behind each line. Swap in photos with search_images.",
    build: (f) => {
      const { W, y } = ctx(f);
      const s = (t: string, from: string, to: string, pos: number): SlideIn => ({
        background: { type: "gradient", from, to, angle: 200 },
        layers: [{ type: "text", name: "Caption", text: t, font: "TikTok Sans", weight: 700, size: 64, color: "#000000", background: "#ffffff", background_style: "lines", line_height: 1.25, x: 90, y: y(pos), w: W - 180, h: y(0.22) }],
      });
      return [
        s("POV: you finally found a routine that sticks", "#8a6f5a", "#2b211b", 0.38),
        s("step 1: wake up at the same time every day (yes, weekends too)", "#5a7a8a", "#1b252b", 0.5),
        s("step 2: put your phone in another room", "#7a5a8a", "#241b2b", 0.5),
        s("follow for part 2", "#5a8a6a", "#1b2b20", 0.5),
      ];
    },
  },
  {
    id: "big-caption",
    name: "Big caption",
    description: "A full-bleed photo per point with one heavy yellow caption line.",
    build: (f) => {
      const { W, y } = ctx(f);
      const s = (t: string, from: string, to: string): SlideIn => ({
        background: { type: "gradient", from, to, angle: 200 },
        layers: [{ type: "text", name: "Caption", text: t, weight: 900, size: 88, color: "#ffe14d", uppercase: true, stroke: { color: "#000000", width: 4 }, shadow: true, x: 70, y: y(0.62), w: W - 140, h: y(0.2) }],
      });
      return [s("5 things nobody tells you", "#6b4f3a", "#1c1410"), s("1. Start before you're ready", "#3a6b5c", "#0f1c18"), s("2. Consistency beats talent", "#4f3a6b", "#14101c")];
    },
  },
  {
    id: "thread-cards",
    name: "Thread cards",
    description: "Each slide drawn as a social post: avatar, name, handle and the words.",
    build: (f) => {
      const { W, y } = ctx(f);
      const post = (t: string): SlideIn => ({
        background: { type: "color", color: "#ffffff" },
        layers: [
          { type: "shape", name: "Avatar", shape: "ellipse", fill: "#c9d3e0", x: 80, y: y(0.3), w: 120, h: 120 },
          { type: "text", name: "Name", text: "Your Name", weight: 700, size: 44, color: "#0f1419", align: "left", auto_fit: false, x: 230, y: y(0.3) + 8, w: 700, h: 56 },
          { type: "text", name: "Handle", text: "@yourhandle", weight: 400, size: 38, color: "#536471", align: "left", auto_fit: false, x: 230, y: y(0.3) + 64, w: 700, h: 50 },
          { type: "text", name: "Post", text: t, weight: 400, size: 54, color: "#0f1419", align: "left", valign: "top", line_height: 1.3, x: 80, y: y(0.3) + 170, w: W - 160, h: y(0.4) },
        ],
      });
      return [post("I grew to 5,000 signups without spending a dollar on ads. Here's exactly how."), post("1/ Pick one format and post it every single day."), post("2/ The first line is the whole game. Rewrite it 10 times.")];
    },
  },
  {
    id: "quote-card",
    name: "Quote card",
    description: "Big quote mark and a bold uppercase line on a muted color.",
    build: (f) => {
      const { W, y } = ctx(f);
      const q = (t: string, who: string, bg: string): SlideIn => ({
        background: { type: "color", color: bg },
        layers: [
          { type: "text", name: "Mark", text: "“", font: "Playfair Display", weight: 700, size: 320, color: "#ffffff", opacity: 0.35, align: "left", auto_fit: false, line_height: 1, x: 70, y: y(0.17), w: 300, h: 330 },
          { type: "text", name: "Quote", text: t, weight: 900, size: 80, uppercase: true, align: "left", x: 80, y: y(0.36), w: W - 160, h: y(0.32) },
          { type: "text", name: "Author", text: who, weight: 400, size: 40, color: "#ffffffcc", align: "left", x: 80, y: y(0.7), w: W - 160, h: 60 },
        ],
      });
      return [q("Done is better than perfect", "— someone wise", "#2f3e46"), q("Ship it, then fix it", "— every founder", "#5c3d2e")];
    },
  },
  {
    id: "numbered-paper",
    name: "Numbered paper",
    description: "Warm paper background, red serif numerals, a heading and a short explainer.",
    build: (f) => {
      const { W, y } = ctx(f);
      const cover: SlideIn = {
        background: { type: "color", color: "#f4ecdf" },
        layers: [{ type: "text", name: "Title", text: "Three ideas worth stealing", font: "Playfair Display", weight: 700, size: 120, color: "#1d1a16", x: 80, y: y(0.3), w: W - 160, h: y(0.35) }],
      };
      const pt = (n: number, head: string, body: string): SlideIn => ({
        background: { type: "color", color: "#f4ecdf" },
        layers: [
          { type: "text", name: "Numeral", text: String(n), font: "Playfair Display", weight: 700, size: 220, color: "#c0392b", align: "left", auto_fit: false, x: 80, y: y(0.15), w: 300, h: 260 },
          { type: "text", name: "Heading", text: head, font: "Playfair Display", weight: 700, size: 76, color: "#1d1a16", align: "left", valign: "top", x: 80, y: y(0.15) + 280, w: W - 160, h: 220 },
          { type: "text", name: "Body", text: body, weight: 400, size: 52, color: "#3d372f", align: "left", valign: "top", line_height: 1.35, x: 80, y: y(0.15) + 520, w: W - 160, h: y(0.35) },
        ],
      });
      return [cover, pt(1, "Make it obvious", "Put the thing you want to do where you'll trip over it."), pt(2, "Make it small", "Two minutes a day beats two hours once a month.")];
    },
  },
  {
    id: "quiet-dark",
    name: "Quiet dark",
    description: "Tall headline cover, then one small centred line per slide.",
    build: (f) => {
      const { W, H, y } = ctx(f);
      const line = (t: string): SlideIn => ({
        background: { type: "gradient", from: "#1b1b1b", to: "#050505", angle: 180 },
        layers: [{ type: "text", name: "Line", text: t, weight: 400, size: 60, x: 120, y: y(0.45), w: W - 240, h: y(0.1) }],
      });
      return [
        {
          background: { type: "color", color: "#050505" },
          layers: [{ type: "text", name: "Headline", text: "things I wish I knew at 20", font: "Anton", weight: 400, size: 200, uppercase: true, line_height: 0.95, x: 80, y: 120, w: W - 160, h: H - 240 }],
        },
        line("your twenties are for collecting experiences"),
        line("nobody is thinking about you as much as you think"),
      ];
    },
  },
];

export function getTemplate(id: string): Template {
  const t = TEMPLATES.find((t) => t.id === id);
  if (!t) throw new Error(`no template ${id}; choose one of ${TEMPLATES.map((t) => t.id).join(", ")}`);
  return t;
}
