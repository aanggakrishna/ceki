export const LOGO_URL = "/ceki-logo.png";
export const SITE_URL = "https://cekibali.web.id/";

export type ShareOutcome = "shared" | "cancelled" | "unsupported";
export type ShareStatus = {
  /** Big line, e.g. "Menang Ngandang!" */
  headline: string;
  /** Small line above the headline, e.g. player name. */
  eyebrow?: string;
  /** Short facts shown as chips. */
  facts?: string[];
  text: string;
  url: string;
};

let logoBlob: Promise<Blob | null> | null = null;
function loadLogoBlob() {
  logoBlob ??= fetch(LOGO_URL).then((response) => (response.ok ? response.blob() : null)).catch(() => null);
  return logoBlob;
}

/**
 * Fetch the logo ahead of time: browsers only open the share sheet shortly
 * after a tap, so the file must already be in memory when the player taps.
 */
export function preloadShareAssets() {
  void loadLogoBlob();
}

export async function logoFile(): Promise<File | null> {
  const blob = await loadLogoBlob();
  return blob ? new File([blob], "ceki-bali.png", { type: "image/png" }) : null;
}

function canShareFiles(files: File[]) {
  try {
    return typeof navigator.canShare === "function" && navigator.canShare({ files });
  } catch {
    return false;
  }
}

/** Native share sheet with an image attached when the browser supports files. */
export async function nativeShare(data: { title: string; text: string; url: string; file?: File | null }): Promise<ShareOutcome> {
  if (typeof navigator.share !== "function") return "unsupported";
  try {
    if (data.file && canShareFiles([data.file])) {
      // Many apps drop `url` when a file is attached, so keep the link in the text.
      await navigator.share({ title: data.title, text: `${data.text}\n${data.url}`, files: [data.file] });
    } else {
      await navigator.share({ title: data.title, text: data.text, url: data.url });
    }
    return "shared";
  } catch (error) {
    return error instanceof DOMException && error.name === "AbortError" ? "cancelled" : "unsupported";
  }
}

export function socialShareLinks(text: string, url: string) {
  const t = encodeURIComponent(text);
  const u = encodeURIComponent(url);
  return [
    { id: "whatsapp", label: "WhatsApp", href: `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}` },
    { id: "facebook", label: "Facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${u}&quote=${t}` },
    { id: "x", label: "X", href: `https://twitter.com/intent/tweet?text=${t}&url=${u}` },
    { id: "telegram", label: "Telegram", href: `https://t.me/share/url?url=${u}&text=${t}` },
  ];
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, size: number, font: (px: number) => string) {
  let px = size;
  ctx.font = font(px);
  while (px > 28 && ctx.measureText(text).width > maxWidth) {
    px -= 4;
    ctx.font = font(px);
  }
  return px;
}

/** Square status card (1080×1080) with the Ceki logo, ready for Instagram, WhatsApp status, etc. */
export async function buildStatusImage(status: ShareStatus): Promise<File | null> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const background = ctx.createRadialGradient(540, 380, 60, 540, 540, 820);
  background.addColorStop(0, "#1f6d46");
  background.addColorStop(0.55, "#0f4027");
  background.addColorStop(1, "#06190f");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 1080, 1080);
  ctx.strokeStyle = "rgba(215,182,91,.6)";
  ctx.lineWidth = 3;
  roundRect(ctx, 36, 36, 1008, 1008, 40);
  ctx.stroke();

  const logo = await loadImage(LOGO_URL);
  if (logo) ctx.drawImage(logo, 290, 70, 500, 500);

  ctx.textAlign = "center";
  ctx.fillStyle = "#68d5aa";
  ctx.font = "700 30px 'Plus Jakarta Sans', Arial, sans-serif";
  ctx.fillText((status.eyebrow ?? "CEKI BALI").toUpperCase(), 540, 630);
  ctx.fillStyle = "#fff0cf";
  fitText(ctx, status.headline, 920, 88, (px) => `700 ${px}px Lora, Georgia, serif`);
  ctx.fillText(status.headline, 540, 730);

  const facts = (status.facts ?? []).slice(0, 4);
  if (facts.length) {
    ctx.font = "600 30px 'Plus Jakarta Sans', Arial, sans-serif";
    const widths = facts.map((fact) => ctx.measureText(fact).width + 56);
    const gap = 18;
    let total = widths.reduce((sum, width) => sum + width, 0) + gap * (facts.length - 1);
    const scale = total > 960 ? 960 / total : 1;
    total *= scale;
    let x = 540 - total / 2;
    facts.forEach((fact, index) => {
      const width = widths[index]! * scale;
      ctx.fillStyle = "rgba(232,195,106,.16)";
      roundRect(ctx, x, 790, width, 64, 32);
      ctx.fill();
      ctx.strokeStyle = "rgba(232,195,106,.55)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "#f3dfad";
      ctx.font = `600 ${Math.round(30 * scale)}px 'Plus Jakarta Sans', Arial, sans-serif`;
      ctx.fillText(fact, x + width / 2, 833);
      x += width + gap * scale;
    });
  }

  ctx.fillStyle = "#e8c36a";
  roundRect(ctx, 340, 920, 400, 72, 36);
  ctx.fill();
  ctx.fillStyle = "#122a22";
  ctx.font = "700 32px 'Plus Jakarta Sans', Arial, sans-serif";
  ctx.fillText("cekibali.web.id", 540, 967);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  return blob ? new File([blob], "status-ceki-bali.png", { type: "image/png" }) : null;
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
