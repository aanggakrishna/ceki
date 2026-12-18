import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { BellIcon, MapPinIcon, MicrophoneIcon } from "@phosphor-icons/react";
import { disablePush, enablePush, pushConfigured, pushEnabledPreference, pushSupported } from "../lib/push";

type PermissionKind = "notifications" | "microphone" | "geolocation";
type PermissionStateLabel = "granted" | "denied" | "prompt" | "unsupported" | "unknown";

const STATE_TEXT: Record<PermissionStateLabel, string> = {
  granted: "Diizinkan",
  denied: "Ditolak",
  prompt: "Belum diminta",
  unsupported: "Tidak didukung",
  unknown: "Belum diketahui",
};

function supported(kind: PermissionKind) {
  if (kind === "notifications") return "Notification" in window;
  if (kind === "microphone") return Boolean(navigator.mediaDevices?.getUserMedia);
  return "geolocation" in navigator;
}

async function readPermission(kind: PermissionKind): Promise<PermissionStateLabel> {
  if (!supported(kind)) return "unsupported";
  if (kind === "notifications") {
    const value = Notification.permission;
    return value === "default" ? "prompt" : value;
  }
  try {
    const status = await navigator.permissions.query({ name: kind as PermissionName });
    return status.state;
  } catch {
    // Firefox and older Safari cannot query the microphone permission.
    return "unknown";
  }
}

function PermissionRow({ icon, title, detail, state, action }: { icon: ReactNode; title: string; detail: string; state: PermissionStateLabel; action: ReactNode }) {
  return <article className="rd-list-item rd-permission-item">
    <span className="rd-icon-circle">{icon}</span>
    <div className="rd-list-text">
      <strong>{title}</strong>
      <small>{detail}</small>
      <span className={`rd-permission-state is-${state}`}>{STATE_TEXT[state]}</span>
    </div>
    <div className="rd-row-actions">{action}</div>
  </article>;
}

/** Notification, microphone and location permissions in one place. */
export function PermissionSettings({ disabled, onNotice }: { disabled: boolean; onNotice: (message: string) => void }) {
  const [states, setStates] = useState<Record<PermissionKind, PermissionStateLabel>>({ notifications: "unknown", microphone: "unknown", geolocation: "unknown" });
  const [pushOn, setPushOn] = useState(() => pushEnabledPreference());
  const [busy, setBusy] = useState<PermissionKind | null>(null);

  const refresh = useCallback(async () => {
    const [notifications, microphone, geolocation] = await Promise.all([
      readPermission("notifications"), readPermission("microphone"), readPermission("geolocation"),
    ]);
    setStates({ notifications, microphone, geolocation });
    setPushOn(pushEnabledPreference() && notifications === "granted");
  }, []);

  useEffect(() => {
    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  const run = async (kind: PermissionKind, task: () => Promise<string>) => {
    setBusy(kind);
    try { onNotice(await task()); } finally { setBusy(null); await refresh(); }
  };

  const toggleNotifications = () => run("notifications", async () => {
    if (pushOn) { await disablePush(); return "Notifikasi push dimatikan untuk perangkat ini."; }
    const result = await enablePush();
    return result.ok ? "Notifikasi push aktif. Undangan dan permintaan teman akan muncul walau aplikasi ditutup." : result.error ?? "Notifikasi gagal diaktifkan.";
  });
  const askMicrophone = () => run("microphone", async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      stream.getTracks().forEach((track) => track.stop());
      return "Mikrofon diizinkan. Kamu bisa bicara dengan pemain lain di meja online.";
    } catch (error) {
      return error instanceof Error && error.name === "NotAllowedError"
        ? "Izin mikrofon ditolak. Ubah lewat pengaturan situs di browser."
        : "Mikrofon tidak tersedia di perangkat ini.";
    }
  });
  const askLocation = () => run("geolocation", () => new Promise<string>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve("Lokasi diizinkan. Aktifkan \"area sekitar\" di bawah untuk menemukan pemain terdekat."),
      (error) => resolve(error.code === error.PERMISSION_DENIED ? "Izin lokasi ditolak. Ubah lewat pengaturan situs di browser." : "Lokasi tidak tersedia saat ini."),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 },
    );
  }));

  const notificationDetail = !pushSupported()
    ? "Browser ini belum mendukung push. Di iPhone, pasang Ceki ke Layar Utama dulu."
    : !pushConfigured() ? "Undangan main dan permintaan teman. Push server belum dikonfigurasi."
    : pushOn ? "Push aktif di perangkat ini." : "Terima undangan main dan permintaan teman walau aplikasi ditutup.";
  const button = (kind: PermissionKind, label: string, onClick: () => void, extraDisabled = false) => (
    <button type="button" className="rd-btn rd-btn-outline rd-btn-sm" disabled={disabled || busy !== null || extraDisabled} onClick={onClick}>
      {busy === kind ? "Meminta…" : label}
    </button>
  );

  return <section className="rd-group" aria-label="Izin aplikasi">
    <span className="rd-label">Izin aplikasi</span>
    <div className="rd-list">
      <PermissionRow icon={<BellIcon size={19} aria-hidden="true" />} title="Notifikasi" detail={notificationDetail} state={states.notifications}
        action={button("notifications", pushOn ? "Matikan" : "Izinkan", () => void toggleNotifications(), states.notifications === "unsupported" || (!pushOn && states.notifications === "denied"))} />
      <PermissionRow icon={<MicrophoneIcon size={19} aria-hidden="true" />} title="Mikrofon" detail="Obrolan suara dengan pemain di meja online." state={states.microphone}
        action={button("microphone", states.microphone === "granted" ? "Uji ulang" : "Izinkan", () => void askMicrophone(), states.microphone === "unsupported")} />
      <PermissionRow icon={<MapPinIcon size={19} aria-hidden="true" />} title="Lokasi (GPS)" detail="Menemukan pemain di sekitarmu. Disimpan sebagai area kasar." state={states.geolocation}
        action={button("geolocation", states.geolocation === "granted" ? "Uji ulang" : "Izinkan", () => void askLocation(), states.geolocation === "unsupported")} />
    </div>
    <p className="rd-hint">Izin yang sudah ditolak hanya bisa diubah dari pengaturan situs di browser (ikon gembok di sebelah alamat web).</p>
  </section>;
}
