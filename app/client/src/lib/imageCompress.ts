/**
 * Shrink an image in the browser before upload: scale it down to fit `maxWidth`×`maxHeight`
 * and re-encode it as WebP (JPEG or PNG if the browser cannot encode WebP).
 * SVG files are drawn to a canvas too, so only raster images reach the server.
 */
export type CompressedImage = { blob: Blob; width: number; height: number; originalBytes: number };

export const IMAGE_LIMITS = {
  card_back: { maxWidth: 400, maxHeight: 864 },
  table: { maxWidth: 1280, maxHeight: 800 },
  frame: { maxWidth: 512, maxHeight: 512 },
} as const;

const QUALITY = 0.82;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Gambar tidak bisa dibaca.")); };
    image.src = url;
  });
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function hasTransparency(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  const { data } = ctx.getImageData(0, 0, width, height);
  for (let i = 3; i < data.length; i += 16) if (data[i]! < 250) return true;
  return false;
}

export async function compressImage(file: File, limits: { maxWidth: number; maxHeight: number }): Promise<CompressedImage> {
  if (!file.type.startsWith("image/")) throw new Error("Pilih file gambar.");
  const image = await loadImage(file);
  const sourceWidth = image.naturalWidth || limits.maxWidth;
  const sourceHeight = image.naturalHeight || limits.maxHeight;
  const scale = Math.min(1, limits.maxWidth / sourceWidth, limits.maxHeight / sourceHeight);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Browser ini tidak bisa mengompres gambar.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);

  // WebP keeps transparency and is the smallest. Safari may return PNG instead,
  // so fall back to JPEG for opaque images.
  let blob = await toBlob(canvas, "image/webp", QUALITY);
  if (!blob || blob.type !== "image/webp") {
    blob = hasTransparency(ctx, width, height) ? await toBlob(canvas, "image/png") : await toBlob(canvas, "image/jpeg", QUALITY);
  }
  if (!blob) throw new Error("Gambar gagal dikompres.");
  return { blob, width, height, originalBytes: file.size };
}

export function formatBytes(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
