import { useEffect, useState } from "react";
import { supabase } from "./supabase";

/** Defaults match migration 0013; the database values replace them once loaded. */
export const SETTING_DEFAULTS = {
  rp_win_per_opponent: 10,
  rp_ngandang_per_opponent: 15,
  rp_first_win_multiplier: 2,
  rp_draw: 2,
  rp_loss: 8,
  rp_loss_protected_below: 500,
  rp_mecari_bonus: 2,
  rp_nyaga_bonus: 2,
  rp_repeat_limit: 5,
  rp_leave_penalty: 1,
  leave_penalty_after_sec: 120,
  checkin_base: 10,
  store_enabled: true as boolean,
  sounds_enabled: true as boolean,
  action_sounds_enabled: true as boolean,
  sound_cooldown_sec: 8,
  sound_volume_percent: 80,
  sound_max_duration_sec: 6,
};
export type PublicSettings = typeof SETTING_DEFAULTS;

let cached: PublicSettings | null = null;
let pending: Promise<PublicSettings> | null = null;

function load(): Promise<PublicSettings> {
  pending ??= (async () => {
    const next = { ...SETTING_DEFAULTS } as Record<string, number | boolean>;
    if (supabase) {
      const { data } = await supabase.rpc("get_public_settings");
      for (const row of (data ?? []) as Array<{ key: string; value: unknown }>) {
        if (row.key in next && (typeof row.value === "number" || typeof row.value === "boolean")) next[row.key] = row.value;
      }
    }
    cached = next as PublicSettings;
    return cached;
  })().catch(() => ({ ...SETTING_DEFAULTS }));
  return pending;
}

/** Rule values shown to players (rules text, reward labels). */
export function usePublicSettings(): PublicSettings {
  const [settings, setSettings] = useState<PublicSettings>(() => cached ?? SETTING_DEFAULTS);
  useEffect(() => {
    let alive = true;
    void load().then((value) => { if (alive) setSettings(value); });
    return () => { alive = false; };
  }, []);
  return settings;
}
