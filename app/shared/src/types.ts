export type Suit = "ban" | "sok" | "tong" | "honor";
export type CardKind = "number" | "honor";

export interface CardDef {
  id: string;
  suit: Suit;
  rank: number | null;
  kind: CardKind;
  frameIndex: number | null;
  combinationKey: string;
  names: {
    international: { primary: string; aliases: string[] };
    local_bali: { primary: string; aliases: string[] };
    other: Record<string, unknown>;
  };
}

export interface CardInstance {
  instanceId: string;
  cardId: string;
}

export type PlayerKind = "human" | "bot";

export interface Player {
  id: string;
  name: string;
  kind: PlayerKind;
  seat: number;
  hand: CardInstance[];
  connected?: boolean;
  /** DiceBear style chosen in the player's profile. */
  avatarStyle?: string | null;
  avatarSeed?: string | null;
  /** Equipped avatar frame: "rank", "none" or a season reward code. */
  frame?: string | null;
  /** Current season Poin Rank; null for guests and bots. */
  rankRp?: number | null;
  /** Equipped shop card/table image paths, hydrated by the server. */
  cardBackImage?: string | null;
  tableImage?: string | null;
    ownsCardBackSkin?: boolean;
    ownsTableSkin?: boolean;
}

export type GamePhase =
  | "waiting"
  | "turn_choose_source"
  | "turn_must_discard"
  | "ended";

export type DrawSource = "stock" | "discard";

/** Code of a table action from master data (table_actions), e.g. "coffee". */
export type TableActionKind = string;
export type TableActionEffect = "none" | "shake" | "smoke" | "ants";
export type TableActionDef = { code: TableActionKind; title: string; line: string; icon: string; effect: TableActionEffect; sound_path?: string | null };
/** Soundboard entry from master data (table_sounds). */
export type TableSoundDef = { code: string; name: string; sound_path: string; emoji?: string | null };
/** Someone at the table played a soundboard sound. */
export type TableSoundNotice = { id: string; code: string; name: string; soundPath: string; playerName: string; at: number; cooldownUntil: number };
export type TableActionNotice = {
  id: string;
  kind: TableActionKind;
  playerName: string;
  at: number;
  cooldownUntil: number;
  /** Copied from the action when it was sent, so every player sees the same text and effect. */
  line?: string;
  icon?: string;
  effect?: TableActionEffect;
  /** Sound to play with the action, if one is set. */
  soundPath?: string | null;
};
export type PlayerReaction = { id: string; playerId: string; playerName: string; emoji: string; at: number };
export type WaitingType = "mecari" | "nyaga";

export type RoomVisibility = "public" | "private";

/** Snapshot for public lobby browser (open rooms only). */
export interface PublicRoomInfo {
  code: string;
  roomName: string;
  ownerName: string;
  /** Human players. Bots give up their seat when a human joins. */
  playerCount: number;
  botCount?: number;
  maxPlayers: number;
  phase: GamePhase;
  dealStartedAt?: number;
  readyAt?: number;
}

export interface PublicGameState {
  roomCode?: string;
  roomName?: string;
  /** Best-ranked owner of each equipped room cosmetic. Everyone sees the same choice. */
  roomCosmetics?: {
    cardBack: { image: string | null; ownerName: string; ownerId: string } | null;
    table: { image: string | null; ownerName: string; ownerId: string } | null;
  };
  visibility: RoomVisibility;
  phase: GamePhase;
  dealStartedAt?: number;
  readyAt?: number;
  quickMatchStartedAt?: number;
  /** Ceki Kilat: how long to wait for humans before bots fill the table. */
  quickMatchWaitMs?: number;
  players: Array<{
    id: string;
    name: string;
    kind: PlayerKind;
    seat: number;
    handCount: number;
    waitingType: WaitingType | null;
    connected?: boolean;
    avatarStyle?: string | null;
    avatarSeed?: string | null;
    frame?: string | null;
    rankRp?: number | null;
  }>;
  currentSeat: number;
  stockCount: number;
  discardPiles: Record<string, CardInstance[]>;
  discardOrder: string[];
  winnerId: string | null;
  result?: "Ngandang" | "Ngambah" | "Nyapih";
  lastAction: string | null;
  drawnCardVisible: boolean;
  maxPlayers: number;
  ownerId: string | null;
  /** Epoch ms when current turn times out (null if lobby/ended). */
  turnDeadlineAt: number | null;
  pausedById?: string | null;
  pauseDeadlineAt?: number | null;
  /** Seconds allowed per action phase (for UI). */
  turnTimeoutSec: number;
  /**
   * All players' hands — only filled when phase === "ended"
   * so everyone can see remaining cards after a win.
   */
  revealedHands: Record<string, CardInstance[]> | null;
  /** Melds for each player when ended (null entry = cannot cleanly group). */
  revealedMelds: Record<string, RevealedMeld[] | null> | null;
  /** Cards left in the stock when the game ended, next draw first. Null while the game runs. */
  revealedStock?: CardInstance[] | null;
  /** Card that completed the winning group. */
  winningCard: CardInstance | null;
  /** Cards each player took from a discard pile and still holds. */
  takenFromDiscard: Record<string, CardInstance[]>;
}

