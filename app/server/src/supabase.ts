import { createClient } from "@supabase/supabase-js";
import { config as loadDotEnv } from "dotenv";
import { resolve } from "node:path";
import type { FullGameState, RankMatchResult, ReplayAction } from "@ceki/shared";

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

/** Deal plus moves of the game in progress, for live spectating and the final replay. */
export type ReplaySnapshot = { initial: FullGameState; actions: ReplayAction[]; startedAt: number };

export type PersistedRoom = {
  code: string;
  state: FullGameState;
  rematchRoomCode?: string;
  replay?: ReplaySnapshot | null;
};

/**
 * The replay log rides along in the room's state JSON under this key, so it
 * survives a server restart without another table or extra writes. The column
 * is server-only (RLS revokes client access), like the hands it already holds.
 */
const REPLAY_KEY = "__replay";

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

/**
 * Store a finished online match in every human's history and apply Poin Rank.
 * The database decides who is ranked and how much RP changes (record_online_match,
 * migration 0011). Recording the same matchId twice returns the first result.
 * A null matchId (rooms saved before match ids existed) stores history without RP.
 */
export async function recordOnlineMatch(
  matchId: string | null,
  roomCode: string,
  state: FullGameState,
  /** Humans who were offline long enough during the game to count as having left. */
  leftIds: ReadonlySet<string>,
): Promise<Map<string, RankMatchResult>> {
  const results = new Map<string, RankMatchResult>();
  if (!supabaseAdmin || !state.players.some((player) => player.kind === "human")) return results;
  const players = state.players.map((player) => ({
    id: player.id,
    name: player.name,
    kind: player.kind,
    mecari: Boolean(state.challengeModes?.[player.id]?.mecari),
    nyaga: Boolean(state.challengeModes?.[player.id]?.nyaga),
    // The SQL reads "connected = false" as "left the game".
    connected: !leftIds.has(player.id),
  }));
  const { data, error } = await supabaseAdmin.rpc("record_online_match", {
    p_match_id: matchId,
    p_room_code: roomCode,
    p_result: state.result ?? null,
    p_winner_id: state.winnerId,
    p_players: players,
  });
  if (error) throw new Error(`Supabase match record failed (${roomCode}): ${error.message}`);
  for (const row of (data ?? []) as Array<{
    player_id: string; is_ranked: boolean; match_outcome: RankMatchResult["outcome"];
    rp_delta: number; rp_from: number | null; rp_to: number | null; notes: string[] | null;
  }>) {
    results.set(row.player_id, {
      matchId,
      ranked: row.is_ranked,
      outcome: row.match_outcome,
      delta: Number(row.rp_delta) || 0,
      rpBefore: row.rp_from == null ? null : Number(row.rp_from),
      rpAfter: row.rp_to == null ? null : Number(row.rp_to),
      reasons: row.notes ?? [],
    });
    seatCosmeticsCache.delete(row.player_id);
  }
  return results;
}

/** True when the account signed in with a Google identity listed in admin_users. */
export async function isAdminUser(userId: string): Promise<boolean> {
  if (!supabaseAdmin) return false;
  const { data, error } = await supabaseAdmin.rpc("ceki_is_admin_user", { p_user: userId });
  if (error) throw new Error(`Supabase admin check failed: ${error.message}`);
  return data === true;
}

