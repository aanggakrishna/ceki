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

/** Largest accepted image. Images are compressed in the browser first, so real files are far smaller. */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
/** Largest accepted sound. Short clips in MP3/M4A are well under this. */
export const MAX_AUDIO_BYTES = 1024 * 1024;

type Signature = { ext: string; matches: (b: Buffer) => boolean };
const ascii = (b: Buffer, start: number, end: number) => b.length >= end ? b.toString("ascii", start, end) : "";
const IMAGE_SIGNATURES: Signature[] = [
  { ext: "webp", matches: (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP" },
  { ext: "png", matches: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 },
  { ext: "jpg", matches: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
];
const AUDIO_SIGNATURES: Signature[] = [
  { ext: "mp3", matches: (b) => ascii(b, 0, 3) === "ID3" },
  // ADTS AAC before MPEG audio: both start with an 11-bit frame sync.
  { ext: "aac", matches: (b) => b.length > 2 && b[0] === 0xff && (b[1]! & 0xf6) === 0xf0 },
  { ext: "mp3", matches: (b) => b.length > 2 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 },
  { ext: "m4a", matches: (b) => ascii(b, 4, 8) === "ftyp" },
  { ext: "ogg", matches: (b) => ascii(b, 0, 4) === "OggS" },
  { ext: "wav", matches: (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WAVE" },
  { ext: "webm", matches: (b) => b.length > 4 && b.readUInt32BE(0) === 0x1a45dfa3 },
];

/** Check the bytes really are WebP, PNG or JPEG (SVG and anything else is refused), then save them. */
export async function saveImage(body: Buffer, folder: string, nameHint: string): Promise<{ path: string; bytes: number }> {
  const kind = IMAGE_SIGNATURES.find((item) => item.matches(body));
  if (!kind) throw new UploadError("File harus berupa gambar WebP, PNG, atau JPG.");
  if (body.length > MAX_UPLOAD_BYTES) throw new UploadError("Gambar terlalu besar setelah dikompres (maks 2 MB).");
  return saveFile(body, folder, nameHint, kind.ext);
}

/** Check the bytes are MP3, M4A/MP4, AAC, OGG, WAV or WebM audio, then save them. */
export async function saveAudio(body: Buffer, folder: string, nameHint: string): Promise<{ path: string; bytes: number }> {
  const kind = AUDIO_SIGNATURES.find((item) => item.matches(body));
  if (!kind) throw new UploadError("File harus berupa suara MP3, M4A, AAC, OGG, WAV, atau WebM.");
  if (body.length > MAX_AUDIO_BYTES) throw new UploadError("File suara terlalu besar (maks 1 MB). Pakai MP3 atau M4A yang pendek.");
  return saveFile(body, folder, nameHint, kind.ext);
}

async function saveFile(body: Buffer, folder: string, nameHint: string, ext: string): Promise<{ path: string; bytes: number }> {
  const safeFolder = folder.replace(/[^a-z0-9-]/g, "") || "uploads";
  const now = new Date();
  const month = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const slug = nameHint.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "gambar";
  const relative = join(safeFolder, month, `${slug}-${randomBytes(4).toString("hex")}.${ext}`);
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
      res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
    },
  }));
  router.use((_req, res) => { res.sendStatus(404); });
  return router;
}
