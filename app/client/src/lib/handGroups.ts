import { canFormMeld, type CardInstance, type Meld } from "@ceki/shared";

// Maximise complete, disjoint groups. Prefer soca on ties, then hand order.
export function handGroups(hand: CardInstance[]): Meld[] {
  const memo = new Map<number, Meld[]>();
  function solve(mask: number): Meld[] {
    if (!mask) return [];
    const known = memo.get(mask);
    if (known) return known;
    const i = 31 - Math.clz32(mask & -mask);
    const rest = mask ^ (1 << i);
    let best = solve(rest);
    const score = (groups: Meld[]) => groups.length * 10 + groups.filter(m => m.kind === "soca").length;
    for (let j = i + 1; j < hand.length; j++) {
      if (!(rest & (1 << j))) continue;
      for (let k = j + 1; k < hand.length; k++) {
        if (!(rest & (1 << k))) continue;
        const meld = canFormMeld([hand[i], hand[j], hand[k]]);
        if (!meld) continue;
        const candidate = [meld, ...solve(rest ^ (1 << j) ^ (1 << k))];
        if (score(candidate) > score(best)) best = candidate;
      }
    }
    memo.set(mask, best);
    return best;
  }
  return solve((1 << hand.length) - 1);
}
