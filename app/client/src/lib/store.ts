import { useEffect, useState } from "react";
import { supabase } from "./supabase";

export const COSMETICS_CHANGED_EVENT = "ceki-cosmetics-changed";

export type Rarity = "common" | "rare" | "epic" | "legendary";
export const RARITY_LABEL: Record<Rarity, string> = { common: "Biasa", rare: "Langka", epic: "Epik", legendary: "Legendaris" };
export type ItemType = "card_back" | "frame" | "table";
export const ITEM_TYPE_LABEL: Record<ItemType, string> = { card_back: "Motif kartu", frame: "Bingkai avatar", table: "Tema meja" };

const generatedAssetFallbacks: Record<string, string> = {
  "/store/cover-bali-klasik.svg": "/store/cover-bali-klasik.webp",
  "/store/cover-bali-modern.svg": "/store/cover-bali-modern.webp",
  "/store/cover-bali-8bit.svg": "/store/cover-bali-8bit.webp",
  "/store/cover-bali-minimal.svg": "/store/cover-bali-minimal.webp",
  "/store/cover-bali-abstrak.svg": "/store/cover-bali-abstrak.webp",
  "/store/table-jati.svg": "/store/table-bali-klasik.webp",
  "/store/table-segara.svg": "/store/table-bali-modern.webp",
  "/store/table-pura-malam.svg": "/store/table-bali-abstrak.webp",
};
const generatedFrameFallbacks: Record<string, string> = {
  "shop-bingkai-bali-klasik": "/store/frame-bali-klasik.webp",
  "shop-bingkai-bali-modern": "/store/frame-bali-modern.webp",
  "shop-bingkai-bali-8bit": "/store/frame-bali-8bit.webp",
  "shop-bingkai-bali-minimal": "/store/frame-bali-minimal.webp",
  "shop-bingkai-bali-abstrak": "/store/frame-bali-abstrak.webp",
};

/**
 * Image URL for a product. Uploads are saved by the game server under /storage/…,
 * seed images ship with the app under /store/…, and full URLs are used as is.
 * A bare relative path is treated as a file inside /storage.
 */
export function storeImageUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (generatedAssetFallbacks[path]) return generatedAssetFallbacks[path];
  if (path.startsWith("/") || /^https?:\/\//.test(path)) return path;
  return `/storage/${path.replace(/^\.?\/+/, "")}`;
}

export type FrameStyle = { color: string; style: "solid" | "double" | "glow" | "spin" | "shimmer" | "spin-glow" | "fire" | "pixel"; imagePath: string | null };
// Keep generated frame art available even when the store RPC is unavailable or
// an older database function returns no catalog rows.
let frameStyles: Map<string, FrameStyle> | null = new Map(Object.entries(generatedFrameFallbacks).map(([code, imagePath]) => [code, {
  color: "#e2c27c",
  style: "glow" as const,
  imagePath,
}]));
let frameStylesPromise: Promise<Map<string, FrameStyle>> | null = null;
const frameListeners = new Set<() => void>();

/** Ring colour and style of every store frame, loaded once per page. */
export function loadShopFrameStyles(force = false): Promise<Map<string, FrameStyle>> {
  if (!force && frameStylesPromise) return frameStylesPromise;
  frameStylesPromise = (async () => {
    const map = new Map(frameStyles ?? []);
    if (supabase) {
      const { data } = await supabase.rpc("get_store_frame_styles");
      for (const row of (data ?? []) as Array<{ item_code: string; accent_color: string; frame_style: FrameStyle["style"]; image_path: string | null }>) {
        map.set(row.item_code, {
          color: row.accent_color,
          style: row.frame_style,
          imagePath: row.image_path ?? generatedFrameFallbacks[row.item_code] ?? null,
        });
      }
    }
    frameStyles = map;
    frameListeners.forEach((listener) => listener());
    return map;
  })().catch(() => new Map());
  return frameStylesPromise;
}

/** Style for a "shop-…" frame code; null for other codes or until loaded. */
export function useShopFrameStyle(code: string | null | undefined): FrameStyle | null {
  const isShop = Boolean(code?.startsWith("shop-"));
  const [, setVersion] = useState(0);
  useEffect(() => {
    if (!isShop) return;
    const listener = () => setVersion((v) => v + 1);
    frameListeners.add(listener);
    void loadShopFrameStyles();
    return () => { frameListeners.delete(listener); };
  }, [isShop]);
  return isShop ? frameStyles?.get(code!) ?? null : null;
}

/**
 * Apply the signed-in player's card back and table theme to this device:
 * CSS variables on <html>, read by .card.back and .table in redesign.css.
 */
export function useApplyCosmetics(): void {
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    const root = document.documentElement;
    const apply = (cardBack: string | null, table: string | null) => {
      const back = storeImageUrl(cardBack);
      const felt = storeImageUrl(table);
      if (back) root.style.setProperty("--card-back-image", `url("${back}")`); else root.style.removeProperty("--card-back-image");
      if (felt) root.style.setProperty("--table-theme-image", `url("${felt}")`); else root.style.removeProperty("--table-theme-image");
      root.classList.toggle("has-card-back", Boolean(back));
      root.classList.toggle("has-table-theme", Boolean(felt));
    };
    let alive = true;
    const load = async () => {
      const { data: session } = await client.auth.getSession();
      if (!session.session) { apply(null, null); return; }
      const { data, error } = await client.rpc("get_my_cosmetics");
      if (!alive || error) return;
      const row = (data as Array<{ card_back_image: string | null; table_image: string | null }> | null)?.[0];
      apply(row?.card_back_image ?? null, row?.table_image ?? null);
    };
    void load();
    const { data } = client.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") window.setTimeout(() => void load(), 0);
    });
    const onChange = () => void load();
    window.addEventListener(COSMETICS_CHANGED_EVENT, onChange);
    return () => { alive = false; data.subscription.unsubscribe(); window.removeEventListener(COSMETICS_CHANGED_EVENT, onChange); };
  }, []);
}
