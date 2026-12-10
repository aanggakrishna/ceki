import { describe, expect, it } from "vitest";
import {
  applyAction,
  createOfflineGame,
  startGame,
  createLobbyState,
  addPlayer,
  isWinningHand,
  isCekiHand,
} from "./engine.js";
import { canFormMeld, findAllMeldPartition } from "./groups.js";
import type { CardInstance } from "./types.js";

function c(cardId: string, n = 0): CardInstance {
  return { instanceId: `${cardId}#${n}`, cardId };
}

describe("melds", () => {
  it("forms frame group across suits", () => {
    const meld = canFormMeld([c("ban_1"), c("sok_1"), c("tong_1")]);
    expect(meld?.kind).toBe("serigat");
    expect(meld?.key).toBe("1");
  });

  it("forms exact soca and rejects mixed honors", () => {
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
    ).toBeNull();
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

  it("allows the player to declare a mecari win after drawing", () => {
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
    const r = applyAction(s, {
      type: "DRAW",
      source: "stock",
      playerId: "a",
    });
    expect(r.ok).toBe(true);
    expect(r.state.phase).toBe("turn_must_discard");
    expect(r.state.players[0]!.hand.length).toBe(12);

    const win = applyAction(r.state, { type: "DECLARE_WIN", playerId: "a" });
    expect(win.ok).toBe(true);
    expect(win.state.phase).toBe("ended");
    expect(win.state.winnerId).toBe("a");
    expect(win.state.winningCard?.cardId).toBe("ban_4");
  });
});
