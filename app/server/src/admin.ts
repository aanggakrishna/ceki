import express from "express";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CARD_DEFS } from "@ceki/shared";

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
  try {
    increment.run(key);
    for (const id of ids) register.run(createHash("sha256").update(id).digest("hex"));
  } catch (error) {
    console.error("Statistik gagal disimpan", error);
  }
}

const defaults = Object.fromEntries(CARD_DEFS.map(c => [c.id, c.names.local_bali.primary]));
const savedCatalog = db.prepare("SELECT names FROM catalog WHERE id=1").get() as { names: string } | undefined;
if (!savedCatalog) {
  db.prepare("INSERT INTO catalog VALUES (1,?,0)").run(JSON.stringify(defaults));
  db.prepare("INSERT OR IGNORE INTO migrations VALUES (?)").run("swap-ban1-white-flower-v1");
} else if (!db.prepare("SELECT 1 FROM migrations WHERE key=?").get("swap-ban1-white-flower-v1")) {
  const savedNames = JSON.parse(savedCatalog.names) as Record<string, string>;
  [savedNames.ban_1, savedNames.white_flower] = [savedNames.white_flower, savedNames.ban_1];
  db.prepare("UPDATE catalog SET names=?, revision=revision+1 WHERE id=1")
    .run(JSON.stringify(savedNames));
  db.prepare("INSERT INTO migrations VALUES (?)").run("swap-ban1-white-flower-v1");
}
export function catalog() {
  const row = db.prepare("SELECT names, revision FROM catalog WHERE id=1").get()!;
  return { names: { ...defaults, ...JSON.parse(String(row.names)) }, revision: Number(row.revision) };
}

const sessions = new Map<string, number>();
const requests = new Map<string, number>();
setInterval(() => {
  requests.clear();
  for (const [key, expiry] of sessions) if (expiry <= Date.now()) sessions.delete(key);
}, 60_000).unref();

const derive = promisify(scrypt);
const salt = Buffer.from("62086ddaa558745337e82bfa3ed188df", "hex");
const digest = Buffer.from("891bd9879ce8a59b0bff1c3ddf61ebffdecdcb117391dc15f4e12f60df3b601938b8b16e9e056bb7e68ebda75c25b096d7010193cb840f947b2b8be98f02ae81", "hex");
const ttl = 8 * 3600_000;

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
  api.use("/admin", (req, res, next) => {
    if (req.get("X-Ceki-Admin") !== "1") return void res.sendStatus(403);
    next();
  });
  api.post("/admin/login", async (req, res, next) => {
    const key = "login:" + req.ip;
    const n = (requests.get(key) ?? 0) + 1;
    requests.set(key, n);
    if (n > 8) return void res.sendStatus(429);
    const { username, password } = req.body ?? {};
    if (typeof password !== "string" || password.length > 128) return void res.sendStatus(401);
    try {
      const hash = await derive(password, salt, digest.length) as Buffer;
      if (!timingSafeEqual(hash, digest) || username !== "superadmin") return void res.sendStatus(401);
      requests.delete(key);
      const token = randomBytes(32).toString("hex");
      sessions.set(token, Date.now() + ttl);
      res.cookie("ceki_admin", token, { httpOnly: true, sameSite: "strict", path: "/api/admin",
        secure: req.secure || req.get("x-forwarded-proto") === "https", maxAge: ttl });
      res.sendStatus(204);
    } catch (error) { next(error); }
  });
  api.use("/admin", (req, res, next) => {
    const token = req.headers.cookie?.match(/(?:^|;\s*)ceki_admin=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (!token || (sessions.get(token) ?? 0) <= Date.now()) return void res.sendStatus(401);
    res.locals.token = token;
    next();
  });
  api.post("/admin/logout", (_req, res) => {
    sessions.delete(res.locals.token);
    res.clearCookie("ceki_admin", { path: "/api/admin" });
    res.sendStatus(204);
  });
  api.get("/admin/dashboard", (_req, res) => {
    const totals = Object.fromEntries(db.prepare("SELECT * FROM counters").all().map(r => [r.key, r.total]));
    res.json({ ...catalog(), totals: { online: 0, offline: 0, rooms: 0, finished: 0, ...totals,
      unique: db.prepare("SELECT count(*) AS n FROM players").get()!.n, active: active() } });
  });
  api.put("/admin/cards", (req, res) => {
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
    const saved = db.prepare("UPDATE catalog SET names=?, revision=revision+1 WHERE id=1 AND revision=?")
      .run(JSON.stringify(clean), revision);
    if (!saved.changes) return void res.sendStatus(409);
    notify();
    res.json(catalog());
  });
  return api;
}
