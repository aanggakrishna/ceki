import { supabase } from "../lib/supabase";

/** Call an admin RPC; throws the database message (e.g. "Khusus admin.") on error. */
export async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error("Supabase belum dikonfigurasi.");
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** Game-server admin endpoints (card names, live counters), authorized with the Supabase session. */
export async function serverRequest<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const token = (await supabase?.auth.getSession())?.data.session?.access_token;
  const res = await fetch("/api/admin/" + path, {
    method,
    headers: { "X-Ceki-Admin": "1", "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) throw new Error("Sesi habis. Masuk lagi.");
  if (res.status === 403) throw new Error("Akun ini bukan admin.");
  if (res.status === 409) throw new Error("Data di server sudah berubah. Muat ulang sebelum menyimpan.");
  if (res.status === 429) throw new Error("Terlalu banyak permintaan. Coba lagi sebentar.");
  if (res.status === 503) throw new Error("Server belum terhubung ke Supabase.");
  if (!res.ok) throw new Error("Permintaan ke server gagal.");
  return (res.status === 204 ? null : await res.json()) as T;
}

/** Upload a compressed image to the game server's storage folder; returns its /storage/… path. */
export async function uploadImage(blob: Blob, folder: string, name: string): Promise<{ path: string; bytes: number }> {
  const token = (await supabase?.auth.getSession())?.data.session?.access_token;
  const query = new URLSearchParams({ folder, name });
  const res = await fetch(`/api/admin/upload?${query}`, {
    method: "POST",
    headers: { "X-Ceki-Admin": "1", "Content-Type": blob.type, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: blob,
  });
  if (res.status === 401) throw new Error("Sesi habis. Masuk lagi.");
  if (res.status === 403) throw new Error("Akun ini bukan admin.");
  if (res.status === 413) throw new Error("Gambar terlalu besar (maks 2 MB setelah dikompres).");
  const body = await res.json().catch(() => null) as { path?: string; bytes?: number; error?: string } | null;
  if (!res.ok || !body?.path) throw new Error(body?.error ?? "Unggah gagal.");
  return { path: body.path, bytes: Number(body.bytes ?? blob.size) };
}

/** Upload a sound file (MP3, M4A, AAC, OGG, WAV, WebM) to the storage folder; returns its /storage/… path. */
export async function uploadAudio(file: Blob, name: string): Promise<{ path: string; bytes: number }> {
  const token = (await supabase?.auth.getSession())?.data.session?.access_token;
  const query = new URLSearchParams({ kind: "audio", folder: "sounds", name });
  const res = await fetch(`/api/admin/upload?${query}`, {
    method: "POST",
    headers: { "X-Ceki-Admin": "1", "Content-Type": file.type || "application/octet-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: file,
  });
  if (res.status === 401) throw new Error("Sesi habis. Masuk lagi.");
  if (res.status === 403) throw new Error("Akun ini bukan admin.");
  if (res.status === 413) throw new Error("File suara terlalu besar (maks 1 MB).");
  const body = await res.json().catch(() => null) as { path?: string; bytes?: number; error?: string } | null;
  if (!res.ok || !body?.path) throw new Error(body?.error ?? "Unggah gagal.");
  return { path: body.path, bytes: Number(body.bytes ?? file.size) };
}

export function formatDate(value: string | null | undefined, withTime = true): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric", month: "short", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}), timeZone: "Asia/Makassar",
  }).format(new Date(value));
}

export const formatNumber = (value: number | string | null | undefined) => Number(value ?? 0).toLocaleString("id-ID");
