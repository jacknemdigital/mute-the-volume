const $ = (s) => document.querySelector(s);
const api = async (path, opts = {}) => {
  const res = await fetch(path, { headers: { "content-type": "application/json" }, ...opts, body: opts.body && typeof opts.body !== "string" && !(opts.body instanceof Blob) ? JSON.stringify(opts.body) : opts.body });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
};
const FORMATS = { tiktok: [1080, 1920], instagram: [1080, 1350] };

let doc = null, slideIdx = 0, selId = null, es = null, liveTimer = null;

// ---------------- routing ----------------
window.addEventListener("hashchange", route);
route();

async function route() {
  const m = location.hash.match(/^#\/s\/(\w+)/);
  if (es) { es.close(); es = null; }
  if (m) return openEditor(m[1]);
  doc = null;
  $("#editor").hidden = true; $("#home").hidden = false;
  $("#docTitle").hidden = true; $("#btnDownload").hidden = true;
  const [templates, list] = await Promise.all([api("/api/templates"), api("/api/slideshows")]);
  $("#templates").innerHTML = templates.map((t) => `<div class="card" data-tpl="${t.id}"><b>${esc(t.name)}</b><small>${esc(t.description)}</small></div>`).join("");
  $("#list").innerHTML = list.length
    ? list.map((s) => `<div class="card" data-open="${s.id}"><img src="/api/slideshows/${s.id}/slides/1.svg" style="width:100%;border-radius:6px;margin-bottom:6px"/><b>${esc(s.title)}</b><small>${s.slides} slides · ${s.format}</small></div>`).join("")
    : `<p style="color:var(--muted)">Nothing yet. Pick a template above, or connect your agent and ask it to make one.</p>`;
}

$("#home").addEventListener("click", async (e) => {
  const tpl = e.target.closest("[data-tpl]")?.dataset.tpl;
  const open = e.target.closest("[data-open]")?.dataset.open;
  if (tpl) {
    const d = await api("/api/slideshows", { method: "POST", body: { template: tpl, format: $("#newFormat").value } });
    location.hash = `#/s/${d.id}`;
  } else if (open) location.hash = `#/s/${open}`;
});

// ---------------- editor ----------------
async function openEditor(id) {
  $("#home").hidden = true; $("#editor").hidden = false;
  doc = await api(`/api/slideshows/${id}`);
  slideIdx = 0; selId = null;
  $("#docTitle").hidden = false; $("#docTitle").textContent = doc.title;
  $("#btnDownload").hidden = false; $("#btnDownload").href = `/api/slideshows/${id}/export.zip`;
  render();
  es = new EventSource(`/api/slideshows/${id}/events`);
  es.onmessage = async (ev) => {
    const { revision, source } = JSON.parse(ev.data);
    if (!doc || revision <= doc.revision) return;
    if (revision === -1) { location.hash = "#/"; return; }
    doc = await api(`/api/slideshows/${id}`);
    if (slideIdx >= doc.slides.length) slideIdx = doc.slides.length - 1;
    if (source !== "editor") flashLive();
    render();
  };
}

function flashLive() {
  $("#live").hidden = false;
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => ($("#live").hidden = true), 3000);
}

async function edit(ops, extra = {}) {
  try {
    const out = await api(`/api/slideshows/${doc.id}/ops`, { method: "POST", body: { ops, ...extra } });
    doc = out.doc;
    render();
    return out;
  } catch (e) {
    alert(e.message);
  }
}

const slide = () => doc.slides[slideIdx];
const svgUrl = (n) => `/api/slideshows/${doc.id}/slides/${n}.svg?r=${doc.revision}`;

function render() {
  const [W, H] = FORMATS[doc.format];
  $("#stage").style.setProperty("--ar", `${W}/${H}`);
  $("#thumbs").innerHTML = doc.slides.map((s, i) => `<div class="thumb ${i === slideIdx ? "active" : ""}" data-i="${i}"><span>${i + 1}</span><img loading="lazy" src="${svgUrl(i + 1)}"/></div>`).join("");
  loadStage();
  if (selId && !slide().layers.find((l) => l.id === selId)) selId = null;
  renderOverlay();
  renderLayers();
  renderProps();
}

