import { useState } from "react";
import { AVATAR_STYLES, randomAvatarSeed, type AvatarStyleId } from "../lib/avatars";
import { supabase } from "../lib/supabase";
import { getBrowserValue } from "../lib/browserStorage";
import { PlayerAvatar } from "./PlayerAvatar";

export function ProfileSetup({ onComplete }: { onComplete: (name: string) => void }) {
  const [name, setName] = useState(() => {
    const savedName = getBrowserValue("ceki-name");
    return savedName === "Pemain" ? "" : savedName || "";
  });
  const [style, setStyle] = useState<AvatarStyleId>("lorelei-neutral");
  const [seed] = useState(randomAvatarSeed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    const displayName = name.trim().slice(0, 20);
    if (!displayName) { setError("Isi nama yang akan terlihat pemain lain."); return; }
    if (!supabase) return;
    setBusy(true); setError("");
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) { setBusy(false); setError("Sesi akun habis. Masuk kembali untuk melanjutkan."); return; }
    const { error: saveError } = await supabase.from("profiles").update({ display_name: displayName, avatar_style: style, avatar_seed: seed }).eq("id", auth.user.id);
    setBusy(false);
    if (saveError) {
      setError(saveError.code === "23514"
        ? "Database Supabase belum memakai daftar avatar terbaru. Jalankan migration 0008_avatar_style_ids.sql, lalu coba simpan lagi."
        : saveError.message);
      return;
    }
    onComplete(displayName);
  };
  return <div className="profile-setup-backdrop">
    <section className="profile-setup-card" role="dialog" aria-modal="true" aria-labelledby="profile-setup-title">
      <span className="home-eyebrow">LANGKAH PERTAMA</span>
      <h2 id="profile-setup-title">Siapkan profilmu</h2>
      <p>Pilih nama dan avatar yang akan terlihat di meja, komunitas, serta undangan.</p>
      <PlayerAvatar name={name || "Ceki"} avatar_style={style} avatar_seed={seed} className="profile-setup-avatar" />
      <label>Nama pemain<input autoFocus maxLength={20} value={name} onChange={(event) => setName(event.target.value)} placeholder="Contoh: Made" /></label>
      <div className="profile-setup-avatar-options" aria-label="Pilih gaya avatar">
        {AVATAR_STYLES.map((avatar) => <button type="button" key={avatar.id} className={style === avatar.id ? "selected" : ""} onClick={() => setStyle(avatar.id)}>
          <PlayerAvatar name={name || "Ceki"} avatar_style={avatar.id} avatar_seed={seed} /><span>{avatar.label}</span>
        </button>)}
      </div>
      {error && <p className="profile-setup-error" role="alert">{error}</p>}
      <button type="button" className="profile-setup-save" disabled={busy} onClick={() => void save()}>{busy ? "Menyimpan…" : "Simpan profil"}</button>
    </section>
  </div>;
}
