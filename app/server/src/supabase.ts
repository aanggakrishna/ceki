import { createClient } from "@supabase/supabase-js";
import { config as loadDotEnv } from "dotenv";
import { resolve } from "node:path";
import type { FullGameState } from "@ceki/shared";

// npm workspace scripts execute with app/server as their working directory.
loadDotEnv({ path: resolve(process.cwd(), "../.env") });

const url = process.env.SUPABASE_URL?.trim();
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

if (Boolean(url) !== Boolean(serviceRoleKey)) {
  throw new Error("Set both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, or leave both empty.");
}

export const supabaseAdmin = url && serviceRoleKey
  ? createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    })
  : null;

export async function verifySupabaseAccessToken(token: unknown): Promise<string | null> {
  if (!supabaseAdmin) return null;
  if (typeof token !== "string" || token.length < 20 || token.length > 8192) return null;
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  return error ? null : data.user?.id ?? null;
}

export type PersistedRoom = {
  code: string;
  state: FullGameState;
  rematchRoomCode?: string;
};

export type CatalogSnapshot = { names: Record<string, string>; revision: number };

export async function readCardCatalog(): Promise<CatalogSnapshot | null> {
  if (!supabaseAdmin) return null;
  const { data, error } = await supabaseAdmin
    .from("card_catalog")
    .select("names,revision")
    .eq("id", true)
    .maybeSingle();
  if (error) throw new Error(`Supabase card catalog read failed: ${error.message}`);
  if (!data) return null;
  return { names: data.names as Record<string, string>, revision: Number(data.revision) };
}

export async function initializeCardCatalog(names: Record<string, string>): Promise<CatalogSnapshot> {
  if (!supabaseAdmin) return { names, revision: 0 };
  const { data, error } = await supabaseAdmin
    .from("card_catalog")
    .insert({ id: true, names, revision: 0 })
    .select("names,revision")
    .single();
  if (error) {
    const existing = await readCardCatalog();
    if (existing) return existing;
    throw new Error(`Supabase card catalog initialize failed: ${error.message}`);
  }
  return { names: data.names as Record<string, string>, revision: Number(data.revision) };
}

export async function initializeAdminData(names: Record<string, string>): Promise<CatalogSnapshot | null> {
  if (!supabaseAdmin) return null;
  const current = await readCardCatalog();
  return current ?? initializeCardCatalog(names);
}

export async function writeCardCatalog(
  names: Record<string, string>,
  expectedRevision: number,
): Promise<CatalogSnapshot | null> {
  if (!supabaseAdmin) return null;
  const { data, error } = await supabaseAdmin
    .from("card_catalog")
    .update({ names, revision: expectedRevision + 1, updated_at: new Date().toISOString() })
    .eq("id", true)
    .eq("revision", expectedRevision)
    .select("names,revision")
    .maybeSingle();
  if (error) throw new Error(`Supabase card catalog save failed: ${error.message}`);
  if (!data) return null;
  return { names: data.names as Record<string, string>, revision: Number(data.revision) };
}

export async function recordGameStat(metric: "rooms" | "online" | "offline" | "finished", playerHashes: string[]): Promise<void> {
  if (!supabaseAdmin) return;
  const { error } = await supabaseAdmin.rpc("record_game_stat", {
    p_metric: metric,
    p_player_hashes: playerHashes,
  });
  if (error) throw new Error(`Supabase stats update failed: ${error.message}`);
}

export async function readGameStats(): Promise<{ counters: Record<string, number>; unique: number } | null> {
  if (!supabaseAdmin) return null;
  const [{ data: counters, error: countersError }, { count: unique, error: playersError }] = await Promise.all([
    supabaseAdmin.from("game_counters").select("key,total"),
    supabaseAdmin.from("game_players").select("player_hash", { count: "exact", head: true }),
  ]);
  if (countersError) throw new Error(`Supabase counters read failed: ${countersError.message}`);
  if (playersError) throw new Error(`Supabase player stats read failed: ${playersError.message}`);
  return {
    counters: Object.fromEntries((counters ?? []).map((row) => [row.key, Number(row.total)])),
    unique: unique ?? 0,
  };
}

export async function recordOnlineGameHistory(roomCode: string, state: FullGameState): Promise<void> {
  if (!supabaseAdmin) return;
  const humans = state.players.filter((player) => player.kind === "human");
  if (!humans.length) return;
  const gameKey = `online:${roomCode}`;
  const rows = humans.map((player) => ({
    user_id: player.id,
    game_key: gameKey,
    mode: "online",
    room_code: roomCode,
    outcome: state.result === "Nyapih" ? "Nyapih"
      : player.id === state.winnerId ? state.result ?? "Ngambah" : "Kalah",
    opponent_count: Math.max(0, state.players.length - 1),
    opponents: state.players.filter((opponent) => opponent.id !== player.id).map((opponent) => opponent.name),
    mecari_reached: Boolean(state.challengeModes?.[player.id]?.mecari),
    nyaga_reached: Boolean(state.challengeModes?.[player.id]?.nyaga),
  }));
  const { error } = await supabaseAdmin.from("game_history").upsert(rows, {
    onConflict: "user_id,game_key",
    ignoreDuplicates: true,
  });
  if (error) throw new Error(`Supabase game history save failed (${roomCode}): ${error.message}`);
}

export async function saveRoomSnapshot(room: PersistedRoom): Promise<void> {
  if (!supabaseAdmin) return;
  const { state } = room;
  const members = state.players.map((player, seat) => ({
    user_id: player.kind === "human" ? player.id : null,
    seat,
    display_name: player.name,
    player_kind: player.kind,
  }));
  const { error } = await supabaseAdmin.rpc("save_game_room", {
    p_code: room.code,
    p_owner_id: state.ownerId,
    p_room_name: state.roomName || state.players.find((p) => p.id === state.ownerId)?.name || room.code,
    p_visibility: state.visibility,
    p_phase: state.phase,
    p_max_players: state.maxPlayers,
    p_state: state,
    p_rematch_room_code: room.rematchRoomCode ?? null,
    p_members: members,
  });
  if (error) throw new Error(`Supabase room save failed (${room.code}): ${error.message}`);
}

export async function deleteRoomSnapshot(code: string): Promise<void> {
  if (!supabaseAdmin) return;
  const { error } = await supabaseAdmin.rpc("delete_game_room", { p_code: code });
  if (error) throw new Error(`Supabase room delete failed (${code}): ${error.message}`);
}

export async function loadRoomSnapshots(): Promise<PersistedRoom[]> {
  if (!supabaseAdmin) return [];
  const { error: cleanupError } = await supabaseAdmin
    .from("game_rooms")
    .delete()
    .lte("expires_at", new Date().toISOString());
  if (cleanupError) throw new Error(`Supabase room cleanup failed: ${cleanupError.message}`);

  const { data, error } = await supabaseAdmin
    .from("game_rooms")
    .select("code,state,rematch_room_code")
    .gt("expires_at", new Date().toISOString());
  if (error) throw new Error(`Supabase room restore failed: ${error.message}`);

  return (data ?? []).flatMap((row) => {
    const state = row.state as FullGameState | null;
    if (!state || !Array.isArray(state.players) || !state.phase) return [];
    const reconnectedState: FullGameState = {
      ...state,
      players: state.players.map((player) => ({
        ...player,
        connected: player.kind === "human" ? false : player.connected,
      })),
    };
    return [{
      code: row.code,
      state: reconnectedState,
      rematchRoomCode: row.rematch_room_code ?? undefined,
    }];
  });
}
