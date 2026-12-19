import express from "express";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

/**
 * Uploaded files (store product images) on the server's disk.
 * Docker mounts the host folder at /var/www/html/storage (compose.yaml);
 * outside production a local folder is used so `npm run dev` works.
 * Files are served at /storage/<path>.
 */
export const STORAGE_DIR = resolve(process.env.CEKI_STORAGE_DIR
  || (process.env.NODE_ENV === "production" ? "/var/www/html/storage" : ".ceki-storage"));
export const STORAGE_URL_PREFIX = "/storage";

/** Largest accepted upload. Images are compressed in the browser first, so real files are far smaller. */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

const SIGNATURES: { type: string; ext: string; matches: (b: Buffer) => boolean }[] = [
  { type: "image/webp", ext: "webp", matches: (b) => b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP" },
  { type: "image/png", ext: "png", matches: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 },
  { type: "image/jpeg", ext: "jpg", matches: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
];

/** Check the bytes really are WebP, PNG or JPEG (SVG and anything else is refused), then save them. */
export async function saveImage(body: Buffer, folder: string, nameHint: string): Promise<{ path: string; bytes: number }> {
  const kind = SIGNATURES.find((item) => item.matches(body));
  if (!kind) throw new UploadError("File harus berupa gambar WebP, PNG, atau JPG.");
  if (body.length > MAX_UPLOAD_BYTES) throw new UploadError("Gambar terlalu besar setelah dikompres (maks 2 MB).");
  const safeFolder = folder.replace(/[^a-z0-9-]/g, "") || "uploads";
  const now = new Date();
  const month = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const slug = nameHint.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "gambar";
  const relative = join(safeFolder, month, `${slug}-${randomBytes(4).toString("hex")}.${kind.ext}`);
  const dir = join(STORAGE_DIR, safeFolder, month);
  await mkdir(dir, { recursive: true, mode: 0o755 });
  const file = join(STORAGE_DIR, relative);
  // World-readable so a web server on the host (e.g. nginx on /var/www/html) can serve it too.
  await writeFile(file, body, { mode: 0o644, flag: "wx" });
  await chmod(file, 0o644);
  return { path: `${STORAGE_URL_PREFIX}/${relative.split("\\").join("/")}`, bytes: body.length };
}

export class UploadError extends Error {}

/** Static files under /storage with long caching; missing files return 404 instead of the app page. */
export function storageRoutes() {
  const router = express.Router();
  router.use(express.static(STORAGE_DIR, {
    index: false,
    dotfiles: "deny",
    fallthrough: true,
    setHeaders: (res) => {
      // File names include a random part, so a new upload always gets a new URL.
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    },
  }));
  router.use((_req, res) => { res.sendStatus(404); });
  return router;
}
