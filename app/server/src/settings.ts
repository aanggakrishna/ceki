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
};
type SettingKey = keyof typeof DEFAULTS;

const DEFAULT_BOT_NAMES = ["Wayan Sari", "Made Satria", "Ayu Purnami", "Komang Dwi", "Ketut Mahendra", "Kadek Pradnyana", "Putu Lestari", "Gede Pramana", "Ni Luh Cempaka", "Nyoman Arta", "Luh Sekar", "I Made Surya"];

let values: Record<SettingKey, number> = { ...DEFAULTS };
let botNames = DEFAULT_BOT_NAMES;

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
};

async function refresh(): Promise<void> {
  if (!supabaseAdmin) return;
  const [settings, bots] = await Promise.all([
    supabaseAdmin.from("app_settings").select("key,value").in("key", Object.keys(DEFAULTS)),
    supabaseAdmin.from("bot_names").select("name").eq("is_active", true).order("sort_order"),
  ]);
  if (settings.error) throw new Error(`Settings read failed: ${settings.error.message}`);
  const next = { ...DEFAULTS };
  for (const row of settings.data ?? []) {
    const n = Number(row.value);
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
