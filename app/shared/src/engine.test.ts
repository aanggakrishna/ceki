import { describe, expect, it } from "vitest";
import {
  applyAction,
  createOfflineGame,
  startGame,
  createLobbyState,
  addPlayer,
  removePlayer,
  isWinningHand,
  isCekiHand,
  autoPlayIdleTurn,
  toPrivateView,
  toPublicState,
} from "./engine.js";
import { botChooseAction } from "./bot.js";
import { getWaits, getWaitingHand, completeWait, canFormMeld, findAllMeldPartition } from "./groups.js";
import { cardImagePath, getCardDef } from "./deck.js";
import type { CardInstance } from "./types.js";

function c(cardId: string, n = 0): CardInstance {
  return { instanceId: `${cardId}#${n}`, cardId };
}

describe("card mapping", () => {
  it("uses the master catalog names and matching card art", () => {
    expect(cardImagePath("ban_1")).toBe("/cards/honor/white_flower.jpg");
    expect(cardImagePath("white_flower")).toBe("/cards/suit/ban/ban_1.jpg");
    expect(getCardDef("ban_1").names.local_bali.primary).toBe("Cakra");
    expect(getCardDef("sok_1").names.local_bali.primary).toBe("Lojor");
    expect(getCardDef("tong_1").names.local_bali.primary).toBe("Likas");
    expect(getCardDef("white_flower").names.local_bali.primary).toBe("Cina");
  });
});

describe("melds", () => {
  it("forms the first master row across the three suits", () => {
    const meld = canFormMeld([c("ban_1"), c("sok_1"), c("tong_1")]);
    expect(meld?.kind).toBe("serigat");
    expect(meld?.key).toBe("1");
  });

  it("forms exact soca and the special honor family", () => {
    expect(
      canFormMeld([
        c("old_thousand"),
        c("old_thousand", 1),
        c("old_thousand", 2),
      ])?.kind
    ).toBe("soca");
    expect(
      canFormMeld([c("old_thousand"), c("red_flower"), c("white_flower")])
        ?.kind
    ).toBe("serigat");
  });

  it("detects a mecari win when the pair completes to a soca", () => {
    const hand = [
      c("ban_1"),
      c("ban_1", 1),
      c("ban_1", 2),
      c("ban_2"),
      c("sok_2"),
      c("tong_2"),
      c("ban_3"),
      c("sok_3"),
      c("tong_3"),
      c("ban_4"),
      c("ban_4", 1),
      c("ban_4", 2),
    ];
    expect(isWinningHand(hand)).toBe(true);
    expect(findAllMeldPartition(hand)?.length).toBe(4);
  });

  it("detects mecari on 11 cards", () => {
    const hand = [
      c("ban_1"),
      c("ban_1", 1),
      c("ban_1", 2),
      c("ban_2"),
      c("sok_2"),
      c("tong_2"),
      c("ban_3"),
      c("sok_3"),
      c("tong_3"),
      c("ban_4"),
      c("ban_4", 1),
    ];
    expect(isCekiHand(hand)).toBe(true);
  });

  it("detects both completed winning patterns from the full 12-card hand", () => {
    const mecari = [
      c("ban_1"), c("ban_1", 1), c("ban_1", 2),
      c("ban_2"), c("ban_2", 1), c("ban_2", 2),
      c("ban_3"), c("sok_3"), c("tong_3"),
      c("ban_4"), c("sok_4"), c("tong_4"),
    ];
    const nyaga = [
      c("ban_1"), c("ban_1", 1), c("ban_1", 2),
      c("ban_2"), c("ban_2", 1), c("ban_2", 2),
      c("ban_3"), c("ban_3", 1), c("ban_3", 2),
      c("ban_4"), c("sok_4"), c("tong_4"),
    ];
    const invalidPattern = [
      c("ban_1"), c("ban_1", 1), c("ban_1", 2),
      c("ban_2"), c("sok_2"), c("tong_2"),
      c("ban_3"), c("sok_3"), c("tong_3"),
      c("ban_4"), c("sok_4"), c("tong_4"),
    ];

    expect(isWinningHand(mecari)).toBe(true);
    expect(isWinningHand(nyaga)).toBe(true);
    expect(isWinningHand(invalidPattern)).toBe(false);
  });
});

