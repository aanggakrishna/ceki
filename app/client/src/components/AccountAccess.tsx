import { useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { ensureSupabaseSession, supabase } from "../lib/supabase";
import { getBrowserValue, removeBrowserValue, setBrowserValue } from "../lib/browserStorage";
import { GoogleLogoIcon, XIcon } from "@phosphor-icons/react";

export function AccountAccess({ onOpenProfile, openRequest = 0, hideTrigger = false }: { onOpenProfile?: () => void; openRequest?: number; hideTrigger?: boolean }) {
  const client = supabase;
  const [user, setUser] = useState<User | null>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"save" | "signin">("save");
  const [socialBusy, setSocialBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const onOpenProfileRef = useRef(onOpenProfile);

  useEffect(() => { onOpenProfileRef.current = onOpenProfile; }, [onOpenProfile]);

  useEffect(() => {
    if (!openRequest) return;
    setMode("save");
    setNotice(null);
    setOpen(true);
  }, [openRequest]);

  useEffect(() => {
    if (!client) return;
    const syncUser = (nextUser: User | null) => {
      setUser(nextUser);
      const linkedAccount = Boolean(nextUser && (!nextUser.is_anonymous || nextUser.email || nextUser.identities?.length));
      if (linkedAccount && getBrowserValue("ceki-open-profile-after-auth", "session") === "1") {
        removeBrowserValue("ceki-open-profile-after-auth", "session");
        onOpenProfileRef.current?.();
      }
    };
    void client.auth.getUser().then(({ data }) => syncUser(data.user));
    const { data } = client.auth.onAuthStateChange((_event, session) => syncUser(session?.user ?? null));
    return () => data.subscription.unsubscribe();
  }, [client]);

  if (!client) {
    if (hideTrigger) return null;
    return <span className="account-cloud-status" title="Atur VITE_SUPABASE_URL dan VITE_SUPABASE_PUBLISHABLE_KEY untuk mengaktifkan akun cloud">Akun cloud belum aktif</span>;
  }

  // Supabase can retain is_anonymous on a guest session while an email or
  // identity has already been attached. Treat those users as linked accounts.
  const isAnonymous = !user || (user.is_anonymous && !user.email && !(user.identities?.length));
  const signInWithGoogle = async () => {
    if (!client) return;
    setSocialBusy(true);
    setNotice(null);
    setBrowserValue("ceki-open-profile-after-auth", "1", "session");
    try {
      let result;
      if (mode === "save") {
        const session = await ensureSupabaseSession();
        if (!session) throw new Error("Sesi akun belum tersedia. Coba muat ulang halaman.");
        setUser(session.user);
        result = session.user.is_anonymous
          ? await client.auth.linkIdentity({ provider: "google", options: { redirectTo: window.location.origin } })
          : await client.auth.signInWithOAuth({ provider: "google", options: { redirectTo: window.location.origin } });
      } else {
        result = await client.auth.signInWithOAuth({ provider: "google", options: { redirectTo: window.location.origin } });
      }
      if (result.error) throw result.error;
    } catch (error) {
      removeBrowserValue("ceki-open-profile-after-auth", "session");
      setSocialBusy(false);
      setNotice(error instanceof Error ? error.message : "Tidak dapat memulai login Google.");
    }
  };

  return (
    <div className="account-access">
      {!hideTrigger && <button type="button" className="secondary account-access-trigger" onClick={() => {
        if (user && !isAnonymous && onOpenProfile) onOpenProfile();
        else { setOpen(true); setNotice(null); }
      }}>
        {isAnonymous ? "Simpan akun" : "Profil pemain"}
      </button>}
      {open && (
        <div className="account-access-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setOpen(false);
        }}>
          <section className="account-access-dialog" role="dialog" aria-modal="true" aria-labelledby="account-access-title">
            <header>
              <div>
                <span>AKUN CEKI</span>
                <h2 id="account-access-title">{mode === "save" && isAnonymous ? "Simpan progres bermain" : "Masuk ke akun"}</h2>
              </div>
              <button type="button" className="account-access-close" onClick={() => setOpen(false)} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button>
            </header>
            <p>{mode === "save" && isAnonymous
              ? "Tautkan akun Google agar profil dan progres bermainmu dapat dipulihkan di perangkat lain."
              : "Masuk dengan Google untuk memakai profil dan progres yang sudah tersimpan."}</p>
            <button type="button" className="account-google-button" disabled={socialBusy}
              onClick={() => void signInWithGoogle()}>
              <GoogleLogoIcon size={20} weight="bold" aria-hidden="true" />
              {socialBusy ? "Menghubungkan ke Google…" : mode === "save" && isAnonymous ? "Simpan akun dengan Google" : "Lanjutkan dengan Google"}
            </button>
            <div className="account-access-divider"><span>akun dilindungi Google</span></div>
            {notice && <p className="account-access-notice" role="status">{notice}</p>}
            {mode === "save" && isAnonymous && <button type="button" className="account-access-switch" onClick={() => { setMode("signin"); setNotice(null); }}>
              Sudah punya akun? Masuk dengan Google
            </button>}
            {mode === "signin" && <button type="button" className="account-access-switch" onClick={() => { setMode("save"); setNotice(null); }}>
              Kembali ke simpan progres
            </button>}
          </section>
        </div>
      )}
    </div>
  );
}
