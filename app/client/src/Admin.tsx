import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { ChartBarIcon, DatabaseIcon, GearSixIcon, SignOutIcon, TrophyIcon, UsersIcon } from "@phosphor-icons/react";
import { supabase } from "./lib/supabase";
import { rpc } from "./admin/api";
import { DashboardTab } from "./admin/DashboardTab";
import { UsersTab } from "./admin/UsersTab";
import { SettingsTab } from "./admin/SettingsTab";
import { MasterDataTab } from "./admin/MasterDataTab";
import { SeasonsTab } from "./admin/SeasonsTab";
import "./admin.css";

type Tab = "dashboard" | "users" | "settings" | "master" | "seasons";
const TABS: { id: Tab; label: string; Icon: typeof UsersIcon }[] = [
  { id: "dashboard", label: "Dashboard", Icon: ChartBarIcon },
  { id: "users", label: "Pengguna", Icon: UsersIcon },
  { id: "settings", label: "Setting", Icon: GearSixIcon },
  { id: "master", label: "Master Data", Icon: DatabaseIcon },
  { id: "seasons", label: "Musim", Icon: TrophyIcon },
];
type Gate = "loading" | "signed-out" | "not-admin" | "ready" | "unavailable";

/** /admin: Google accounts listed in admin_users (migration 0013) only. */
export default function Admin() {
  const [gate, setGate] = useState<Gate>("loading");
  const [session, setSession] = useState<Session | null>(null);
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(location.search).get("tab") as Tab) || "dashboard");
  const [message, setMessage] = useState("");

  const check = useCallback(async (next: Session | null) => {
    setSession(next);
    if (!supabase) { setGate("unavailable"); return; }
    if (!next || next.user.is_anonymous) { setGate("signed-out"); return; }
    try {
      setGate(await rpc<boolean>("ceki_is_admin") ? "ready" : "not-admin");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Tidak bisa memeriksa akun.");
      setGate("not-admin");
    }
  }, []);

  useEffect(() => {
    if (!supabase) { setGate("unavailable"); return; }
    void supabase.auth.getSession().then(({ data }) => check(data.session));
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") window.setTimeout(() => void check(next), 0);
    });
    return () => data.subscription.unsubscribe();
  }, [check]);

  const selectTab = (next: Tab) => {
    setTab(next);
    const url = new URL(location.href);
    url.searchParams.set("tab", next);
    history.replaceState(null, "", url);
  };
  const signIn = async () => {
    setMessage("");
    const { error } = await supabase!.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${location.origin}/admin` } });
    if (error) setMessage(error.message);
  };
  const signOut = async () => { await supabase?.auth.signOut(); setGate("signed-out"); };

  if (gate !== "ready") return <main className="admin admin-gate">
    <section>
      <small>CEKI BALI / ADMIN</small>
      <h1>Masuk admin</h1>
      {gate === "loading" && <p>Memeriksa akun…</p>}
      {gate === "unavailable" && <p>Supabase belum dikonfigurasi untuk aplikasi ini.</p>}
      {gate === "signed-out" && <>
        <p>Masuk dengan akun Google admin.</p>
        <button type="button" onClick={() => void signIn()}>Masuk dengan Google</button>
      </>}
      {gate === "not-admin" && <>
        <p>Akun <strong>{session?.user.email ?? "ini"}</strong> bukan admin. Masuk dengan akun Google admin.</p>
        <div className="admin-row">
          <button type="button" onClick={() => void signIn()}>Ganti akun Google</button>
          <button type="button" className="secondary" onClick={() => void signOut()}>Keluar</button>
        </div>
      </>}
      {message && <p role="status" className="admin-error">{message}</p>}
      <a href="/">Kembali ke permainan</a>
    </section>
  </main>;

  return <main className="admin">
    <header className="admin-top">
      <div><small>CEKI BALI / ADMIN</small><span className="admin-user">{session?.user.email}</span></div>
      <button type="button" className="secondary" onClick={() => void signOut()}><SignOutIcon size={16} aria-hidden="true" />Keluar</button>
    </header>
    <nav className="admin-tabs" aria-label="Menu admin">
      {TABS.map(({ id, label, Icon }) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => selectTab(id)}>
        <Icon size={17} aria-hidden="true" />{label}
      </button>)}
    </nav>
    {tab === "dashboard" && <DashboardTab />}
    {tab === "users" && <UsersTab />}
    {tab === "settings" && <SettingsTab />}
    {tab === "master" && <MasterDataTab />}
    {tab === "seasons" && <SeasonsTab />}
  </main>;
}