async function loadStage() {
  const url = svgUrl(slideIdx + 1);
  const res = await fetch(url);
  const issues = JSON.parse(decodeURIComponent(res.headers.get("x-render-issues") || "%5B%5D"));
  const blob = await res.blob();
  const img = $("#stageImg");
  const old = img.src;
  img.src = URL.createObjectURL(blob);
  if (old.startsWith("blob:")) URL.revokeObjectURL(old);
  $("#issues").innerHTML = issues.map((i) => `⚠ ${esc(i.message)}`).join("<br>");
}

function scale() {
  return $("#stage").clientWidth / FORMATS[doc.format][0];
}

function renderOverlay() {
  const k = scale();
  $("#overlay").innerHTML = slide()
    .layers.filter((l) => !l.hidden)
    .map((l) => `<div class="box ${l.id === selId ? "sel" : ""}" data-id="${l.id}" style="left:${l.x * k}px;top:${l.y * k}px;width:${l.w * k}px;height:${l.h * k}px"><div class="handle"></div></div>`)
    .join("");
}
new ResizeObserver(() => doc && renderOverlay()).observe($("#stage"));

$("#thumbs").addEventListener("click", (e) => {
  const t = e.target.closest(".thumb");
  if (!t) return;
  slideIdx = Number(t.dataset.i); selId = null; render();
});