describe("engine", () => {
  it("deals 11 cards each and plays draw/discard", () => {
    let state = createOfflineGame({
      humanId: "h1",
      humanName: "Angga",
      botCount: 1,
      seed: 42,
    });
    expect(state.phase).toBe("turn_choose_source");
    expect(state.players[0]!.hand.length).toBe(11);
    expect(state.players[1]!.hand.length).toBe(11);
    expect(state.stock.length).toBe(120 - 22);
    (state as unknown as { readyAt?: number }).readyAt = 0;

    const draw = applyAction(state, {
      type: "DRAW",
      source: "stock",
      playerId: "h1",
    });
    expect(draw.ok).toBe(true);
    state = draw.state;
    expect(state.phase).toBe("turn_must_discard");
    expect(state.players[0]!.hand.length).toBe(12);

    const toDiscard = state.players[0]!.hand[0]!.instanceId;
    const disc = applyAction(state, {
      type: "DISCARD",
      instanceId: toDiscard,
      playerId: "h1",
    });
    expect(disc.ok).toBe(true);
    state = disc.state;
    expect(state.currentSeat).toBe(1);
    expect(state.phase).toBe("turn_choose_source");
    expect(Object.values(state.discardPiles).flat().length).toBe(1);
  });

  it("rejects start with one player", () => {
    const lobby = createLobbyState({ ownerId: "a", ownerName: "A" });
    const r = startGame(lobby);
    expect(r.ok).toBe(false);
  });

  it("passes room ownership to a human, never a bot", () => {
    let s = createLobbyState({ ownerId: "a", ownerName: "A", seed: 1 });
    s = addPlayer(s, { id: "bot:X:1", name: "Bot 1", kind: "bot" }).state;
    s = addPlayer(s, { id: "b", name: "B" }).state;
    s = removePlayer(s, "a").state;
    expect(s.ownerId).toBe("b");
    expect(s.players.map((p) => p.seat)).toEqual([0, 1]);
  });

  it("owner can start with 2+", () => {
    let s = createLobbyState({ ownerId: "a", ownerName: "A", seed: 1 });
    s = addPlayer(s, { id: "b", name: "B" }).state;
    const r = startGame(s);
    expect(r.ok).toBe(true);
    expect(r.state.players.length).toBe(2);
  });

  it("auto-play timeout draws and discards drawn card", async () => {
    const { autoPlayIdleTurn } = await import("./engine.js");
    let state = createOfflineGame({
      humanId: "h1",
      humanName: "Angga",
      botCount: 1,
      seed: 99,
    });
    expect(state.phase).toBe("turn_choose_source");
    expect(state.currentSeat).toBe(0);
    (state as unknown as { readyAt?: number }).readyAt = 0;
    const handBefore = state.players[0]!.hand.length;
    const r = autoPlayIdleTurn(state);
    expect(r.ok).toBe(true);
    state = r.state;
    // Turn advanced to next player after auto draw+discard
    expect(state.currentSeat).toBe(1);
    expect(state.players[0]!.hand.length).toBe(handBefore);
    expect(Object.values(state.discardPiles).flat().length).toBe(1);
    expect(state.lastAction).toContain("auto");
  });

  it("automatically wins when the draw completes a mecari hand", () => {
    let s = createLobbyState({ ownerId: "a", ownerName: "A", seed: 1 });
    s = addPlayer(s, { id: "b", name: "B" }).state;
    s = startGame(s).state;
    // Mecari: one soca, two serigat, and a medua waiting for its third copy.
    const a = s.players[0]!;
    a.hand = [
      c("ban_1"),
      c("ban_1", 1),
      c("ban_1", 2),
      c("ban_2"),
      c("sok_2"),
      c("tong_2"),
      c("ban_3"),
      c("sok_3"),
      c("tong_3"),
      c("ban_4"),
      c("ban_4", 1),
    ];
    s.stock = [c("ban_4", 99)];
    s.phase = "turn_choose_source";
    s.currentSeat = 0;
    s.drawnCard = null;
    (s as unknown as { readyAt?: number }).readyAt = 0;
    const r = applyAction(s, {
      type: "DRAW",
      source: "stock",
      playerId: "a",
    });
    expect(r.ok).toBe(true);
    expect(r.state.phase).toBe("ended");
    expect(r.state.players[0]!.hand.length).toBe(12);
    expect(r.state.winnerId).toBe("a");
    expect(r.state.winningCard?.cardId).toBe("ban_4");
  });
});

describe("Jembrana", () => {
  const trio = (id: string) => [c(id), c(id,1), c(id,2)];
  const mixed = [c("ban_3"), c("tong_3"), c("sok_3")];
  const base = [...trio("ban_1"), ...trio("ban_2"), ...mixed];
  const five = [c("ban_4"), c("ban_4",1), c("sok_4"), c("sok_4",1), c("tong_4")];

  it("allows nyaga with different faces of a single edge only", () => {
    const hand = [...base, c("ban_4"), c("tong_4")];
    expect(completeWait(hand, c("sok_4"))?.last.kind).toBe("serigat");
    expect(completeWait(hand, c("tong_4",1))?.last.kind).toBe("serigat-dua");
    expect(completeWait(hand, c("sok_5"))).toBeNull();
  });

  it("waits on both medua of a lima", () => {
    for (const second of [mixed, trio("ban_2")]) {
      const hand = [...trio("ban_1"), ...second, ...five];
      expect(getWaits(hand).map(w => w.targets)).toEqual([["ban_4"], ["sok_4"]]);
      expect(completeWait(hand, c("sok_4",2))?.wait.lima).toBe(true);
      expect(completeWait(hand, c("ban_4",2))?.wait.lima).toBe(true);
      expect(completeWait(hand, c("tong_4",2))).toBeNull();
    }
  });

  it("awards a matching self-draw first, cut-in otherwise, and a draw on exhaustion", () => {
    const state = createOfflineGame({humanId:"a",humanName:"A",botCount:1,seed:42});
    state.readyAt = 0;
    state.players[0]!.hand = [...base, c("ban_4"), c("ban_4",1)];
    state.players[1]!.hand = [...trio("ban_6"), ...trio("ban_7"),
      c("ban_8"), c("tong_8"), c("sok_8"), c("tong_4"), c("sok_4")];
    const draw = (cardId: string) => applyAction({...state,stock:[c(cardId,3)]},
      {type:"DRAW",source:"stock",playerId:"a"}).state;
    expect(draw("ban_4")).toMatchObject({winnerId:"a",result:"Ngandang"});
    state.players[0]!.hand[10] = c("ban_9");
    expect(draw("ban_4")).toMatchObject({winnerId:"bot-1",result:"Ngambah"});
    expect(draw("tong_9")).toMatchObject({winnerId:null,result:"Nyapih",phase:"ended"});
  });
});

