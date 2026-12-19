import type { TableActionDef, TableSoundDef } from "./types.js";

/**
 * Built-in table actions and emoji reactions. Master data in Supabase
 * (migration 0014) replaces these once loaded; they stay as the fallback
 * for offline play and when the database is unavailable.
 */
export const DEFAULT_TABLE_ACTIONS: TableActionDef[] = [
  { code: "shake", title: "Goncangkan meja", line: "Waduh, mejanya bergoyang!", icon: "shake", effect: "shake", sound_path: "/sounds/gemuruh.mp3" },
  { code: "coffee", title: "Nitip kopi", line: "Ada yang nitip kopi untuk meja!", icon: "coffee", effect: "none", sound_path: "/sounds/ting.mp3" },
  { code: "cigarette", title: "Nitip rokok", line: "Rokoknya datang, jangan lupa santai!", icon: "cigarette", effect: "smoke" },
  { code: "rice", title: "Nitip nasi", line: "Nasi hangat datang untuk pemain!", icon: "bowl", effect: "none" },
  { code: "tingle", title: "Kesemutan", line: "Aduh, kaki kesemutan! Goyang dulu sebentar.", icon: "run", effect: "ants" },
];

/** Soundboard sounds shipped with the app (client/public/sounds). */
export const DEFAULT_TABLE_SOUNDS: TableSoundDef[] = [
  { code: "gong", name: "Gong", sound_path: "/sounds/gong.mp3", emoji: "🔔" },
  { code: "kulkul", name: "Kulkul", sound_path: "/sounds/kulkul.mp3", emoji: "🪵" },
  { code: "tepuk", name: "Tepuk tangan", sound_path: "/sounds/tepuk.mp3", emoji: "👏" },
  { code: "ting", name: "Ting!", sound_path: "/sounds/ting.mp3", emoji: "✨" },
  { code: "tadaa", name: "Tadaa", sound_path: "/sounds/tadaa.mp3", emoji: "🎉" },
];

export const DEFAULT_REACTION_EMOJIS = ["😀", "😂", "😍", "😮", "👏", "🔥", "😭", "😎"];