// drag / resize
$("#overlay").addEventListener("pointerdown", (e) => {
  const box = e.target.closest(".box");
  if (!box) { selId = null; renderOverlay(); renderLayers(); renderProps(); return; }
  const id = box.dataset.id;
  const layer = slide().layers.find((l) => l.id === id);
  const resizing = e.target.classList.contains("handle");
  if (selId !== id) { selId = id; renderLayers(); renderProps(); renderOverlay(); }
  const el = $(`.box[data-id="${id}"]`);
  const k = scale(), sx = e.clientX, sy = e.clientY;
  let dx = 0, dy = 0;
  const move = (ev) => {
    dx = (ev.clientX - sx) / k; dy = (ev.clientY - sy) / k;
    if (resizing) { el.style.width = `${Math.max(20, layer.w + dx) * k}px`; el.style.height = `${Math.max(20, layer.h + dy) * k}px`; }
    else { el.style.left = `${(layer.x + dx) * k}px`; el.style.top = `${(layer.y + dy) * k}px`; }
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    const patch = resizing ? { w: Math.round(Math.max(20, layer.w + dx)), h: Math.round(Math.max(20, layer.h + dy)) } : { x: Math.round(layer.x + dx), y: Math.round(layer.y + dy) };
    edit([{ op: "update_layer", slide_id: slide().id, layer_id: id, patch }]);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
});

// layers list
function renderLayers() {
  const ls = [...slide().layers].map((l, i) => ({ l, i })).reverse();
  $("#layers").innerHTML = ls
    .map(({ l, i }) => `<div class="layer ${l.id === selId ? "sel" : ""}" data-id="${l.id}"><span class="nm">${esc(l.name || (l.type === "text" ? l.text.slice(0, 24) : l.type))}</span>
      <button data-act="up" title="Bring forward">↑</button><button data-act="down" title="Send back">↓</button>
      <button data-act="hide">${l.hidden ? "show" : "hide"}</button><button data-act="del" class="danger">✕</button></div>`)
    .join("") || `<p style="color:var(--muted)">No layers.</p>`;
}
$("#layers").addEventListener("click", (e) => {
  const row = e.target.closest(".layer");
  if (!row) return;
  const id = row.dataset.id, act = e.target.dataset.act, s = slide();
  const i = s.layers.findIndex((l) => l.id === id);
  if (act === "up") return edit([{ op: "move_layer", slide_id: s.id, layer_id: id, index: i + 1 }]);
  if (act === "down") return edit([{ op: "move_layer", slide_id: s.id, layer_id: id, index: Math.max(0, i - 1) }]);
  if (act === "hide") return edit([{ op: "update_layer", slide_id: s.id, layer_id: id, patch: { hidden: !s.layers[i].hidden } }]);
  if (act === "del") return edit([{ op: "delete_layer", slide_id: s.id, layer_id: id }]);
  selId = id; renderLayers(); renderOverlay(); renderProps();
});

// properties
const F = {
  text: (k, label = k) => ({ k, label, kind: "text" }),
  area: (k, label = k) => ({ k, label, kind: "area" }),
  num: (k, label = k, step = 1) => ({ k, label, kind: "num", step }),
  bool: (k, label = k) => ({ k, label, kind: "bool" }),
  sel: (k, opts, label = k) => ({ k, label, kind: "sel", opts }),
};
const BOX = [F.num("x"), F.num("y"), F.num("w"), F.num("h"), F.num("rotation"), F.num("opacity", "opacity", 0.05)];
const FIELDS = {
  text: [F.area("text"), F.sel("font", ["TikTok Sans", "Inter", "Montserrat", "Poppins", "Anton", "Bebas Neue", "Playfair Display"]), F.sel("weight", ["400", "500", "600", "700", "800", "900"]), F.num("size"), F.text("color"),
    F.sel("align", ["left", "center", "right"]), F.sel("valign", ["top", "middle", "bottom"]), F.num("line_height", "line height", 0.05), F.num("letter_spacing", "letter sp."),
    F.bool("uppercase"), F.bool("italic"), F.bool("auto_fit", "auto fit"), F.bool("shadow"), F.text("background", "text bg"), F.sel("background_style", ["lines", "block"], "bg style"), F.num("padding"), F.num("radius"), ...BOX],
  image: [F.text("src"), { k: "_upload", label: "upload", kind: "file" }, F.sel("fit", ["cover", "contain"]), F.num("radius"), ...BOX],
  shape: [F.sel("shape", ["rect", "ellipse"]), F.text("fill"), F.num("radius"), ...BOX],
  fade: [F.sel("direction", ["to-top", "to-bottom", "to-left", "to-right"]), F.text("color"), F.num("from_opacity", "from", 0.05), F.num("to_opacity", "to", 0.05), ...BOX],
};
const BG_FIELDS = {
  color: [F.text("color")],
  gradient: [F.text("from"), F.text("to"), F.num("angle")],
  image: [F.text("src"), { k: "_upload", label: "upload", kind: "file" }, F.num("dim", "dim", 0.05), F.sel("fit", ["cover", "contain"])],
};

function fieldHtml(f, v) {
  const val = v ?? "";
  switch (f.kind) {
    case "area": return `<label>${f.label}<textarea name="${f.k}">${esc(val)}</textarea></label>`;
    case "num": return `<label>${f.label}<input type="number" step="${f.step}" name="${f.k}" value="${val}"></label>`;
    case "bool": return `<label>${f.label}<input type="checkbox" name="${f.k}" ${v ? "checked" : ""}></label>`;
    case "sel": return `<label>${f.label}<select name="${f.k}">${f.opts.map((o) => `<option ${String(v) === o ? "selected" : ""}>${o}</option>`).join("")}</select></label>`;
    case "file": return `<label>${f.label}<input type="file" name="${f.k}" accept="image/png,image/jpeg,image/gif,image/svg+xml"></label>`;
    default: return `<label>${f.label}<input name="${f.k}" value="${esc(val)}"></label>`;
  }
}

function renderProps() {
  const s = slide();
  const layer = s.layers.find((l) => l.id === selId);
  if (layer) {
    $("#propsTitle").textContent = `${layer.type} layer`;
    $("#props").innerHTML = FIELDS[layer.type].map((f) => fieldHtml(f, layer[f.k])).join("");
  } else {
    const bg = s.background;
    $("#propsTitle").textContent = "Slide background";
    $("#props").innerHTML = fieldHtml(F.sel("type", ["color", "gradient", "image"]), bg.type) + BG_FIELDS[bg.type].map((f) => fieldHtml(f, bg[f.k])).join("");
  }
}

function readValue(input) {
  if (input.type === "checkbox") return input.checked;
  if (input.type === "number") return input.value === "" ? undefined : Number(input.value);
  if (input.name === "weight") return Number(input.value);
  if (input.name === "background") return input.value || null;
  return input.value;
}

let debounce;
$("#props").addEventListener("input", (e) => {
  if (e.target.type === "file") return;
  clearTimeout(debounce);
  debounce = setTimeout(() => commitProp(e.target), e.target.tagName === "TEXTAREA" || e.target.type === "text" ? 500 : 150);
});
$("#props").addEventListener("change", async (e) => {
  if (e.target.type !== "file" || !e.target.files[0]) return;
  const f = e.target.files[0];
  const { src } = await fetch(`/api/assets?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f }).then((r) => r.json());
  const s = slide();
  if (selId) edit([{ op: "update_layer", slide_id: s.id, layer_id: selId, patch: { src } }]);
  else edit([{ op: "set_slide_background", slide_id: s.id, background: { type: "image", src, dim: 0.2 } }]);
});

function commitProp(input) {
  const s = slide();
  const v = readValue(input);
  if (v === undefined) return;
  if (selId) return edit([{ op: "update_layer", slide_id: s.id, layer_id: selId, patch: { [input.name]: v } }]);
  let bg = { ...s.background, [input.name]: v };
  if (input.name === "type") bg = v === "color" ? { type: "color", color: "#111111" } : v === "gradient" ? { type: "gradient", from: "#333333", to: "#000000", angle: 180 } : { type: "image", src: "", dim: 0.2 };
  if (bg.type === "image" && !bg.src) { s.background = bg; renderProps(); return; }
  edit([{ op: "set_slide_background", slide_id: s.id, background: bg }]);
}

// toolbar
document.querySelectorAll("[data-add]").forEach((b) =>
  b.addEventListener("click", async () => {
    const type = b.dataset.add;
    const [W, H] = FORMATS[doc.format];
    const layer = {
      text: { type, text: "New text", size: 72, x: 80, y: H / 2 - 150, w: W - 160, h: 300 },
      image: null,
      shape: { type, fill: "#7c5cff", x: W / 2 - 150, y: H / 2 - 150, w: 300, h: 300, radius: 24 },
      fade: { type, x: 0, y: H / 2, w: W, h: H / 2 },
    }[type];
    if (!layer) return openImageSearch();
    const out = await edit([{ op: "add_layer", slide_id: slide().id, layer }]);
    if (out) { selId = out.created[0]; render(); }
  }),
);
$("#shuffleStyle").addEventListener("click", async () => {
  const out = await api(`/api/slideshows/${doc.id}/text-style`, { method: "POST", body: { style: "random" } });
  doc = out.doc;
  render();
});
$("#addSlide").addEventListener("click", async () => {
  await edit([{ op: "add_slide", index: slideIdx + 1 }]);
  slideIdx++; render();
});
$("#dupSlide").addEventListener("click", async () => {
  await edit([{ op: "duplicate_slide", slide_id: slide().id }]);
  slideIdx++; render();
});
$("#delSlide").addEventListener("click", async () => {
  if (doc.slides.length === 1) return;
  await edit([{ op: "delete_slide", slide_id: slide().id }]);
  slideIdx = Math.min(slideIdx, doc.slides.length - 1); render();
});
$("#docTitle").addEventListener("blur", () => {
  const t = $("#docTitle").textContent.trim();
  if (t && t !== doc.title) edit([], { title: t });
});
$("#docTitle").addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), e.target.blur()));
document.addEventListener("keydown", (e) => {
  if (!doc || !selId || ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName) || document.activeElement.isContentEditable) return;
  if (e.key === "Delete" || e.key === "Backspace") edit([{ op: "delete_layer", slide_id: slide().id, layer_id: selId }]);
});

// image picker: library packs + web search
let packs = [];
function openImageSearch() {
  $("#imgSearch").showModal();
  loadPacks();
}
document.querySelectorAll("#imgSearch [data-tab]").forEach((b) =>
  b.addEventListener("click", () => {
    document.querySelectorAll("#imgSearch [data-tab]").forEach((x) => x.classList.toggle("on", x === b));
    $("#tabLib").hidden = b.dataset.tab !== "lib";
    $("#tabWeb").hidden = b.dataset.tab !== "web";
    if (b.dataset.tab === "web") $("#imgQuery").focus();
  }),
);

async function useImage(src) {
  const [W, H] = FORMATS[doc.format];
  $("#imgSearch").close();
  if ($("#imgAs").value === "background") return edit([{ op: "set_slide_background", slide_id: slide().id, background: { type: "image", src, dim: 0.3 } }]);
  const out = await edit([{ op: "add_layer", slide_id: slide().id, layer: { type: "image", src, x: 140, y: H / 2 - 400, w: W - 280, h: 800, radius: 24 } }]);
  if (out) { selId = out.created[0]; render(); }
}

async function loadPacks(select) {
  packs = await api("/api/packs");
  const current = select ?? $("#packSel").value;
  $("#packSel").innerHTML = packs.length
    ? packs.map((p) => `<option value="${p.slug}" ${p.slug === current ? "selected" : ""}>${esc(p.name)} (${p.images.length})</option>`).join("")
    : `<option value="">No packs yet: click New pack</option>`;
  renderPack();
}
function renderPack() {
  const p = packs.find((x) => x.slug === $("#packSel").value);
  $("#packGrid").innerHTML = !p
    ? `<p style="color:var(--muted)">Create a pack, then upload photos or fill it from search. Tip: run <code>npm run seed</code> for starter packs.</p>`
    : p.images.length
      ? p.images.map((i) => `<figure data-src="${esc(i.src)}"><img src="${esc(i.url)}" loading="lazy"/><button class="x danger" data-del="${esc(i.file)}">✕</button><figcaption>${esc(i.tags || i.source)}</figcaption></figure>`).join("")
      : `<p style="color:var(--muted)">Empty pack. Upload photos or fill it from search.</p>`;
}
$("#packSel").addEventListener("change", renderPack);
$("#packGrid").addEventListener("click", async (e) => {
  const del = e.target.closest("[data-del]");
  if (del) {
    e.stopPropagation();
    await api(`/api/packs/${$("#packSel").value}/images/${del.dataset.del}`, { method: "DELETE" });
    return loadPacks();
  }
  const fig = e.target.closest("figure");
  if (fig) useImage(fig.dataset.src);
});
$("#packNew").addEventListener("click", async () => {
  const name = prompt("Pack name (an aesthetic, e.g. Cozy Indoor)");
  if (!name) return;
  const p = await api("/api/packs", { method: "POST", body: { name } });
  loadPacks(p.slug);
});
$("#packUpload").addEventListener("change", async (e) => {
  const slug = $("#packSel").value;
  if (!slug) return alert("Create a pack first");
  for (const f of e.target.files) await fetch(`/api/packs/${slug}/upload?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });
  e.target.value = "";
  loadPacks();
});
$("#packFill").addEventListener("click", async () => {
  const slug = $("#packSel").value, q = $("#packQuery").value.trim();
  if (!slug || !q) return;
  $("#packFill").textContent = "Adding…";
  try { await api(`/api/packs/${slug}/search`, { method: "POST", body: { query: q, count: 10 } }); } finally { $("#packFill").textContent = "Add 10"; }
  loadPacks();
});
$("#packApply").addEventListener("click", async () => {
  const slug = $("#packSel").value;
  if (!slug) return;
  const out = await api(`/api/slideshows/${doc.id}/apply-pack`, { method: "POST", body: { pack: slug } });
  doc = out.doc;
  $("#imgSearch").close();
  render();
});

