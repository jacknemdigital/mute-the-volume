import { EventEmitter } from "node:events";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync, existsSync, watch } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Slideshow } from "./model.js";
import { applyOps } from "./ops.js";

export const DATA_DIR = process.env.OPENCAROUSEL_DATA ?? fileURLToPath(new URL("../data", import.meta.url));
const DIR = join(DATA_DIR, "slideshows");
mkdirSync(DIR, { recursive: true });

/** Fires `change` with (id, revision, source) whenever a slideshow is saved or deleted. */
export const events = new EventEmitter();
events.setMaxListeners(1000);

const cache = new Map<string, Slideshow>();
const file = (id: string) => {
  if (!/^[a-z0-9_]+$/i.test(id)) throw new Error(`bad slideshow id ${id}`);
  return join(DIR, `${id}.json`);
};

// Several processes (e.g. a stdio agent and the editor server) can share one
// data dir. Watch it so edits from any process invalidate caches and reach SSE.
try {
  const watcher = watch(DIR, (_evt, name) => {
    if (!name || !name.endsWith(".json")) return;
    const id = name.slice(0, -5);
    const prev = cache.get(id);
    cache.delete(id);
    try {
      const doc = getSlideshow(id);
      if (!prev || prev.revision !== doc.revision) events.emit("change", id, doc.revision, "disk");
    } catch {
      if (prev) events.emit("change", id, -1, "delete");
    }
  });
  watcher.unref(); // don't keep scripts alive just for the watcher
} catch {
  /* fs.watch unsupported: single-process mode still works */
}

export function getSlideshow(id: string): Slideshow {
  const hit = cache.get(id);
  if (hit) return hit;
  const path = file(id);
  if (!existsSync(path)) throw new Error(`no slideshow ${id}`);
  const doc = Slideshow.parse(JSON.parse(readFileSync(path, "utf8")));
  cache.set(id, doc);
  return doc;
}

export function listSlideshows(): Slideshow[] {
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        return getSlideshow(f.slice(0, -5));
      } catch {
        return null;
      }
    })
    .filter((s): s is Slideshow => s !== null)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function saveSlideshow(doc: Slideshow, source = "system"): Slideshow {
  const path = file(doc.id);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(doc, null, 2));
  renameSync(tmp, path);
  cache.set(doc.id, doc);
  events.emit("change", doc.id, doc.revision, source);
  return doc;
}

export function deleteSlideshow(id: string) {
  rmSync(file(id), { force: true });
  cache.delete(id);
  events.emit("change", id, -1, "delete");
}

/** Apply ops with optimistic concurrency: pass base_revision to reject stale edits. */
export function editSlideshow(
  id: string,
  ops: unknown[],
  opts: { title?: string; caption?: string; text_style?: string; base_revision?: number; source?: string } = {},
) {
  const current = getSlideshow(id);
  if (opts.base_revision !== undefined && opts.base_revision !== current.revision) {
    throw new Error(`stale edit: slideshow is at revision ${current.revision}, you sent ${opts.base_revision}`);
  }
  const base = opts.text_style !== undefined ? { ...current, text_style: opts.text_style } : current;
  const result = applyOps(base, ops);
  if (ops.length === 0 && opts.title === undefined && opts.caption === undefined && opts.text_style === undefined) {
    return { ...result, doc: current };
  }
  if (opts.title !== undefined) result.doc.title = opts.title;
  if (opts.caption !== undefined) result.doc.caption = opts.caption;
  result.doc.revision = current.revision + 1;
  result.doc.updated_at = new Date().toISOString();
  saveSlideshow(result.doc, opts.source);
  return result;
}