/**
 * Created when `takerId` takes `ownerId`'s discard. The owner may not discard
 * another card with the same `cardId` until the taker discards one, unless
 * that discard leaves the owner nyaga or mecari.
 */
export interface DiscardLock {
  ownerId: string;
  takerId: string;
  cardId: string;
}

/** Serializable meld for end-game UI. */
export interface RevealedMeld {
  kind: "soca" | "serigat" | "serigat-dua";
  key: string;
  cards: CardInstance[];
  /** True if this group contains the completing card. */
  isWinningGroup?: boolean;
}

export interface PrivateView {
  hand: CardInstance[];
  drawnCard: CardInstance | null;
  /** Stock card visible to other players currently mecari or nyaga. */
  observedStockDraw: { card: CardInstance; playerName: string } | null;
  canDeclareWin: boolean;
  waitingType: WaitingType | null;
  /** Hand cards this player may not discard right now (see DiscardLock). */
  blockedDiscardIds: string[];
  /** Who holds the card behind each blocked cardId, for UI hints. */
  discardLocks: Array<{ cardId: string; takerName: string }>;
}

export interface FullGameState {
  /** Stable client-generated key for linking one offline result to profile history. */
  profileGameKey?: string;
  /** Unique id of one online game, set by the server when the deal starts. */
  matchId?: string;
  /** Online games: milliseconds each human spent disconnected during closed offline spells. */
  offlineMs?: Record<string, number>;
  /** Online games: epoch ms when a human who is disconnected right now went offline. */
  offlineSince?: Record<string, number>;
  phase: GamePhase;
  dealStartedAt?: number;
  readyAt?: number;
  quickMatchStartedAt?: number;
  quickMatchWaitMs?: number;
  challengeModes?: Record<string, { mecari: boolean; nyaga: boolean }>;
  players: Player[];
  currentSeat: number;
  stock: CardInstance[];
  discardPiles: Record<string, CardInstance[]>;
  discardOrder: string[];
  drawnCard: CardInstance | null;
  drawSource: DrawSource | null;
  winnerId: string | null;
  result?: "Ngandang" | "Ngambah" | "Nyapih";
  lastAction: string | null;
  maxPlayers: number;
  ownerId: string | null;
  roomCode?: string;
  roomName?: string;
  visibility: RoomVisibility;
  rngSeed: number;
  /** Epoch ms deadline for current phase of the turn (idle timeout). */
  turnDeadlineAt: number | null;
  pausedById?: string | null;
  pauseDeadlineAt?: number | null;
  /** Remaining turn time held while the table is paused. */
  pauseRemainingTurnMs?: number | null;
  /** Card drawn to complete the winning group. */
  winningCard: CardInstance | null;
  /** Optional so saves from before this rule still load. */
  takenFromDiscard?: Record<string, CardInstance[]>;
  discardLocks?: DiscardLock[];
}

export type GameAction =
  | { type: "DRAW"; source: DrawSource; playerId: string; discardPlayerId?: string }
  | { type: "DISCARD"; instanceId: string; playerId: string }
  | { type: "DECLARE_WIN"; playerId: string }
  | { type: "REORDER_HAND"; order: string[]; playerId: string };

/** Replay step. "at" is milliseconds after the deal started. */
export type ReplayAction =
  | { at: number; type: "DRAW"; playerId: string; source: DrawSource; discardPlayerId?: string }
  | { at: number; type: "DISCARD"; playerId: string; instanceId: string }
  | { at: number; type: "REORDER_HAND"; playerId: string; order: string[] };

export interface ReplayData {
  /** Full state right after the deal, with anonymized player ids. */
  initial: FullGameState;
  actions: ReplayAction[];
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  state: FullGameState;
}
