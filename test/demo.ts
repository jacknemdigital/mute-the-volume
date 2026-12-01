// Builds a real photo slideshow end to end (needs network): npx tsx test/demo.ts <outdir>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
process.env.OPENCAROUSEL_DATA ??= mkdtempSync(join(tmpdir(), "oc-demo-"));
const { searchImages } = await import("../src/images.js");
const { createSlideshow, renderSlides } = await import("../src/service.js");

const out = process.argv[2] ?? "demo-out";
mkdirSync(out, { recursive: true });
const pick = async (q: string) => {
  const { results, errors } = await searchImages(q, 3, "portrait");
  if (!results[0]) throw new Error(`no image for ${q}: ${errors}`);
  console.log(q, "->", results[0].source, results[0].url.slice(0, 80));
  return results[0].url;
};
const shots = await Promise.all(["morning coffee window", "running shoes road", "desk notebook plant", "sunset mountain hiker"].map(pick));
const T = { type: "text", font: "TikTok Sans", weight: 700, x: 90, w: 900 };
const { doc } = createSlideshow({
  format: "tiktok",
  template: "blank",
  ops: [
    { op: "add_slide", background: { type: "image", src: shots[0], dim: 0.3 }, layers: [{ ...T, text: "4 habits that fixed my mornings ☕️", weight: 900, size: 110, color: "#ffffff", shadow: true, y: 600, h: 600 }] },
    { op: "add_slide", background: { type: "image", src: shots[1], dim: 0.1 }, layers: [{ ...T, text: "1. move for 10 minutes before you check your phone", size: 62, color: "#000000", background: "#ffffff", line_height: 1.25, y: 900, h: 400 }] },
    { op: "add_slide", background: { type: "image", src: shots[2], dim: 0.1 }, layers: [{ ...T, text: "2. write tomorrow's top 3 tonight", size: 62, color: "#ffffff", background: "#000000cc", line_height: 1.25, y: 900, h: 400 }] },
    { op: "add_slide", background: { type: "image", src: shots[3], dim: 0 }, layers: [
      { type: "fade", x: 0, y: 960, w: 1080, h: 960 },
      { ...T, text: "SAVE THIS FOR TOMORROW", font: "Bebas Neue", weight: 400, size: 150, color: "#ffe14d", y: 1150, h: 400 }] },
  ],
});
// drop the blank first slide's render by starting at 2
const { images, issues } = await renderSlides(doc.id, [2, 3, 4, 5], 1080);
images.forEach((i) => writeFileSync(join(out, `demo-${i.slide - 1}.png`), i.png));
console.log("issues:", JSON.stringify(issues));
