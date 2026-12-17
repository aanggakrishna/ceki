import { useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { getBrowserValue, removeBrowserValue, setBrowserValue } from "../lib/browserStorage";
import { GoogleLogoIcon, XIcon } from "@phosphor-icons/react";

export function AccountAccess({ onOpenProfile, openRequest = 0, hideTrigger = false }: { onOpenProfile?: () => void; openRequest?: number; hideTrigger?: boolean }) {
  const client = supabase;
  const [user, setUser] = useState<User | null>(null);
  const [open, setOpen] = useState(false);
  const [socialBusy, setSocialBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const onOpenProfileRef = useRef(onOpenProfile);

  useEffect(() => { onOpenProfileRef.current = onOpenProfile; }, [onOpenProfile]);

  useEffect(() => {
    if (!openRequest) return;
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
  // One Google button covers both cases: Supabase creates the account for a new
  // player and signs a returning player back in. Guests only play offline bots,
  // so there is no guest progress to link.
  const signInWithGoogle = async () => {
    if (!client) return;
    setSocialBusy(true);
    setNotice(null);
    setBrowserValue("ceki-open-profile-after-auth", "1", "session");
    try {
      const result = await client.auth.signInWithOAuth({ provider: "google", options: { redirectTo: window.location.origin } });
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
        {isAnonymous ? "Daftar / Masuk" : "Profil pemain"}
      </button>}
      {open && (
        <div className="account-access-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setOpen(false);
        }}>
          <section className="account-access-dialog" role="dialog" aria-modal="true" aria-labelledby="account-access-title">
            <header>
              <div>
                <span>AKUN CEKI</span>
                <h2 id="account-access-title">Daftar / Masuk</h2>
              </div>
              <button type="button" className="account-access-close" onClick={() => setOpen(false)} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button>
            </header>
            <p>Main online, Ceki Kilat, dan komunitas perlu akun. Belum punya akun? Akun dibuat otomatis saat pertama kali masuk dengan Google.</p>
            <button type="button" className="account-google-button" disabled={socialBusy}
              onClick={() => void signInWithGoogle()}>
              <GoogleLogoIcon size={20} weight="bold" aria-hidden="true" />
              {socialBusy ? "Menghubungkan ke Google…" : "Lanjutkan dengan Google"}
            </button>
            <div className="account-access-divider"><span>tanpa akun, kamu tetap bisa latihan lawan bot</span></div>
            {notice && <p className="account-access-notice" role="status">{notice}</p>}
          </section>
        </div>
      )}
    </div>
  );
}
