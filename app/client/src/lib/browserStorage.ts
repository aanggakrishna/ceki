type StorageArea = "local" | "session";

const memoryStores: Record<StorageArea, Map<string, string>> = {
  local: new Map(),
  session: new Map(),
};

function getNativeStorage(area: StorageArea): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return area === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    // Sandboxed frames and restrictive browser modes can deny the Storage getter.
    return null;
  }
}

export function getBrowserValue(key: string, area: StorageArea = "local"): string | null {
  const storage = getNativeStorage(area);
  if (storage) {
    try {
      const value = storage.getItem(key);
      if (value !== null) return value;
    } catch {
      // Fall back to this page's in-memory store.
    }
  }
  return memoryStores[area].get(key) ?? null;
}

export function setBrowserValue(key: string, value: string, area: StorageArea = "local"): void {
  memoryStores[area].set(key, value);
  const storage = getNativeStorage(area);
  try { storage?.setItem(key, value); } catch { /* Session remains available until this page closes. */ }
}

export function removeBrowserValue(key: string, area: StorageArea = "local"): void {
  memoryStores[area].delete(key);
  const storage = getNativeStorage(area);
  try { storage?.removeItem(key); } catch { /* Ignore storage restrictions. */ }
}

export const supabaseAuthStorage = {
  getItem: async (key: string) => getBrowserValue(key),
  setItem: async (key: string, value: string) => setBrowserValue(key, value),
  removeItem: async (key: string) => removeBrowserValue(key),
};