describe("taking a discard", () => {
  const X = "sok_9";
  // Eleven unrelated cards; asserted below to be no waiting hand.
  const filler = ["ban_5", "sok_6", "tong_7", "ban_8", "sok_1", "tong_2", "ban_3", "sok_4", "tong_5", "ban_6", "sok_7"]
    .map((id) => c(id, 50));
  const mecari = [
    c("ban_1"), c("ban_1", 1), c("ban_1", 2),
    c("ban_2"), c("sok_2"), c("tong_2"),
    c("ban_3"), c("sok_3"), c("tong_3"),
    c("ban_4"), c("ban_4", 1),
  ];

  /** A (seat 0) discards X, Bot 1 (seat 1) takes it, then it is A's discard turn holding another X. */
  function lockedState() {
    let s = createOfflineGame({ humanId: "a", humanName: "A", botCount: 2, seed: 7 });
    s.readyAt = 0;
    s.players[0]!.hand = [...filler, c(X, 0)];
    s.phase = "turn_must_discard";
    s.currentSeat = 0;
    s = applyAction(s, { type: "DISCARD", instanceId: `${X}#0`, playerId: "a" }).state;
    const take = applyAction(s, { type: "DRAW", source: "discard", playerId: "bot-1", discardPlayerId: "a" });
    expect(take.ok).toBe(true);
    s = take.state;
    // Skip ahead to A's next discard with a second copy of X just drawn.
    s.players[0]!.hand = [...filler, c(X, 1)];
    s.drawnCard = c(X, 1);
    s.phase = "turn_must_discard";
    s.currentSeat = 0;
    return s;
  }

  it("shows the taken card to everyone while the taker holds it", () => {
    const s = lockedState();
    expect(toPublicState(s).takenFromDiscard["bot-1"]).toEqual([c(X, 0)]);
  });

  it("blocks the original discarder from throwing the same card", () => {
    const s = lockedState();
    expect(getWaitingHand(filler)).toBeNull();
    expect(toPrivateView(s, "a")?.blockedDiscardIds).toEqual([`${X}#1`]);
    expect(toPrivateView(s, "a")?.discardLocks).toEqual([{ cardId: X, takerName: "Bot 1" }]);

    const r = applyAction(s, { type: "DISCARD", instanceId: `${X}#1`, playerId: "a" });
    expect(r.ok).toBe(false);
    expect(r.error).toContain("Bot 1");
    expect(applyAction(s, { type: "DISCARD", instanceId: filler[0]!.instanceId, playerId: "a" }).ok).toBe(true);
  });

  it("keeps bots and timeout auto-play away from a blocked card", () => {
    const s = lockedState();
    const action = botChooseAction(s, "a");
    expect(action?.type).toBe("DISCARD");
    expect(action && "instanceId" in action && action.instanceId).not.toBe(`${X}#1`);

    const auto = autoPlayIdleTurn(s);
    expect(auto.ok).toBe(true);
    expect(auto.state.players[0]!.hand.some((card) => card.instanceId === `${X}#1`)).toBe(true);
  });

  it("lifts the block once the taker discards that card", () => {
    let s = lockedState();
    s.currentSeat = 1;
    const release = applyAction(s, { type: "DISCARD", instanceId: `${X}#0`, playerId: "bot-1" });
    expect(release.ok).toBe(true);
    s = release.state;
    expect(s.discardLocks).toEqual([]);
    expect(toPublicState(s).takenFromDiscard["bot-1"]).toEqual([]);

    s.phase = "turn_must_discard";
    s.currentSeat = 0;
    expect(toPrivateView(s, "a")?.blockedDiscardIds).toEqual([]);
    expect(applyAction(s, { type: "DISCARD", instanceId: `${X}#1`, playerId: "a" }).ok).toBe(true);
  });

  it("allows the blocked card when discarding it leaves the hand mecari or nyaga", () => {
    const s = lockedState();
    s.players[0]!.hand = [...mecari, c(X, 1)];
    expect(toPrivateView(s, "a")?.blockedDiscardIds).toEqual([]);
    const r = applyAction(s, { type: "DISCARD", instanceId: `${X}#1`, playerId: "a" });
    expect(r.ok).toBe(true);
    expect(getWaitingHand(r.state.players[0]!.hand)?.type).toBe("mecari");
  });
});