$("#imgForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("#imgQuery").value.trim();
  if (!q) return;
  $("#imgResults").innerHTML = "<p>Searching…</p>";
  const { results, errors } = await api(`/api/images/search?q=${encodeURIComponent(q)}&orientation=${$("#imgOrient").value}`);
  $("#imgResults").innerHTML = results.length
    ? results.map((r, i) => `<figure data-i="${i}"><img src="${esc(r.thumb)}" loading="lazy"/><figcaption>${esc(r.author)} · ${esc(r.license)}</figcaption></figure>`).join("")
    : `<p>No results. ${esc(errors.join("; "))}</p>`;
  $("#imgResults").onclick = (ev) => {
    const fig = ev.target.closest("figure");
    if (fig) useImage(results[Number(fig.dataset.i)].url);
  };
});

// connect dialog
$("#btnConnect").addEventListener("click", async () => {
  const { mcp_url } = await api("/api/info");
  $("#mcpUrl").textContent = mcp_url;
  $("#snipClaudeCode").textContent = `claude mcp add --transport http mute-the-volume ${mcp_url}`;
  $("#snipStdio").textContent = JSON.stringify({ mcpServers: { mute-the-volume: { command: "npx", args: ["tsx", "/path/to/mute-the-volume/src/stdio.ts"] } } }, null, 2);
  $("#connect").showModal();
});

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
