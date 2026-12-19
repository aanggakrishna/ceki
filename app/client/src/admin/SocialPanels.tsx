import { useEffect, useState, type FormEvent } from "react";
import { PlayIcon, PlusIcon, SpeakerHighIcon, TrashIcon, XIcon } from "@phosphor-icons/react";
import type { TableActionEffect } from "@ceki/shared";
import { ACTION_ICONS, ActionIcon, EFFECT_LABEL, type ActionIconName } from "../lib/tableActions";
import { playTableSound } from "../lib/tableSounds";
import { rpc } from "./api";
import { SoundField } from "./SoundField";

// ── Table actions ("Aksi" menu at the side of the table) ─────
type Action = { code: string; title: string; line: string; icon: ActionIconName; effect: TableActionEffect; sound_path: string | null; is_active: boolean; sort_order: number };
type ActionDraft = Action & { old_code: string };

export function TableActionsPanel() {
  const [rows, setRows] = useState<Action[]>([]);
  const [sounds, setSounds] = useState<Sound[]>([]);
  const [editing, setEditing] = useState<ActionDraft | null>(null);
  const [message, setMessage] = useState("");
  const load = () => rpc<Action[]>("admin_list_table_actions").then(setRows).catch((e: unknown) => setMessage((e as Error).message));
  useEffect(() => {
    void load();
    void rpc<Sound[]>("admin_list_table_sounds").then(setSounds).catch(() => undefined);
  }, []);

  const save = async (draft: ActionDraft) => {
    try { await rpc("admin_save_table_action", { p: draft }); setEditing(null); setMessage(`${draft.title} disimpan.`); await load(); }
    catch (e) { setMessage((e as Error).message); }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); if (editing) void save(editing); };
  const remove = async (row: Action) => {
    if (!confirm(`Hapus aksi ${row.title}? Nonaktifkan saja jika mungkin dipakai lagi.`)) return;
    try { await rpc("admin_delete_table_action", { p_code: row.code }); setMessage("Aksi dihapus."); await load(); }
    catch (e) { setMessage((e as Error).message); }
  };

  return <>
    <div className="admin-toolbar">
      <p className="admin-muted">Menu “Aksi” di pinggir meja. Hanya yang aktif yang muncul; server memuat ulang setiap menit. Jeda antaraksi diatur di Setting → Meja &amp; Permainan.</p>
      <button type="button" onClick={() => setEditing({ old_code: "", code: "", title: "", line: "", icon: "coffee", effect: "none", sound_path: null, is_active: true, sort_order: rows.length + 1 })}>
        <PlusIcon size={16} aria-hidden="true" />Aksi</button>
    </div>
    {message && <p className="admin-status" role="status">{message}</p>}
    <div className="admin-actions-list">{rows.map((row) => <article key={row.code} className={`admin-action ${row.is_active ? "" : "is-off"}`}>
      <span className="admin-action-icon"><ActionIcon name={row.icon} size={26} /></span>
      <div className="admin-action-text">
        <strong>{row.title}</strong>
        <small>“{row.line}”</small>
        <small className="admin-sub"><code>{row.code}</code> · {EFFECT_LABEL[row.effect]} · {row.sound_path ? "bersuara" : "tanpa suara"} · urutan {row.sort_order}</small>
      </div>
      {row.sound_path ? <button type="button" className="secondary admin-icon-btn" aria-label={`Dengar suara ${row.title}`} onClick={() => playTableSound(row.sound_path, 90, true)}>
        <SpeakerHighIcon size={16} aria-hidden="true" /></button> : <span />}
      <label className="admin-check"><input type="checkbox" checked={row.is_active}
        onChange={(e) => void save({ ...row, old_code: row.code, is_active: e.target.checked })} />Aktif</label>
      <div className="admin-actions">
        <button type="button" className="secondary" onClick={() => setEditing({ ...row, old_code: row.code })}>Ubah</button>
        <button type="button" className="secondary admin-icon-btn" aria-label={`Hapus ${row.title}`} onClick={() => void remove(row)}><TrashIcon size={15} aria-hidden="true" /></button>
      </div>
    </article>)}</div>

    {editing && <div className="admin-drawer-backdrop is-center" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditing(null); }}>
      <section className="admin-modal is-wide" role="dialog" aria-modal="true" aria-label="Aksi meja">
        <header><h2>{editing.old_code ? "Ubah aksi" : "Aksi baru"}</h2>
          <button type="button" className="admin-close" onClick={() => setEditing(null)} aria-label="Tutup"><XIcon size={18} aria-hidden="true" /></button></header>
        <form className="admin-form" onSubmit={submit}>
          <label>Judul di menu<input required minLength={2} maxLength={30} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="Nitip kopi" /></label>
          <label>Kode<input required pattern="[a-z0-9-]{2,30}" value={editing.code} onChange={(e) => setEditing({ ...editing, code: e.target.value.toLowerCase() })} placeholder="coffee" /></label>
          <label className="is-wide">Pesan yang muncul di meja<input required minLength={2} maxLength={80} value={editing.line} onChange={(e) => setEditing({ ...editing, line: e.target.value })} placeholder="Ada yang nitip kopi untuk meja!" /></label>
          <label>Efek<select value={editing.effect} onChange={(e) => setEditing({ ...editing, effect: e.target.value as TableActionEffect })}>
            {(Object.keys(EFFECT_LABEL) as TableActionEffect[]).map((effect) => <option key={effect} value={effect}>{EFFECT_LABEL[effect]}</option>)}</select></label>
          <label>Urutan<input type="number" value={editing.sort_order} onChange={(e) => setEditing({ ...editing, sort_order: Number(e.target.value) })} /></label>
          <div className="is-wide">
            <span className="admin-field-label">Ikon</span>
            <div className="admin-icon-grid" role="radiogroup" aria-label="Ikon aksi">
              {(Object.keys(ACTION_ICONS) as ActionIconName[]).map((name) => <button key={name} type="button" role="radio" aria-checked={editing.icon === name}
                className={editing.icon === name ? "is-active" : ""} onClick={() => setEditing({ ...editing, icon: name })} title={ACTION_ICONS[name].label}>
                <ActionIcon name={name} size={22} /><small>{ACTION_ICONS[name].label}</small>
              </button>)}
            </div>
          </div>
          <div className="is-wide">
            <span className="admin-field-label">Suara saat aksi dipakai (opsional)</span>
            <SoundField value={editing.sound_path} onChange={(path) => setEditing((current) => current && { ...current, sound_path: path })}
              name={editing.code || editing.title || "aksi"} existing={sounds.map((sound) => ({ label: `${sound.emoji ?? "🔊"} ${sound.name}`, path: sound.sound_path }))} />
          </div>
          <div className="is-wide admin-action-preview">
            <span className="admin-field-label">Pratinjau</span>
            <div className="table-action-popup is-static"><span aria-hidden="true"><ActionIcon name={editing.icon} /></span>
              <div><strong>{editing.line || "Pesan aksi"}</strong><small>Nama pemain · aksi meja</small></div></div>
          </div>
          <label className="admin-check"><input type="checkbox" checked={editing.is_active} onChange={(e) => setEditing({ ...editing, is_active: e.target.checked })} />Aktif</label>
          <footer><button type="button" className="secondary" onClick={() => setEditing(null)}>Batal</button><button>Simpan</button></footer>
        </form>
      </section>
    </div>}
  </>;
}

