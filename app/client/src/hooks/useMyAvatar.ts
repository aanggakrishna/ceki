import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

export type MyAvatar = { style?: string; seed?: string };
export const AVATAR_CHANGED_EVENT = "ceki-avatar-changed";

/** The signed-in player's avatar from their profile; refreshed when it is changed in Profil. */
export function useMyAvatar(): MyAvatar {
  const [avatar, setAvatar] = useState<MyAvatar>({});
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let alive = true;
    const load = async (userId?: string) => {
      if (!userId) { if (alive) setAvatar({}); return; }
      const { data } = await client.from("profiles").select("avatar_style,avatar_seed").eq("id", userId).maybeSingle();
      if (alive && data) setAvatar({ style: data.avatar_style ?? undefined, seed: data.avatar_seed ?? undefined });
    };
    void client.auth.getSession().then(({ data }) => load(data.session?.user.id));
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
        window.setTimeout(() => { void load(session?.user.id); }, 0);
      }
    });
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<MyAvatar>).detail;
      if (detail) setAvatar(detail);
    };
    window.addEventListener(AVATAR_CHANGED_EVENT, onChanged);
    return () => { alive = false; data.subscription.unsubscribe(); window.removeEventListener(AVATAR_CHANGED_EVENT, onChanged); };
  }, []);
  return avatar;
}
