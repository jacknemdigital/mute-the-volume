// Checks keyless web image search end to end (needs network):
//   npx tsx test/web-search.ts
// Searches, downloads into a pack, renders a 3-slide deck and writes a preview PNG.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "opencarousel-web-test-"));
process.env.OPENCAROUSEL_DATA = dir;
process.env.IMAGE_SOURCES ??= "web"; // test the keyless provider on its own

const { searchImages } = await import("../src/images.js");
const { addSearchResults, createPack, getPack, librarySrc } = await import("../src/library.js");
const { createSlideshow, renderSlides } = await import("../src/service.js");
const { Resvg } = await import("@resvg/resvg-js");

const queries = ["cozy bedroom aesthetic", "gym mirror selfie aesthetic", "coffee shop aesthetic"];
const pack = createPack("Web Test");
let ok = true;
for (const q of queries) {
  const { results, errors } = await searchImages(q, 6, "portrait");
  const added = await addSearchResults(pack.slug, results.slice(0, 4), q);
  console.log(`${results.length ? "✓" : "✗"} "${q}": ${results.length} results, ${added} downloaded${errors.length ? `  errors: ${errors.join("; ")}` : ""}`);
  if (results[0]) console.log(`    e.g. ${results[0].url.slice(0, 100)}`);
  if (!results.length || !added) ok = false;
}

const images = getPack(pack.slug).images;
if (images.length >= 3) {
  const lines = ["things that make my mornings better", "a warm drink before anything else", "moving my body, even for 10 minutes"];
  const { doc } = createSlideshow({
    format: "tiktok",
    text_style: "native-box",
    ops: images.slice(0, 3).map((img, i) => ({
      op: "add_slide",
      background: { type: "image", src: librarySrc(pack.slug, img.file), dim: 0.05 },
      layers: [{ type: "text", text: lines[i], size: i ? 70 : 110, x: 100, y: 760, w: 880, h: 420 }],
    })),
  });
  const { images: pngs } = await renderSlides(doc.id, [2, 3, 4], 540);
  const w = 270, h = 480;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${3 * (w + 6)}" height="${h}">${pngs
    .map((p, i) => `<image x="${i * (w + 6)}" width="${w}" height="${h}" href="data:image/png;base64,${p.png.toString("base64")}"/>`)
    .join("")}</svg>`;
  const out = join(dir, "preview.png");
  writeFileSync(out, new Resvg(svg).render().asPng());
  console.log(`\npreview: ${out}`);
}
console.log(ok ? "\nPASS: keyless web search works" : "\nFAIL: see errors above");
process.exit(ok ? 0 : 1);
