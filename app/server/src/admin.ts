import express from "express";
import { createHash } from "node:crypto";
import { MAX_UPLOAD_BYTES, saveAudio, saveImage, UploadError } from "./storage.js";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CARD_DEFS } from "@ceki/shared";
import {
  initializeAdminData,
  isAdminUser,
  readCardCatalog,
  readGameStats,
  recordGameStat,
  supabaseAdmin,
  verifySupabaseAccessToken,
  writeCardCatalog,
  type CatalogSnapshot,
} from "./supabase.js";

const dir = resolve(process.env.CEKI_DATA_DIR || ".ceki-data");
mkdirSync(dir, { recursive: true });
const db = new DatabaseSync(resolve(dir, "ceki.db"));
db.exec(`
  PRAGMA busy_timeout = 3000;
  CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, total INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS players (hash TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS catalog (id INTEGER PRIMARY KEY, names TEXT NOT NULL, revision INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS migrations (key TEXT PRIMARY KEY);
`);
const increment = db.prepare("INSERT INTO counters VALUES (?,1) ON CONFLICT(key) DO UPDATE SET total=total+1");
const register = db.prepare("INSERT OR IGNORE INTO players VALUES (?)");
export function count(key: "rooms" | "online" | "offline" | "finished", ids: string[] = []) {
  if (supabaseAdmin) {
    const playerHashes = ids.map(id => createHash("sha256").update(id).digest("hex"));
    void recordGameStat(key, playerHashes).catch(error => console.error("Statistik Supabase gagal disimpan", error));
    return;
  }
  try {
    increment.run(key);
    for (const id of ids) register.run(createHash("sha256").update(id).digest("hex"));
  } catch (error) {
    console.error("Statistik gagal disimpan", error);
  }
}

const defaults = Object.fromEntries(CARD_DEFS.map(c => [c.id, c.names.local_bali.primary]));
let catalogSnapshot: CatalogSnapshot | null = null;
const savedCatalog = db.prepare("SELECT names FROM catalog WHERE id=1").get() as { names: string } | undefined;
if (!savedCatalog) {
  db.prepare("INSERT INTO catalog VALUES (1,?,0)").run(JSON.stringify(defaults));
  db.prepare("INSERT OR IGNORE INTO migrations VALUES (?)").run("master-card-catalog-v2");
} else if (!db.prepare("SELECT 1 FROM migrations WHERE key=?").get("master-card-catalog-v2")) {
  db.prepare("UPDATE catalog SET names=?, revision=revision+1 WHERE id=1")
    .run(JSON.stringify(defaults));
  db.prepare("INSERT INTO migrations VALUES (?)").run("master-card-catalog-v2");
}
export function catalog() {
  if (catalogSnapshot) return { names: { ...defaults, ...catalogSnapshot.names }, revision: catalogSnapshot.revision };
  const row = db.prepare("SELECT names, revision FROM catalog WHERE id=1").get()!;
  return { names: { ...defaults, ...JSON.parse(String(row.names)) }, revision: Number(row.revision) };
}

export async function initializeAdminStorage(): Promise<void> {
  if (!supabaseAdmin) return;
  catalogSnapshot = await initializeAdminData(defaults);
}

const requests = new Map<string, number>();
setInterval(() => requests.clear(), 60_000).unref();

export function management(active: () => number, notify: () => void) {
  const api = express.Router();
  api.use(express.json({ limit: "8kb" }));
  api.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.get("/cards", (_req, res) => { res.json(catalog()); });
  api.post("/offline-start", (req, res) => {
    const id = req.body?.id;
    if (typeof id !== "string" || !/^[\w-]{8,80}$/.test(id)) return void res.sendStatus(400);
    const key = "bot:" + id;
    const n = (requests.get(key) ?? 0) + 1;
    requests.set(key, n);
    if (n > 12) return void res.sendStatus(429);
    count("offline", [id]);
    res.sendStatus(204);
  });
  // Admins sign in with Google; the account's Google e-mail must be in admin_users (migration 0013).
  api.use("/admin", async (req, res, next) => {
    if (req.get("X-Ceki-Admin") !== "1") return void res.sendStatus(403);
    if (!supabaseAdmin) return void res.status(503).json({ error: "Supabase belum dikonfigurasi di server." });
    const key = "admin:" + req.ip;
    const n = (requests.get(key) ?? 0) + 1;
    requests.set(key, n);
    if (n > 120) return void res.sendStatus(429);
    try {
      const authorization = req.get("authorization") ?? "";
      const userId = await verifySupabaseAccessToken(authorization.startsWith("Bearer ") ? authorization.slice(7) : "");
      if (!userId) return void res.sendStatus(401);
      if (!(await isAdminUser(userId))) return void res.sendStatus(403);
      next();
    } catch (error) { next(error); }
  });
  // Store product image. The admin page compresses it to WebP in the browser first;
  // the bytes are checked here and saved to the storage folder (see storage.ts).
  // ?kind=audio for sounds (table actions, soundboard); the file type is checked from its bytes.
  api.post("/admin/upload",
    express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }),
    async (req, res, next) => {
      if (!Buffer.isBuffer(req.body) || !req.body.length) return void res.status(400).json({ error: "Kirim file yang akan diunggah." });
      try {
        const audio = req.query.kind === "audio";
        const folder = typeof req.query.folder === "string" ? req.query.folder : audio ? "sounds" : "store";
        const name = typeof req.query.name === "string" ? req.query.name : audio ? "suara" : "gambar";
        res.status(201).json(await (audio ? saveAudio : saveImage)(req.body, folder, name));
      } catch (error) {
        if (error instanceof UploadError) return void res.status(400).json({ error: error.message });
        next(error);
      }
    });
  api.get("/admin/dashboard", async (_req, res, next) => {
    try {
      const cloudCatalog = supabaseAdmin ? await readCardCatalog() : null;
      if (cloudCatalog) catalogSnapshot = cloudCatalog;
      const cloudStats = await readGameStats();
      if (cloudStats) {
        res.json({ ...catalog(), totals: { online: 0, offline: 0, rooms: 0, finished: 0,
          ...cloudStats.counters, unique: cloudStats.unique, active: active() } });
        return;
      }
    const totals = Object.fromEntries(db.prepare("SELECT * FROM counters").all().map(r => [r.key, r.total]));
    res.json({ ...catalog(), totals: { online: 0, offline: 0, rooms: 0, finished: 0, ...totals,
      unique: db.prepare("SELECT count(*) AS n FROM players").get()!.n, active: active() } });
    } catch (error) { next(error); }
  });
  api.put("/admin/cards", async (req, res, next) => {
    const { names, revision } = req.body ?? {};
    if (!names || !Number.isSafeInteger(revision) || Object.keys(names).length !== CARD_DEFS.length)
      return void res.sendStatus(400);
    const clean: Record<string, string> = {};
    for (const { id } of CARD_DEFS) {
      const value = names[id];
      if (typeof value !== "string" || !value.trim() || value.length > 32 || /[\x00-\x1f]/.test(value))
        return void res.sendStatus(400);
      clean[id] = value.trim();
    }
    try {
      if (supabaseAdmin) {
        const saved = await writeCardCatalog(clean, revision);
        if (!saved) return void res.sendStatus(409);
        catalogSnapshot = saved;
      } else {
        const saved = db.prepare("UPDATE catalog SET names=?, revision=revision+1 WHERE id=1 AND revision=?")
          .run(JSON.stringify(clean), revision);
        if (!saved.changes) return void res.sendStatus(409);
      }
      notify();
      res.json(catalog());
    } catch (error) { next(error); }
  });
  return api;
}
