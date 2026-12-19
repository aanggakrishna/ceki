import type { TableActionDef } from "./types.js";

/**
 * Built-in table actions and emoji reactions. Master data in Supabase
 * (migration 0014) replaces these once loaded; they stay as the fallback
 * for offline play and when the database is unavailable.
 */
export const DEFAULT_TABLE_ACTIONS: TableActionDef[] = [
  { code: "shake", title: "Goncangkan meja", line: "Waduh, mejanya bergoyang!", icon: "shake", effect: "shake" },
  { code: "coffee", title: "Nitip kopi", line: "Ada yang nitip kopi untuk meja!", icon: "coffee", effect: "none" },
  { code: "cigarette", title: "Nitip rokok", line: "Rokoknya datang, jangan lupa santai!", icon: "cigarette", effect: "smoke" },
  { code: "rice", title: "Nitip nasi", line: "Nasi hangat datang untuk pemain!", icon: "bowl", effect: "none" },
  { code: "tingle", title: "Kesemutan", line: "Aduh, kaki kesemutan! Goyang dulu sebentar.", icon: "run", effect: "ants" },
];

export const DEFAULT_REACTION_EMOJIS = ["😀", "😂", "😍", "😮", "👏", "🔥", "😭", "😎"];
