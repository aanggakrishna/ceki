export const AVATAR_STYLES = [
  { id: "lorelei-neutral", label: "Ilustrasi" },
  { id: "bottts-neutral", label: "Robot" },
  { id: "adventurer-neutral", label: "Petualang" },
  { id: "fun-emoji", label: "Emoji" },
] as const;

export type AvatarStyleId = (typeof AVATAR_STYLES)[number]["id"];
export type PlayerAvatarOptions = {
  avatar_style?: string | null;
  avatar_seed?: string | null;
  /** Equipped frame code, see lib/frames.ts. */
  frame?: string | null;
  /** Current Poin Rank, used by the "rank" frame. */
  rank_rp?: number | null;
};

const styleLoaders: Record<AvatarStyleId, () => Promise<{ default: unknown }>> = {
  "lorelei-neutral": () => import("@dicebear/styles/lorelei-neutral.json"),
  "bottts-neutral": () => import("@dicebear/styles/bottts-neutral.json"),
  "adventurer-neutral": () => import("@dicebear/styles/adventurer-neutral.json"),
  "fun-emoji": () => import("@dicebear/styles/fun-emoji.json"),
};
const styleCache = new Map<AvatarStyleId, Promise<unknown>>();
const avatarCache = new Map<string, string>();

export async function createPlayerAvatar(styleName: string | null | undefined, seed: string | null | undefined) {
  const styleId: AvatarStyleId = AVATAR_STYLES.some(({ id }) => id === styleName)
    ? styleName as AvatarStyleId
    : "lorelei-neutral";
  const stableSeed = seed?.trim() || "ceki-player";
  const key = `${styleId}:${stableSeed}`;
  const cached = avatarCache.get(key);
  if (cached) return cached;

  let stylePromise = styleCache.get(styleId);
  if (!stylePromise) {
    stylePromise = styleLoaders[styleId]().then(async ({ default: definition }) => {
      const { Style } = await import("@dicebear/core");
      return new Style(definition);
    });
    styleCache.set(styleId, stylePromise);
  }
  const [{ Avatar }, style] = await Promise.all([import("@dicebear/core"), stylePromise]);
  const dataUri = new Avatar(style as never, { seed: stableSeed, size: 128 } as never).toDataUri();
  avatarCache.set(key, dataUri);
  if (avatarCache.size > 300) avatarCache.delete(avatarCache.keys().next().value as string);
  return dataUri;
}

/** Avatar props for a table seat: the profile avatar when known, else a stable face from the seat id. */
export function seatAvatar(player: { id: string; avatarStyle?: string | null; avatarSeed?: string | null; frame?: string | null; rankRp?: number | null } | null | undefined): PlayerAvatarOptions {
  const look = { frame: player?.frame ?? null, rank_rp: player?.rankRp ?? null };
  if (player?.avatarStyle) return { avatar_style: player.avatarStyle, avatar_seed: player.avatarSeed || player.id, ...look };
  return { avatar_style: "lorelei-neutral", avatar_seed: player?.id ?? "ceki-player", ...look };
}

export function randomAvatarSeed() {
  return `ceki-${Math.random().toString(36).slice(2, 10)}`;
}