/** Close ended seasons and open the current one. Safe to call often. */
export async function ensureCurrentSeason(): Promise<void> {
  if (!supabaseAdmin) return;
  const { error } = await supabaseAdmin.rpc("ensure_current_season");
  if (error) throw new Error(`Supabase season rollover failed: ${error.message}`);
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
    p_state: room.replay ? { ...state, [REPLAY_KEY]: room.replay } : state,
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
    const stored = row.state as (FullGameState & { [REPLAY_KEY]?: ReplaySnapshot }) | null;
    if (!stored || !Array.isArray(stored.players) || !stored.phase) return [];
    const { [REPLAY_KEY]: replay, ...state } = stored;
    const reconnectedState: FullGameState = {
      ...state,
      players: state.players.map((player) => ({
        ...player,
        connected: player.kind === "human" ? false : player.connected,
      })),
    };
    const validReplay = replay && replay.initial && Array.isArray(replay.actions) && Number.isFinite(replay.startedAt) ? replay : null;
    return [{
      code: row.code,
      state: reconnectedState,
      rematchRoomCode: row.rematch_room_code ?? undefined,
      replay: validReplay,
    }];
  });
}

export type SeatCosmetics = {
  avatarStyle: string | null; avatarSeed: string | null; frame: string | null; rankRp: number | null;
  cardBackImage: string | null; tableImage: string | null;
  ownsCardBackSkin: boolean; ownsTableSkin: boolean;
};
const seatCosmeticsCache = new Map<string, { value: SeatCosmetics; at: number }>();
const SEAT_COSMETICS_CACHE_MS = 30_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Avatar, frame and current RP of each player, cached briefly so joins stay fast. */
export async function fetchSeatCosmetics(userIds: string[]): Promise<Map<string, SeatCosmetics>> {
  const found = new Map<string, SeatCosmetics>();
  if (!supabaseAdmin) return found;
  const missing: string[] = [];
  for (const id of new Set(userIds.filter((value) => UUID_PATTERN.test(value)))) {
    const cached = seatCosmeticsCache.get(id);
    if (cached && Date.now() - cached.at < SEAT_COSMETICS_CACHE_MS) found.set(id, cached.value);
    else missing.push(id);
  }
  if (!missing.length) return found;
  const { data, error } = await supabaseAdmin.rpc("get_seat_cosmetics", { p_user_ids: missing });
  if (error) throw new Error(`Supabase seat cosmetics read failed: ${error.message}`);
  for (const row of (data ?? []) as Array<{ user_id: string; avatar_style: string | null; avatar_seed: string | null; frame_code: string | null; rank_rp: number | null; card_back_image: string | null; table_image: string | null; owns_card_back_skin: boolean; owns_table_skin: boolean }>) {
    const value = {
      avatarStyle: row.avatar_style ?? null,
      avatarSeed: row.avatar_seed ?? null,
      frame: row.frame_code ?? null,
      rankRp: row.rank_rp == null ? null : Number(row.rank_rp),
      cardBackImage: row.card_back_image ?? null,
      tableImage: row.table_image ?? null,
      ownsCardBackSkin: Boolean(row.owns_card_back_skin),
      ownsTableSkin: Boolean(row.owns_table_skin),
    };
    seatCosmeticsCache.set(row.user_id, { value, at: Date.now() });
    found.set(row.user_id, value);
  }
  while (seatCosmeticsCache.size > 2000) seatCosmeticsCache.delete(seatCosmeticsCache.keys().next().value as string);
  return found;
}

/** Force a fresh seat profile/cosmetic read after an equipped skin changes. */
export function invalidateSeatCosmetics(userId: string): void {
  seatCosmeticsCache.delete(userId);
}

export async function saveGameReplay(replay: {
  roomCode: string;
  roomName: string;
  visibility: "public" | "quick";
  playerNames: string[];
  winnerName: string | null;
  result: string | null;
  startedAt: number;
  data: unknown;
}): Promise<void> {
  if (!supabaseAdmin) return;
  const { error } = await supabaseAdmin.from("game_replays").insert({
    room_code: replay.roomCode,
    room_name: replay.roomName,
    visibility: replay.visibility,
    player_names: replay.playerNames,
    winner_name: replay.winnerName,
    result: replay.result,
    started_at: new Date(replay.startedAt).toISOString(),
    data: replay.data,
  });
  if (error) throw new Error(`Supabase replay save failed (${replay.roomCode}): ${error.message}`);
}
