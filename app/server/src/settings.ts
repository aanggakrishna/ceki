import { DEFAULT_REACTION_EMOJIS, DEFAULT_TABLE_ACTIONS, DEFAULT_TABLE_SOUNDS, type TableActionDef, type TableActionEffect, type TableSoundDef } from "@ceki/shared";
import { supabaseAdmin } from "./supabase.js";

/**
 * Game-server settings edited in /admin (table app_settings, migration 0013).
 * Values are cached and refreshed every minute; until the first load, and when
 * Supabase is off, the environment or built-in defaults apply.
 */
const DEFAULTS = {
  quick_match_wait_sec: 120,
  disconnect_grace_sec: Math.round((Number(process.env.CEKI_DISCONNECT_GRACE_MS) || 5 * 60_000) / 1000),
  leave_penalty_after_sec: Math.round((Number(process.env.CEKI_LEAVE_PENALTY_AFTER_MS) || 2 * 60_000) / 1000),
  table_action_cooldown_sec: 12,
  spectate_delay_sec: Math.round((Number(process.env.CEKI_SPECTATE_DELAY_MS) || 60_000) / 1000),
  bot_think_ms: 900,
  bot_between_actions_ms: 1100,
  sound_cooldown_sec: 8,
  // Booleans are stored as 1/0 here.
  sounds_enabled: 1,
  action_sounds_enabled: 1,
};
type SettingKey = keyof typeof DEFAULTS;

const DEFAULT_BOT_NAMES = ["Wayan Sari", "Made Satria", "Ayu Purnami", "Komang Dwi", "Ketut Mahendra", "Kadek Pradnyana", "Putu Lestari", "Gede Pramana", "Ni Luh Cempaka", "Nyoman Arta", "Luh Sekar", "I Made Surya"];

let values: Record<SettingKey, number> = { ...DEFAULTS };
let botNames = DEFAULT_BOT_NAMES;
let tableActions = new Map(DEFAULT_TABLE_ACTIONS.map((action) => [action.code, action]));
let reactionEmojis = new Set(DEFAULT_REACTION_EMOJIS);
let tableSounds = new Map(DEFAULT_TABLE_SOUNDS.map((sound) => [sound.code, sound]));
const EFFECTS: TableActionEffect[] = ["none", "shake", "smoke", "ants"];

function setting(key: SettingKey, min: number): number {
  const value = values[key];
  return Number.isFinite(value) ? Math.max(min, value) : DEFAULTS[key];
}

export const gameSettings = {
  quickMatchWaitMs: () => setting("quick_match_wait_sec", 10) * 1000,
  disconnectGraceMs: () => setting("disconnect_grace_sec", 10) * 1000,
  leavePenaltyAfterMs: () => setting("leave_penalty_after_sec", 30) * 1000,
  tableActionCooldownMs: () => setting("table_action_cooldown_sec", 1) * 1000,
  spectateDelayMs: () => setting("spectate_delay_sec", 10) * 1000,
  botThinkMs: () => setting("bot_think_ms", 200),
  botBetweenActionsMs: () => setting("bot_between_actions_ms", 200),
  botNames: () => botNames,
  /** Active table actions from master data (table_actions, migration 0014). */
  tableAction: (code: string): TableActionDef | undefined => tableActions.get(code),
  /** Active emoji reactions from master data (reaction_emojis). */
  isReactionEmoji: (emoji: string) => reactionEmojis.has(emoji),
  /** Active soundboard sound (table_sounds, migration 0015); undefined when sounds are switched off. */
  tableSound: (code: string): TableSoundDef | undefined => values.sounds_enabled ? tableSounds.get(code) : undefined,
  soundCooldownMs: () => setting("sound_cooldown_sec", 1) * 1000,
  actionSoundsEnabled: () => Boolean(values.action_sounds_enabled),
};

async function refresh(): Promise<void> {
  if (!supabaseAdmin) return;
  const [settings, bots, actions, emojis] = await Promise.all([
    supabaseAdmin.from("app_settings").select("key,value").in("key", Object.keys(DEFAULTS)),
    supabaseAdmin.from("bot_names").select("name").eq("is_active", true).order("sort_order"),
    supabaseAdmin.from("table_actions").select("code,title,line,icon,effect").eq("is_active", true),
    supabaseAdmin.from("reaction_emojis").select("emoji").eq("is_active", true),
  ]);
  // sound_path arrives with migration 0015; read it separately so 0014 alone still works.
  const [actionSounds, sounds] = await Promise.all([
    supabaseAdmin.from("table_actions").select("code,sound_path").eq("is_active", true),
    supabaseAdmin.from("table_sounds").select("code,name,sound_path,emoji").eq("is_active", true),
  ]);
  // Missing tables (migration 0014 not applied) keep the built-in lists.
  if (!actions.error) {
    tableActions = new Map((actions.data ?? []).map((row) => [String(row.code), {
      code: String(row.code), title: String(row.title), line: String(row.line), icon: String(row.icon),
      effect: EFFECTS.includes(row.effect as TableActionEffect) ? row.effect as TableActionEffect : "none",
    }]));
  }
  if (!emojis.error) reactionEmojis = new Set((emojis.data ?? []).map((row) => String(row.emoji)));
  if (!actions.error && !actionSounds.error) {
    for (const row of actionSounds.data ?? []) {
      const action = tableActions.get(String(row.code));
      if (action) action.sound_path = row.sound_path ? String(row.sound_path) : null;
    }
  }
  if (!sounds.error) {
    tableSounds = new Map((sounds.data ?? []).map((row) => [String(row.code), {
      code: String(row.code), name: String(row.name), sound_path: String(row.sound_path), emoji: row.emoji ? String(row.emoji) : null,
    }]));
  }
  if (settings.error) throw new Error(`Settings read failed: ${settings.error.message}`);
  const next = { ...DEFAULTS };
  for (const row of settings.data ?? []) {
    const n = typeof row.value === "boolean" ? Number(row.value) : Number(row.value);
    if (row.key in next && Number.isFinite(n)) next[row.key as SettingKey] = n;
  }
  values = next;
  if (!bots.error) {
    const names = (bots.data ?? []).map((row) => String(row.name)).filter(Boolean);
    botNames = names.length ? names : DEFAULT_BOT_NAMES;
  }
}

/** Load once now, then every minute. Errors keep the last good values. */
export function startSettingsRefresh(): void {
  const run = () => void refresh().catch((error: unknown) => console.warn("Settings refresh:", error));
  run();
  setInterval(run, 60_000).unref();
}