// ── Emoji reactions ─────────────────────────────────────────
type Emoji = { emoji: string; label: string; is_active: boolean; sort_order: number };

export function ReactionEmojisPanel() {
  const [rows, setRows] = useState<Emoji[]>([]);
  const [emoji, setEmoji] = useState("");
  const [label, setLabel] = useState("");
  const [message, setMessage] = useState("");
  const load = () => rpc<Emoji[]>("admin_list_reaction_emojis").then(setRows).catch((e: unknown) => setMessage((e as Error).message));
  useEffect(() => { void load(); }, []);
  const save = async (oldEmoji: string | null, next: Emoji) => {
    try { await rpc("admin_save_reaction_emoji", { p_old_emoji: oldEmoji, p_emoji: next.emoji, p_label: next.label, p_active: next.is_active, p_sort: next.sort_order }); await load(); return true; }
    catch (e) { setMessage((e as Error).message); return false; }
  };
  const active = rows.filter((row) => row.is_active).length;

  return <>
    <p className="admin-muted">Klik emoji untuk menyalakan atau mematikannya. Yang menyala muncul di menu reaksi pemain, sesuai urutan. Saat ini <b>{active}</b> emoji aktif.</p>
    {message && <p className="admin-status" role="status">{message}</p>}
    <form className="admin-toolbar" onSubmit={(e) => { e.preventDefault(); void save(null, { emoji: emoji.trim(), label, is_active: true, sort_order: rows.length + 1 }).then((ok) => { if (ok) { setEmoji(""); setLabel(""); setMessage("Emoji ditambahkan."); } }); }}>
      <input className="admin-emoji-input" value={emoji} onChange={(e) => setEmoji(e.target.value)} maxLength={16} placeholder="Tempel emoji" required aria-label="Emoji baru" />
      <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={30} placeholder="Keterangan (opsional)" aria-label="Keterangan emoji" />
      <button><PlusIcon size={16} aria-hidden="true" />Tambah</button>
    </form>
    <div className="admin-emoji-grid">{rows.map((row) => <div key={row.emoji} className={`admin-emoji ${row.is_active ? "is-on" : ""}`}>
      <button type="button" className="admin-emoji-toggle" aria-pressed={row.is_active} title={row.is_active ? "Matikan" : "Nyalakan"}
        onClick={() => void save(row.emoji, { ...row, is_active: !row.is_active })}>
        <span className="admin-emoji-glyph">{row.emoji}</span><small>{row.label || "—"}</small>
      </button>
      <div className="admin-emoji-tools">
        <input type="number" aria-label={`Urutan ${row.emoji}`} defaultValue={row.sort_order}
          onBlur={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n !== row.sort_order) void save(row.emoji, { ...row, sort_order: n }); }} />
        <button type="button" className="secondary admin-icon-btn" aria-label={`Hapus ${row.emoji}`}
          onClick={() => void rpc("admin_delete_reaction_emoji", { p_emoji: row.emoji }).then(load).catch((e: unknown) => setMessage((e as Error).message))}>
          <TrashIcon size={14} aria-hidden="true" /></button>
      </div>
    </div>)}</div>
  </>;
}

