import { useEffect, useState, type FormEvent } from "react";
import { CARD_DEFS, cardImagePath } from "@ceki/shared";
import "./admin.css";

interface Dashboard {
  names: Record<string, string>;
  revision: number;
  totals: Record<string, number>;
}

export default function Admin() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [draft, setDraft] = useState<Record<string,string>>({});
  const [cards, setCards] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function request(path: string, method = "GET", body?: unknown) {
    const res = await fetch("/api/admin/" + path, {
      method, headers: { "X-Ceki-Admin": "1", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === 401) {
      setData(null);
      throw Error(path === "login" ? "Nama atau kata sandi salah." : "Silakan masuk.");
    }
    if (res.status === 429) throw Error("Terlalu banyak percobaan. Coba lagi dalam satu menit.");
    if (res.status === 409) throw Error("Nama di server sudah berubah. Muat ulang sebelum menyimpan.");
    if (!res.ok) throw Error("Permintaan gagal. Periksa data dan koneksi.");
    return res.status === 204 ? null : res.json();
  }

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try { await task(); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Gagal terhubung."); }
    finally { setBusy(false); }
  }

  async function load() {
    const result: Dashboard = await request("dashboard");
    setData(result);
    setDraft(result.names);
  }
  useEffect(() => { void run(load); }, []);

  function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      await request("login", "POST", fields);
      await load();
    });
  }

  if (!data) return <main className="admin login">
    <form onSubmit={login}>
      <small>CEKI BALI</small><h1>Masuk admin</h1>
      <label>Nama pengguna<input name="username" autoComplete="username" required /></label>
      <label>Kata sandi<input name="password" type="password" autoComplete="current-password" required /></label>
      <button disabled={busy}>Masuk</button>
      <p role="status">{message}</p>
      <a href="/">Kembali ke permainan</a>
    </form>
  </main>;

  const t = data.totals;
  const metrics = {
    "Pertandingan dimulai": t.online + t.offline,
    "Pemain unik": t.unique,
    "Meja online dibuat": t.rooms,
    "Main online": t.online,
    "Lawan bot": t.offline,
    "Ronde online selesai": t.finished,
    "Meja sedang bermain": t.active,
  };
  const changed = CARD_DEFS.filter(c => draft[c.id].trim() !== data.names[c.id]).length;
  function save(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      const result = await request("cards", "PUT", { names: draft, revision: data?.revision });
      setData(old => old && { ...old, ...result });
      setDraft(result.names);
      setMessage("Nama kartu tersimpan untuk semua pemain.");
    });
  }

  return <main className="admin">
    <header><small>CEKI BALI / ADMIN</small>
      <button className="secondary" disabled={busy} onClick={() => void run(async () => {
        await request("logout", "POST"); setData(null); setDraft({}); setCards(false);
      })}>Keluar</button>
    </header>
    <nav>{["Dashboard","Master kartu"].map((label,i) =>
      <button key={label} disabled={busy} aria-pressed={cards === Boolean(i)}
        onClick={() => { setCards(Boolean(i)); setMessage(""); }}>{label}</button>)}</nav>
    {!cards ? <>
      <header><h1>Aktivitas meja</h1>
        <button className="secondary" disabled={busy} onClick={() => void run(async () => {
          const result = await request("dashboard");
          setData({ ...data, totals: result.totals });
        })}>Perbarui</button>
      </header>
      <p role="status">{message}</p>
      <dl>{Object.entries(metrics).map(([label,n]) =>
        <div key={label}><dt>{label}</dt><dd>{n.toLocaleString("id-ID")}</dd></div>)}</dl>
      <p>Sejak pencatatan dimulai. Pemain unik dihitung dari ID browser yang bermain. Ronde bot tercatat jika perangkat terhubung saat mulai.</p>
    </> : <form onSubmit={save}>
      <h1>Nama kartu Bali</h1>
      <p>Ubah beberapa nama, lalu simpan seluruh perubahan sekaligus.</p>
      <div className="admin-list">{CARD_DEFS.map(c =>
        <label key={c.id}>
          <img src={cardImagePath(c.id)} alt="" width="32" height="69" />
          <span>{c.names.international.primary}
            <input required maxLength={32} pattern=".*\S.*" value={draft[c.id]} disabled={busy}
              onChange={e => { setDraft({ ...draft, [c.id]: e.target.value }); setMessage(""); }} />
          </span>
        </label>)}</div>
      <footer><span role="status">{message || changed + " perubahan"}</span>
        <button disabled={busy || !changed}>Simpan semua</button></footer>
    </form>}
  </main>;
}
