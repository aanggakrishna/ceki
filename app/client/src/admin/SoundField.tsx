import { useEffect, useState } from "react";
import { PlayIcon, TrashIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { audioDuration, playTableSound } from "../lib/tableSounds";
import { formatBytes } from "../lib/imageCompress";
import { rpc, uploadAudio } from "./api";

export const AUDIO_ACCEPT = "audio/mpeg,audio/mp3,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/wav,audio/x-wav,audio/webm,.mp3,.m4a,.aac,.ogg,.wav,.webm";
const MAX_BYTES = 1024 * 1024;

let maxDurationPromise: Promise<number> | null = null;
/** Longest sound allowed (Setting → Suara → Durasi maksimal), 6 s by default. */
function maxDuration(): Promise<number> {
  maxDurationPromise ??= rpc<{ key: string; value: number }[]>("get_public_settings")
    .then((rows) => Number(rows.find((row) => row.key === "sound_max_duration_sec")?.value ?? 6))
    .catch(() => 6);
  return maxDurationPromise;
}

/** Pick a sound: upload a file (checked for length and size), choose an existing one, preview or remove. */
export function SoundField({ value, onChange, name, existing = [], required = false }: {
  value: string | null;
  onChange: (path: string | null) => void;
  name: string;
  existing?: { label: string; path: string }[];
  required?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [limit, setLimit] = useState(6);
  useEffect(() => { void maxDuration().then(setLimit); }, []);

  const upload = async (file: File) => {
    setNote("");
    if (file.size > MAX_BYTES) { setNote(`File ${formatBytes(file.size)} terlalu besar. Maks 1 MB, pakai MP3 atau M4A.`); return; }
    setBusy(true);
    try {
      const seconds = await audioDuration(file);
      if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("Durasi suara tidak terbaca.");
      if (seconds > limit + 0.25) throw new Error(`Suara ${seconds.toFixed(1)} detik. Maksimal ${limit} detik (Setting → Suara).`);
      const saved = await uploadAudio(file, name || "suara");
      onChange(saved.path);
      setNote(`Diunggah: ${seconds.toFixed(1)} detik, ${formatBytes(saved.bytes)}. Jangan lupa simpan.`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Unggah gagal.");
    }
    setBusy(false);
  };

  return <div className="admin-sound-field">
    <div className="admin-row">
      <label className="admin-upload"><UploadSimpleIcon size={16} aria-hidden="true" />{busy ? "Mengunggah…" : "Unggah suara"}
        <input type="file" accept={AUDIO_ACCEPT} disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = ""; }} /></label>
      {existing.length > 0 && <select value="" onChange={(e) => { if (e.target.value) onChange(e.target.value); }} aria-label="Pakai suara yang sudah ada">
        <option value="">Pakai suara yang ada…</option>
        {existing.map((item) => <option key={item.path} value={item.path}>{item.label}</option>)}
      </select>}
      {value && <button type="button" className="secondary" onClick={() => playTableSound(value, 90, true)}><PlayIcon size={15} weight="fill" aria-hidden="true" />Dengar</button>}
      {value && !required && <button type="button" className="secondary admin-icon-btn" aria-label="Lepas suara" onClick={() => onChange(null)}><TrashIcon size={15} aria-hidden="true" /></button>}
    </div>
    <small>{value ? <code>{value}</code> : "Belum ada suara."} MP3, M4A, AAC, OGG, WAV, atau WebM · maks {limit} detik · maks 1 MB.</small>
    {note && <small className="admin-status">{note}</small>}
  </div>;
}
