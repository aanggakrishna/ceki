import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

export type MyAvatar = { style?: string; seed?: string; frame?: string | null; rankRp?: number | null };
export const AVATAR_CHANGED_EVENT = "ceki-avatar-changed";

/** The signed-in player's avatar, frame and Poin Rank; refreshed when they change in Profil. */
export function useMyAvatar(): MyAvatar {
  const [avatar, setAvatar] = useState<MyAvatar>({});
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let alive = true;
    const load = async (userId?: string) => {
      if (!userId) { if (alive) setAvatar({}); return; }
      const [{ data }, rank, frames] = await Promise.all([
        client.from("profiles").select("avatar_style,avatar_seed").eq("id", userId).maybeSingle(),
        client.rpc("get_my_rank"),
        client.rpc("get_my_frames"),
      ]);
      if (!alive || !data) return;
      const rankRow = rank.error ? null : (rank.data as Array<{ rp: number; eligible: boolean }> | null)?.[0];
      const equipped = frames.error ? null : (frames.data as Array<{ frame_code: string; equipped: boolean }> | null)?.find((row) => row.equipped);
      setAvatar({
        style: data.avatar_style ?? undefined,
        seed: data.avatar_seed ?? undefined,
        frame: equipped?.frame_code ?? null,
        rankRp: rankRow?.eligible ? Number(rankRow.rp) : null,
      });
    };
    void client.auth.getSession().then(({ data }) => load(data.session?.user.id));
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
        window.setTimeout(() => { void load(session?.user.id); }, 0);
      }
    });
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<MyAvatar>).detail;
      if (detail) setAvatar((current) => ({ ...current, ...detail }));
    };
    window.addEventListener(AVATAR_CHANGED_EVENT, onChanged);
    return () => { alive = false; data.subscription.unsubscribe(); window.removeEventListener(AVATAR_CHANGED_EVENT, onChanged); };
  }, []);
  return avatar;
}
