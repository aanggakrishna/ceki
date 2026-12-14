import { getCardDef } from "@ceki/shared";
import { useSyncExternalStore } from "react";

let names: Record<string, string> = {};
try { names = JSON.parse(localStorage.getItem("ceki-card-names") || "{}"); } catch { /* Defaults remain usable offline. */ }
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function updateCardNames(data: { names: Record<string, string> }) {
  if (!data || !data.names || typeof data.names !== "object") return;
  names = data.names;
  try { localStorage.setItem("ceki-card-names", JSON.stringify(names)); } catch { /* Storage can be unavailable. */ }
  listeners.forEach(listener => listener());
}

export function useCardName() {
  const current = useSyncExternalStore(subscribe, () => names);
  return (id: string) => current[id] ?? getCardDef(id).names.local_bali.primary;
}

void fetch("/api/cards").then(r => {
  if (!r.ok) throw Error("Catalog unavailable");
  return r.json();
}).then(updateCardNames).catch(() => {});
