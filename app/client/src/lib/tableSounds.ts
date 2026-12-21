import { useEffect, useState } from "react";
import { DEFAULT_TABLE_SOUNDS, type TableSoundDef } from "@ceki/shared";
import { supabase } from "./supabase";
import { getBrowserValue, setBrowserValue } from "./browserStorage";

const MUTE_KEY = "ceki-table-sounds-muted";
export const SOUND_MUTE_EVENT = "ceki-table-sounds-muted";

/** /storage/… and /sounds/… are used as is; a bare path is a file inside /storage. */
export function soundUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (path.startsWith("/") || /^https?:\/\//.test(path)) return path;
  return `/storage/${path.replace(/^\.?\/+/, "")}`;
}

export function isTableSoundMuted(): boolean {
  return getBrowserValue(MUTE_KEY) === "1";
}

export function setTableSoundMuted(muted: boolean): void {
  setBrowserValue(MUTE_KEY, muted ? "1" : "0");
  window.dispatchEvent(new CustomEvent(SOUND_MUTE_EVENT, { detail: muted }));
}

export function useTableSoundMuted(): [boolean, (muted: boolean) => void] {
  const [muted, setMuted] = useState(isTableSoundMuted);
  useEffect(() => {
    const onChange = (event: Event) => setMuted(Boolean((event as CustomEvent<boolean>).detail));
    window.addEventListener(SOUND_MUTE_EVENT, onChange);
    return () => window.removeEventListener(SOUND_MUTE_EVENT, onChange);
  }, []);
  return [muted, setTableSoundMuted];
}

let current: HTMLAudioElement | null = null;

/**
 * Play a table or action sound. A new sound stops the previous one, so clips never pile up.
 * Browsers only allow audio after the player has tapped the page, which always happens at the table.
 */
export function playTableSound(path: string | null | undefined, volumePercent = 80, ignoreMute = false): void {
  const url = soundUrl(path);
  if (!url || (!ignoreMute && isTableSoundMuted())) return;
  try {
    current?.pause();
    const audio = new Audio(url);
    audio.volume = Math.min(1, Math.max(0.05, volumePercent / 100));
    current = audio;
    void audio.play().catch(() => undefined);
  } catch {
    // Audio is decoration; a browser that refuses it should not break the game.
  }
}

/** Loop a short sound while an animation is active and stop it on cleanup or mute. */
export function playTableSoundLoop(path: string | null | undefined, volumePercent = 80): () => void {
  const url = soundUrl(path);
  if (!url || isTableSoundMuted()) return () => undefined;
  let audio: HTMLAudioElement;
  try {
    current?.pause();
    audio = new Audio(url);
    audio.loop = true;
    audio.volume = Math.min(1, Math.max(0.05, volumePercent / 100));
    current = audio;
    void audio.play().catch(() => undefined);
  } catch {
    return () => undefined;
  }
  const onMuteChange = (event: Event) => {
    const muted = Boolean((event as CustomEvent<boolean>).detail);
    if (muted) audio.pause();
    else if (current === audio) void audio.play().catch(() => undefined);
  };
  window.addEventListener(SOUND_MUTE_EVENT, onMuteChange);
  return () => {
    window.removeEventListener(SOUND_MUTE_EVENT, onMuteChange);
    audio.pause();
    audio.currentTime = 0;
    if (current === audio) current = null;
  };
}

export const VICTORY_SOUND = "/sounds/victory.mp3";

/** Victory sound at the end of a won game; falls back to the built-in chime if the file cannot play. */
export function playVictoryFanfare(volumePercent: number, fallback: () => void): void {
  if (isTableSoundMuted()) return;
  try {
    current?.pause();
    const audio = new Audio(VICTORY_SOUND);
    audio.volume = Math.min(1, Math.max(0.05, volumePercent / 100));
    current = audio;
    void audio.play().catch(() => fallback());
  } catch {
    fallback();
  }
}

/** Length of an audio file in seconds, read in the browser before upload. */
export function audioDuration(file: Blob): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = "metadata";
    audio.onloadedmetadata = () => { URL.revokeObjectURL(url); resolve(audio.duration); };
    audio.onerror = () => { URL.revokeObjectURL(url); reject(new Error("File suara tidak bisa dibaca browser ini.")); };
    audio.src = url;
  });
}

let cached: TableSoundDef[] | null = null;
let pending: Promise<TableSoundDef[]> | null = null;

/** Active soundboard sounds; the built-in set until loaded or when the database is unavailable. */
export function useTableSounds(): TableSoundDef[] {
  const [sounds, setSounds] = useState<TableSoundDef[]>(() => cached ?? DEFAULT_TABLE_SOUNDS);
  useEffect(() => {
    let alive = true;
    pending ??= (async () => {
      if (!supabase) return DEFAULT_TABLE_SOUNDS;
      const { data, error } = await supabase.rpc("get_table_sounds");
      cached = !error && Array.isArray(data) ? data as TableSoundDef[] : DEFAULT_TABLE_SOUNDS;
      return cached;
    })().catch(() => DEFAULT_TABLE_SOUNDS);
    void pending.then((value) => { if (alive) setSounds(value); });
    return () => { alive = false; };
  }, []);
  return sounds;
}
