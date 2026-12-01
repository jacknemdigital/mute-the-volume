import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

process.env.OPENCAROUSEL_DATA = mkdtempSync(join(tmpdir(), "opencarousel-"));
process.env.PORT = "3999";

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { startHttp } = await import("../src/http.js");
const { createSlideshow, renderSlides } = await import("../src/service.js");
const { editSlideshow, getSlideshow } = await import("../src/store.js");
const { TEMPLATES } = await import("../src/templates.js");

const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });

// every template renders in both formats without issues
for (const t of TEMPLATES) {
  for (const format of ["tiktok", "instagram"] as const) {
    const { doc } = createSlideshow({ format, template: t.id });
    const { images, issues } = await renderSlides(doc.id, undefined, 540);
    assert.equal(images.length, Math.min(6, doc.slides.length));
    const serious = issues.filter((i) => !i.message.startsWith("auto_fit"));
    assert.deepEqual(serious, [], `${t.id}/${format}: ${JSON.stringify(serious)}`);
    if (out) images.forEach((img) => writeFileSync(join(out, `${t.id}-${format}-${img.slide}.png`), img.png));
  }
}
console.log(`✓ ${TEMPLATES.length} templates × 2 formats render cleanly`);

// atomic ops
const { doc } = createSlideshow({ format: "tiktok", template: "blank" });
const sid = doc.slides[0].id;
assert.throws(() => editSlideshow(doc.id, [{ op: "add_layer", slide_id: sid, layer: { type: "text", text: "ok" } }, { op: "delete_slide", slide_id: "nope" }]), /op 1/);
assert.equal(getSlideshow(doc.id).slides[0].layers.length, 0, "failed batch must not apply");
const r = editSlideshow(doc.id, [{ op: "add_layer", slide_id: sid, layer: { type: "text", text: "Hello ✓ 🙂", size: 400, w: 300, h: 200 } }]);
const { issues } = await renderSlides(doc.id, [1], 540);
assert.ok(issues.some((i) => i.message.includes("cannot draw")), "missing glyphs are reported");
assert.ok(issues.some((i) => i.message.includes("auto_fit shrank")), "auto-fit is reported");
assert.throws(() => editSlideshow(doc.id, [], { title: "x", base_revision: 0 }), /stale/);
console.log("✓ ops are atomic, issues reported, stale edits rejected", r.created);

// random deck-wide text styles
{
  const { TEXT_STYLES } = await import("../src/styles.js");
  const { setTextStyle } = await import("../src/service.js");
  const styles = new Set<string>();
  for (let i = 0; i < 12; i++) styles.add(createSlideshow({ format: "tiktok" }).doc.text_style!);
  assert.ok(styles.size >= 3, `blank decks should get varied styles, got ${[...styles]}`);
  const { doc: d } = createSlideshow({ format: "tiktok", text_style: "bold-headline", ops: [] });
  const r2 = editSlideshow(d.id, [{ op: "add_layer", slide_id: d.slides[0].id, layer: { type: "text", text: "inherits" } }]);
  const t = r2.doc.slides[0].layers[0] as any;
  assert.equal(t.font, "Anton");
  assert.equal(t.uppercase, true);
  const restyled = setTextStyle(d.id, "native-box");
  assert.equal(restyled.doc.text_style, "native-box");
  assert.equal((restyled.doc.slides[0].layers[0] as any).background, "#ffffff");
  assert.notEqual(setTextStyle(d.id, "random").doc.text_style, "native-box", "random picks a different style");
  assert.equal(createSlideshow({ format: "tiktok", template: "numbered-paper" }).doc.text_style, undefined, "designed templates keep their look");
  console.log(`✓ text styles: random per deck (${styles.size} distinct of ${TEXT_STYLES.length}), layers inherit, restyle works`);
}

// MCP over streamable HTTP
const server = startHttp(3999);
await new Promise((res) => server.once("listening", res));
const client = new Client({ name: "smoke", version: "0" });
await client.connect(new StreamableHTTPClientTransport(new URL("http://localhost:3999/mcp")));
const tools = (await client.listTools()).tools.map((t) => t.name);
assert.ok(tools.includes("edit_slideshow") && tools.includes("render_slideshow"));
const created: any = await client.callTool({ name: "create_slideshow", arguments: { format: "instagram", template: "thread-cards" } });
const createdDoc = JSON.parse(created.content[0].text).slideshow;
const layer = createdDoc.slides[0].layers.find((l: any) => l.name === "Post");
const edited: any = await client.callTool({
  name: "edit_slideshow",
  arguments: { id: createdDoc.id, ops: [{ op: "update_layer", slide_id: createdDoc.slides[0].id, layer_id: layer.id, patch: { text: "Edited by an agent" } }], returns: "ids" },
});
assert.ok(!edited.isError, edited.content?.[0]?.text);
const rendered: any = await client.callTool({ name: "render_slideshow", arguments: { id: createdDoc.id, slides: [1] } });
assert.ok(rendered.content.some((c: any) => c.type === "image"));
console.log(`✓ MCP over HTTP: ${tools.length} tools, create → edit → render`);

// image packs: import a folder, apply to a deck, render (offline)
const sharp = (await import("sharp")).default;
const folder = mkdtempSync(join(tmpdir(), "oc-imgs-"));
for (const [i, color] of ["#c0392b", "#2980b9", "#27ae60"].entries())
  await sharp({ create: { width: 900, height: 1600, channels: 3, background: color } }).jpeg().toFile(join(folder, `photo-${i}.jpg`));
const call = async (name: string, args: Record<string, unknown>) => {
  const r: any = await client.callTool({ name, arguments: args });
  assert.ok(!r.isError, `${name}: ${r.content?.[0]?.text}`);
  return r;
};
const added = JSON.parse((await call("add_to_pack", { pack: "Test Colors", folder })).content[0].text);
assert.equal(added.folder.added, 3);
const pack: any = await call("get_pack", { pack: "test-colors" });
assert.equal(pack.content.filter((c: any) => c.type === "image").length, 3);
const deck: any = JSON.parse((await call("create_slideshow", { format: "tiktok", template: "native-text" })).content[0].text);
await call("apply_pack", { id: deck.slideshow.id, pack: "test-colors" });
const bgs = getSlideshow(deck.slideshow.id).slides.map((s) => (s.background.type === "image" ? s.background.src : ""));
assert.ok(bgs.every((b) => b.startsWith("library://test-colors/")));
assert.equal(new Set(bgs.slice(0, 3)).size, 3, "no repeats until the pack runs out");
const packRender: any = await call("render_slideshow", { id: deck.slideshow.id, slides: [1] });
const packIssues = JSON.parse(packRender.content[0].text).issues;
assert.ok(!packIssues.some((i: any) => i.message.includes("failed to load")), JSON.stringify(packIssues));
console.log("✓ packs: folder import → get_pack previews → apply_pack (no repeats) → render");
await client.close();
server.close();
process.exit(0);
