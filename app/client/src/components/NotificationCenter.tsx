import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { XIcon } from "@phosphor-icons/react";

type Notice = { id: string; kind: string; title: string; body: string; payload: Record<string, unknown>; created_at: string; read_at: string | null; unread_count: number };

export function NotificationCenter({ onClose, onUnreadCountChange }: { onClose: () => void; onUnreadCountChange: (count: number) => void }) {
  const [items, setItems] = useState<Notice[]>([]);
  const [selected, setSelected] = useState<Notice | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const refresh = async () => {
    if (!supabase) { setLoading(false); return; }
    const { data, error } = await supabase.rpc("get_my_notifications");
    if (error) { setNotice(error.message); setLoading(false); return; }
    const rows = (data ?? []) as Notice[];
    setItems(rows);
    onUnreadCountChange(Number(rows[0]?.unread_count ?? 0));
    setLoading(false);
  };
  useEffect(() => { void refresh(); }, []);
  const openNotice = async (item: Notice) => {
    setSelected(item);
    if (item.read_at || !supabase) return;
    const { error } = await supabase.rpc("mark_notification_read", { p_id: item.id });
    if (error) { setNotice(error.message); return; }
    const readAt = new Date().toISOString();
    setItems((current) => current.map((row) => row.id === item.id ? { ...row, read_at: readAt } : row));
    onUnreadCountChange(Math.max(0, items.filter((row) => !row.read_at).length - 1));
  };
  const readAll = async () => {
    if (!supabase) return;
    const { error } = await supabase.rpc("mark_all_notifications_read");
    if (error) { setNotice(error.message); return; }
    setItems((current) => current.map((row) => ({ ...row, read_at: row.read_at ?? new Date().toISOString() })));
    onUnreadCountChange(0);
  };
  return <div className="community-modal-backdrop notification-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="notification-panel" role="dialog" aria-modal="true" aria-labelledby="notifications-title">
      <header><div><span className="home-eyebrow">AKTIVITAS</span><h2 id="notifications-title">Notifikasi</h2></div><button type="button" className="community-modal-close" onClick={onClose} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button></header>
      {notice && <p className="community-notice" role="status">{notice}</p>}
      <button type="button" className="notification-read-all" disabled={!items.some((item) => !item.read_at)} onClick={() => void readAll()}>Tandai semua dibaca</button>
      <div className="notification-list">{loading ? <p>Memuat notifikasi…</p> : items.length ? items.map((item) => <button key={item.id} type="button" className={`notification-row ${item.read_at ? "is-read" : "is-unread"}`} onClick={() => void openNotice(item)}>
        <span className="notification-dot" aria-hidden="true" /><span><strong>{item.title}</strong><small>{item.body}</small><time>{new Date(item.created_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}</time></span>
      </button>) : <p className="community-empty">Belum ada notifikasi.</p>}</div>
      {selected && <div className="notification-detail" role="status"><button type="button" onClick={() => setSelected(null)} aria-label="Tutup detail" title="Tutup detail" data-tooltip="Tutup detail"><XIcon size={20} aria-hidden="true" /></button><strong>{selected.title}</strong><p>{selected.body}</p><small>{new Date(selected.created_at).toLocaleString("id-ID", { dateStyle: "full", timeStyle: "short" })}</small></div>}
    </section>
  </div>;
}