// ── Soundboard ("Suara" button next to the emoji button) ────
type Sound = { code: string; name: string; sound_path: string; emoji: string | null; is_active: boolean; sort_order: number };
type SoundDraft = Omit<Sound, "sound_path"> & { sound_path: string | null; old_code: string };

export function TableSoundsPanel() {
  const [rows, setRows] = useState<Sound[]>([]);
  const [editing, setEditing] = useState<SoundDraft | null>(null);
  const [message, setMessage] = useState("");
  const load = () => rpc<Sound[]>("admin_list_table_sounds").then(setRows).catch((e: unknown) => setMessage((e as Error).message));
  useEffect(() => { void load(); }, []);

  const save = async (draft: SoundDraft) => {
    try { await rpc("admin_save_table_sound", { p: draft }); setEditing(null); setMessage(`${draft.name} disimpan.`); await load(); }
    catch (e) { setMessage((e as Error).message); }
  };
  const remove = async (row: Sound) => {
    if (!confirm(`Hapus suara ${row.name}?`)) return;
    try { await rpc("admin_delete_table_sound", { p_code: row.code }); setMessage("Suara dihapus."); await load(); }
    catch (e) { setMessage((e as Error).message); }
  };

  return <>
    <div className="admin-toolbar">
      <p className="admin-muted">Tombol speaker di samping emoji. Semua pemain di meja mendengar suara yang dipilih. Jeda, volume, dan durasi maksimal diatur di Setting → Suara.</p>
      <button type="button" onClick={() => setEditing({ old_code: "", code: "", name: "", sound_path: null, emoji: "", is_active: true, sort_order: rows.length + 1 })}>
        <PlusIcon size={16} aria-hidden="true" />Suara</button>
    </div>
    {message && <p className="admin-status" role="status">{message}</p>}
    <div className="admin-sound-grid">{rows.map((row) => <article key={row.code} className={`admin-sound ${row.is_active ? "is-on" : ""}`}>
      <button type="button" className="admin-sound-play" onClick={() => playTableSound(row.sound_path, 90, true)} aria-label={`Dengar ${row.name}`}>
        <span className="admin-emoji-glyph">{row.emoji || "🔊"}</span><PlayIcon size={14} weight="fill" aria-hidden="true" />
      </button>
      <div className="admin-action-text"><strong>{row.name}</strong><small className="admin-sub"><code>{row.code}</code> · urutan {row.sort_order}</small></div>
      <label className="admin-check"><input type="checkbox" checked={row.is_active}
        onChange={(e) => void save({ ...row, old_code: row.code, is_active: e.target.checked })} />Aktif</label>
      <div className="admin-actions">
        <button type="button" className="secondary" onClick={() => setEditing({ ...row, old_code: row.code })}>Ubah</button>
        <button type="button" className="secondary admin-icon-btn" aria-label={`Hapus ${row.name}`} onClick={() => void remove(row)}><TrashIcon size={15} aria-hidden="true" /></button>
      </div>
    </article>)}</div>

    {editing && <div className="admin-drawer-backdrop is-center" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditing(null); }}>
      <section className="admin-modal" role="dialog" aria-modal="true" aria-label="Suara">
        <header><h2>{editing.old_code ? "Ubah suara" : "Suara baru"}</h2>
          <button type="button" className="admin-close" onClick={() => setEditing(null)} aria-label="Tutup"><XIcon size={18} aria-hidden="true" /></button></header>
        <form className="admin-form" onSubmit={(e) => { e.preventDefault(); if (!editing.sound_path) { setMessage("Unggah file suara dulu."); return; } void save(editing); }}>
          <label>Nama<input required minLength={2} maxLength={30} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Gong" /></label>
          <label>Kode<input required pattern="[a-z0-9-]{2,30}" value={editing.code} onChange={(e) => setEditing({ ...editing, code: e.target.value.toLowerCase() })} placeholder="gong" /></label>
          <label>Emoji di tombol<input maxLength={16} value={editing.emoji ?? ""} onChange={(e) => setEditing({ ...editing, emoji: e.target.value })} placeholder="🔔" /></label>
          <label>Urutan<input type="number" value={editing.sort_order} onChange={(e) => setEditing({ ...editing, sort_order: Number(e.target.value) })} /></label>
          <div className="is-wide">
            <span className="admin-field-label">File suara</span>
            <SoundField value={editing.sound_path} required onChange={(path) => setEditing((current) => current && { ...current, sound_path: path })} name={editing.code || editing.name || "suara"} />
          </div>
          <label className="admin-check"><input type="checkbox" checked={editing.is_active} onChange={(e) => setEditing({ ...editing, is_active: e.target.checked })} />Aktif</label>
          <footer><button type="button" className="secondary" onClick={() => setEditing(null)}>Batal</button><button>Simpan</button></footer>
        </form>
      </section>
    </div>}
  </>;
}
