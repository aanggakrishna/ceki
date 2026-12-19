import { useEffect, useMemo, useState } from "react";
import { ArrowCounterClockwiseIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { formatDate, rpc } from "./api";

type Setting = {
  key: string; group_key: string; group_label: string | null; group_description: string | null; group_order: number;
  label: string; description: string; value_type: "int" | "bool"; value: number | boolean; default_value: number | boolean;
  min_value: number | null; max_value: number | null; unit: string | null; updated_at: string; updated_by: string | null;
};

export function SettingsTab() {
  const [settings, setSettings] = useState<Setting[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string | boolean>>({});
  const [group, setGroup] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState<string | null>(null);

  const load = async () => {
    try {
      const rows = await rpc<Setting[]>("admin_list_settings");
      setSettings(rows);
      setGroup((current) => current ?? rows[0]?.group_key ?? null);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Setting gagal dimuat."); }
  };
  useEffect(() => { void load(); }, []);

  const groups = useMemo(() => {
    const map = new Map<string, { key: string; label: string; description: string; count: number }>();
    for (const s of settings) {
      const item = map.get(s.group_key) ?? { key: s.group_key, label: s.group_label ?? s.group_key, description: s.group_description ?? "", count: 0 };
      item.count += 1;
      map.set(s.group_key, item);
    }
    return [...map.values()];
  }, [settings]);
  const q = search.trim().toLowerCase();
  const shown = settings.filter((s) => q
    ? `${s.label} ${s.description} ${s.key} ${s.group_label}`.toLowerCase().includes(q)
    : s.group_key === group);
  const current = groups.find((g) => g.key === group);

  const save = async (s: Setting, raw: string | boolean) => {
    const value = s.value_type === "bool" ? Boolean(raw) : Number(raw);
    if (s.value_type === "int" && (!Number.isInteger(value) || String(raw).trim() === "")) { setMessage(`${s.label}: isi bilangan bulat.`); return; }
    setSaving(s.key);
    try {
      await rpc("admin_set_setting", { p_key: s.key, p_value: value });
      setDrafts((d) => { const next = { ...d }; delete next[s.key]; return next; });
      setMessage(`${s.label} disimpan.`);
      await load();
    } catch (error) { setMessage(`${s.label}: ${error instanceof Error ? error.message : "gagal disimpan."}`); }
    setSaving(null);
  };

  return <section className="admin-section">
    <header className="admin-section-head"><h1>Setting</h1>
      <label className="admin-search"><MagnifyingGlassIcon size={17} aria-hidden="true" />
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari setting" />
      </label>
    </header>
    {message && <p className="admin-status" role="status">{message}</p>}
    <div className="admin-split">
      <nav className="admin-side" aria-label="Grup setting">
        {groups.map((g) => <button key={g.key} type="button" aria-pressed={!q && g.key === group} onClick={() => { setGroup(g.key); setSearch(""); }}>
          <span>{g.label}</span><small>{g.count}</small>
        </button>)}
      </nav>
      <div className="admin-settings">
        {!q && current && <p className="admin-muted">{current.description}</p>}
        {q && <p className="admin-muted">{shown.length} hasil untuk “{search.trim()}”.</p>}
        {shown.map((s) => {
          const draft = drafts[s.key];
          const value = draft ?? (s.value_type === "bool" ? Boolean(s.value) : String(s.value));
          const dirty = draft !== undefined && String(draft) !== String(s.value);
          const isDefault = String(s.value) === String(s.default_value);
          return <article key={s.key} className={`admin-setting ${dirty ? "is-dirty" : ""}`}>
            <div className="admin-setting-text">
              <strong>{s.label}</strong>
              {q && <small className="admin-tag is-muted">{s.group_label}</small>}
              {s.description && <small>{s.description}</small>}
              <small className="admin-sub">Bawaan {s.value_type === "bool" ? (s.default_value ? "ya" : "tidak") : `${s.default_value} ${s.unit ?? ""}`}
                {s.min_value != null ? ` · ${s.min_value}–${s.max_value}` : ""}
                {s.updated_by ? ` · diubah ${s.updated_by}, ${formatDate(s.updated_at)}` : ""}</small>
            </div>
            <div className="admin-setting-input">
              {s.value_type === "bool"
                ? <label className="admin-switch"><input type="checkbox" checked={Boolean(value)} disabled={saving === s.key}
                    onChange={(e) => void save(s, e.target.checked)} /><span>{value ? "Ya" : "Tidak"}</span></label>
                : <>
                  <input type="number" step={1} min={s.min_value ?? undefined} max={s.max_value ?? undefined} value={String(value)}
                    onChange={(e) => setDrafts((d) => ({ ...d, [s.key]: e.target.value }))}
                    onKeyDown={(e) => { if (e.key === "Enter" && dirty) void save(s, String(value)); }} />
                  {s.unit && <span className="admin-unit">{s.unit}</span>}
                  <button type="button" disabled={!dirty || saving === s.key} onClick={() => void save(s, String(value))}>Simpan</button>
                </>}
              {!isDefault && <button type="button" className="secondary admin-icon-btn" title="Kembalikan bawaan" aria-label={`Kembalikan ${s.label} ke bawaan`}
                disabled={saving === s.key} onClick={() => void save(s, s.value_type === "bool" ? Boolean(s.default_value) : String(s.default_value))}>
                <ArrowCounterClockwiseIcon size={15} aria-hidden="true" /></button>}
            </div>
          </article>;
        })}
      </div>
    </div>
  </section>;
}
