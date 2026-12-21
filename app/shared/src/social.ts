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
  { code: "dar", name: "Dar", sound_path: "/sounds/dar.m4a", emoji: null },
  { code: "kentut", name: "Kentut", sound_path: "/sounds/kentut.m4a", emoji: null },
  { code: "sus", name: "sus", sound_path: "/sounds/sus.m4a", emoji: null },
  { code: "sayalawan", name: "Saya Lawan", sound_path: "/sounds/sayalawan.m4a", emoji: null },
  { code: "haha", name: "haha", sound_path: "/sounds/haha.m4a", emoji: null },
  { code: "prikitiw", name: "prikitiw", sound_path: "/sounds/prikitiw.m4a", emoji: null },
  { code: "woysantai", name: "woy santai", sound_path: "/sounds/woysantai.m4a", emoji: null },
  { code: "berisik", name: "berisik", sound_path: "/sounds/berisik.m4a", emoji: null },
  { code: "akh", name: "akh", sound_path: "/sounds/akh.m4a", emoji: null },
  { code: "ahanime", name: "ah anime", sound_path: "/sounds/ahanime.m4a", emoji: null },
  { code: "hihuu", name: "Hihuu", sound_path: "/sounds/hihuu.mp3", emoji: "😱" },
];

export const DEFAULT_REACTION_EMOJIS = ["😀", "😂", "😍", "😮", "👏", "🔥", "😭", "😎"];
