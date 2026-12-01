// Builds starter image packs into data/library from free photo search.
// Uses Pexels/Unsplash when PEXELS_API_KEY / UNSPLASH_ACCESS_KEY are set (much better), Openverse otherwise.
//   npm run seed            # all packs, ~12 images each
//   npm run seed -- 6       # ~6 images each
import { activeImageSources, searchImages } from "../src/images.js";
import { addSearchResults, createPack, getPack } from "../src/library.js";

const PACKS: { name: string; description: string; queries: string[] }[] = [
  { name: "Cozy Indoor", description: "Warm lamps, blankets, coffee, rainy windows.", queries: ["cozy bedroom aesthetic", "coffee blanket rainy window aesthetic", "candles books cozy aesthetic"] },
  { name: "Dark and Moody", description: "Low light, shadows, deep tones.", queries: ["dark moody aesthetic", "rainy night street aesthetic", "dark academia aesthetic"] },
  { name: "Bright and Minimal", description: "Airy, clean, daylight, white space.", queries: ["clean girl aesthetic", "minimal white room aesthetic", "morning light aesthetic"] },
  { name: "Gym and Fitness", description: "Training, sweat, gym interiors, running.", queries: ["gym aesthetic", "gym mirror selfie aesthetic", "running aesthetic morning"] },
  { name: "City Nights", description: "Neon, skylines, streets after dark.", queries: ["city night aesthetic", "neon lights aesthetic", "night drive aesthetic"] },
  { name: "Nature and Travel", description: "Mountains, beaches, roads, golden hour.", queries: ["travel aesthetic", "beach golden hour aesthetic", "mountains aesthetic"] },
  { name: "Cafe and Food", description: "Coffee shops, brunch, plates from above.", queries: ["coffee shop aesthetic", "brunch aesthetic", "bakery aesthetic"] },
  { name: "Study and Work", description: "Desks, notebooks, laptops, libraries.", queries: ["study aesthetic", "that girl desk setup aesthetic", "library aesthetic"] },
];

const perPack = Number(process.argv[2]) || 12;
const sources = activeImageSources();
const provider = sources.join(" → ") + (sources.length === 1 ? " (set SERPER_API_KEY or PEXELS_API_KEY for much better images)" : "");
console.log(`Seeding ${PACKS.length} packs × ~${perPack} images from ${provider}`);

for (const def of PACKS) {
  const pack = createPack(def.name, def.description);
  // One search per pack: keyless web search rate-limits bursts, and one query returns plenty.
  const queries = def.queries.slice(0, 1);
  const per = perPack;
  let added = 0;
  for (const q of queries) {
    const { results, errors } = await searchImages(q, per, "portrait");
    added += await addSearchResults(pack.slug, results, q);
    if (errors.length) console.warn(`  ${q}: ${errors.join("; ")}`);
  }
  console.log(`✓ ${def.name}: +${added} (total ${getPack(pack.slug).images.length})`);
}
