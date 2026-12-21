export const WALLET_BALANCE_CHANGED = "ceki-wallet-balance-changed";

export function publishWalletBalance(coins: number): void {
  window.dispatchEvent(new CustomEvent<number>(WALLET_BALANCE_CHANGED, { detail: Math.max(0, Math.floor(coins)) }));
}
