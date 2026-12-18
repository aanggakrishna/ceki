import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { supabase } from "../lib/supabase";
import { BellIcon, CheckIcon, ChecksIcon, HandshakeIcon, UserPlusIcon, UsersThreeIcon, XIcon } from "@phosphor-icons/react";
import { RdHeader } from "./redesign/Decor";
import { isInviteExpired } from "../lib/invites";
import { onServiceWorkerMessage } from "../lib/push";

type Notice = { id: string; kind: string; title: string; body: string; payload: Record<string, unknown>; created_at: string; read_at: string | null; unread_count: number };
type GameInvite = { invite_id: string; room_code: string };

const KIND_ICONS: Record<string, ReactNode> = {
  game_invite: <UsersThreeIcon size={20} aria-hidden="true" />,
  friend_request: <UserPlusIcon size={20} aria-hidden="true" />,
  friend_accepted: <HandshakeIcon size={20} aria-hidden="true" />,
};

/** Short Indonesian relative time: "2 mnt lalu", "3 jam lalu", "Kemarin", or a date. */
function relativeTime(value: string) {
  const date = new Date(value);
  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (minutes < 1) return "Baru saja";
  if (minutes < 60) return `${minutes} mnt lalu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Kemarin";
  return date.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
}

export function NotificationCenter({ onClose, onUnreadCountChange, onJoinRoom }: {
  onClose: () => void;
  onUnreadCountChange: (count: number) => void;
  onJoinRoom: (roomCode: string) => Promise<boolean>;
}) {
  const [items, setItems] = useState<Notice[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = async () => {
    if (!supabase) { setLoading(false); setNotice("Notifikasi perlu akun Ceki."); return; }
    const { data, error } = await supabase.rpc("get_my_notifications");
    if (error) { setNotice(error.message); setLoading(false); return; }
    const rows = (data ?? []) as Notice[];
    setItems(rows);
    onUnreadCountChange(Number(rows[0]?.unread_count ?? 0));
    setLoading(false);
  };
  useEffect(() => { void refresh(); }, []);
  // Re-check every 15 seconds so invite buttons disappear once five minutes pass.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  // A push received while this screen is open adds the new item right away.
  useEffect(() => onServiceWorkerMessage((message) => { if (message.type === "ceki-push") void refresh(); }), []);

  const markRead = async (item: Notice) => {
    if (item.read_at || !supabase) return;
    const { error } = await supabase.rpc("mark_notification_read", { p_id: item.id });
    if (error) { setNotice(error.message); return; }
    const readAt = new Date().toISOString();
    setItems((current) => {
      const next = current.map((row) => row.id === item.id ? { ...row, read_at: readAt } : row);
      onUnreadCountChange(next.filter((row) => !row.read_at).length);
      return next;
    });
  };
  const readAll = async () => {
    if (!supabase) return;
    const { error } = await supabase.rpc("mark_all_notifications_read");
    if (error) { setNotice(error.message); return; }
    setItems((current) => current.map((row) => ({ ...row, read_at: row.read_at ?? new Date().toISOString() })));
    onUnreadCountChange(0);
  };

  const findGameInvite = async (roomCode: string) => {
    const { data } = await supabase!.rpc("get_my_game_invites");
    return ((data ?? []) as GameInvite[]).find((invite) => invite.room_code === roomCode);
  };

  const answer = async (item: Notice, accept: boolean) => {
    if (!supabase) return;
    setBusyId(item.id);
    setNotice("");
    if (item.kind === "friend_request") {
      const playerId = String(item.payload.player_id ?? "");
      const { error } = await supabase.rpc("answer_friend_request", { p_player_id: playerId, p_accept: accept });
      if (error) setNotice(error.message);
      else setNotice(accept ? "Teman berhasil ditambahkan." : "Permintaan teman ditolak.");
      await markRead(item);
    } else if (item.kind === "game_invite") {
      const roomCode = String(item.payload.room_code ?? "");
      const invite = await findGameInvite(roomCode);
      await markRead(item);
      if (accept) {
        const joined = await onJoinRoom(roomCode);
        if (!joined) setNotice("Tidak bisa bergabung ke meja ini. Meja mungkin sudah dimulai atau ditutup.");
        else if (invite) await supabase.rpc("answer_friend_game_invite", { p_invite_id: invite.invite_id, p_accept: true });
      } else {
        if (invite) await supabase.rpc("answer_friend_game_invite", { p_invite_id: invite.invite_id, p_accept: false });
        setNotice("Undangan ditolak.");
      }
    }
    setBusyId(null);
  };

  const fresh = items.filter((item) => !item.read_at);
  const earlier = items.filter((item) => item.read_at);
  const renderItem = (item: Notice) => {
    const expired = item.kind === "game_invite" && isInviteExpired(item.created_at, clock);
    const actionable = !item.read_at && !expired && (item.kind === "friend_request" || item.kind === "game_invite");
    return <article key={item.id} className={`rd-notice-card ${item.read_at ? "is-read" : "is-unread"}`} onClick={actionable ? undefined : () => void markRead(item)}>
      <span className="rd-icon-circle">{KIND_ICONS[item.kind] ?? <BellIcon size={20} aria-hidden="true" />}</span>
      <div className="rd-notice-body">
        <div className="rd-notice-title"><strong>{item.title}</strong><time dateTime={item.created_at} title={new Date(item.created_at).toLocaleString("id-ID", { dateStyle: "full", timeStyle: "short" })}>{relativeTime(item.created_at)}</time></div>
        <p>{item.body}</p>
        {expired && !item.read_at && <small className="rd-notice-expired">Undangan sudah lewat 5 menit dan tidak berlaku lagi.</small>}
        {actionable && <div className="rd-notice-actions">
          <button type="button" className="rd-btn rd-btn-primary rd-btn-sm" disabled={busyId !== null} onClick={() => void answer(item, true)}><CheckIcon size={15} aria-hidden="true" />{item.kind === "game_invite" ? "Gabung" : "Terima"}</button>
          <button type="button" className="rd-btn rd-btn-outline rd-btn-sm" disabled={busyId !== null} onClick={() => void answer(item, false)}><XIcon size={15} aria-hidden="true" />Tolak</button>
        </div>}
      </div>
    </article>;
  };

  return <main className="rd-page rd-notifications">
    <RdHeader
      title="Notifikasi"
      onBack={onClose}
      action={<button type="button" className="rd-text-action" disabled={!fresh.length} onClick={() => void readAll()}><ChecksIcon size={17} aria-hidden="true" />Tandai semua dibaca</button>}
    />
    {notice && <p className="rd-notice" role="status">{notice}</p>}
    {loading ? <div className="rd-empty-card">Memuat notifikasi…</div> : items.length ? <>
      <section className="rd-group">
        <h2 className="rd-section-label">Baru ({fresh.length})</h2>
        {fresh.length ? fresh.map(renderItem) : <p className="rd-hint">Tidak ada notifikasi baru.</p>}
      </section>
      {earlier.length > 0 && <section className="rd-group">
        <h2 className="rd-section-label">Sebelumnya</h2>
        {earlier.map(renderItem)}
      </section>}
    </> : <div className="rd-empty-card"><BellIcon size={30} aria-hidden="true" /><strong>Belum ada notifikasi.</strong><span>Undangan main dan permintaan teman akan muncul di sini.</span></div>}
  </main>;
}
