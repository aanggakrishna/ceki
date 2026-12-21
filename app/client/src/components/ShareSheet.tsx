import { useEffect, useState } from "react";
import { CopyIcon, DownloadSimpleIcon, ShareNetworkIcon, XIcon } from "@phosphor-icons/react";
import { buildStatusImage, downloadFile, nativeShare, socialShareLinks, type ShareStatus } from "../lib/share";
import { copyText } from "../lib/roomLink";

/** Share a status card (image + text + link) to social media. */
export function ShareSheet({ title, status, onClose, onClaimSharePoints }: {
  title: string;
  status: ShareStatus;
  onClose: () => void;
  onClaimSharePoints?: (gameId: string) => Promise<{ claimed: boolean; pointsAwarded: number; dailyClaims: number; dailyLimit: number; reason?: string }>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [notice, setNotice] = useState("");
  const [building, setBuilding] = useState(true);

  useEffect(() => {
    let alive = true;
    let objectUrl = "";
    void buildStatusImage(status).then((image) => {
      if (!alive) return;
      setBuilding(false);
      if (!image) return;
      objectUrl = URL.createObjectURL(image);
      setFile(image);
      setPreview(objectUrl);
    });
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [status]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const share = async () => {
    const outcome = await nativeShare({ title: "Ceki Bali", text: status.text, url: status.url, file });
    if (outcome === "unsupported") setNotice("Browser ini tidak punya menu bagikan. Pilih aplikasi di bawah, atau unduh gambarnya.");
    else if (outcome === "shared") {
      setNotice("Status dibagikan.");
      await claimSharePoints();
    }
  };
  const copy = async () => setNotice(await copyText(`${status.text} ${status.url}`) ? "Teks dan link disalin." : "Tidak bisa menyalin di browser ini.");
  const claimSharePoints = async () => {
    if (!status.game || !onClaimSharePoints) return;
    try {
      const result = await onClaimSharePoints(status.game.gameId);
      if (result.claimed) setNotice(`+${result.pointsAwarded} Koin · ${result.dailyClaims}/${result.dailyLimit} bonus hari ini`);
      else if (result.reason === "daily_limit") setNotice(`Batas bonus berbagi hari ini sudah tercapai (${result.dailyLimit}/${result.dailyLimit}).`);
      else if (result.reason === "already_claimed") setNotice("Bonus pertandingan ini sudah kamu klaim.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Bonus Koin belum bisa diklaim.");
    }
  };

  return <div className="community-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="community-player-modal rd-share-sheet" role="dialog" aria-modal="true" aria-labelledby="share-sheet-title">
      <button className="community-modal-close" type="button" onClick={onClose} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button>
      <span className="home-eyebrow">BAGIKAN KE MEDSOS</span>
      <h2 id="share-sheet-title">{title}</h2>
      <div className="rd-share-preview">
        {preview ? <img src={preview} alt={`Gambar status: ${status.headline}`} /> : <span>{building ? "Menyiapkan gambar…" : "Gambar tidak dapat dibuat di browser ini."}</span>}
      </div>
      <button type="button" className="rd-btn rd-btn-primary rd-btn-block" disabled={building} onClick={() => void share()}>
        <ShareNetworkIcon size={18} aria-hidden="true" />Bagikan gambar &amp; link
      </button>
      <div className="rd-share-apps">
        {socialShareLinks(status.text, status.url).map((link) => (
          <a key={link.id} className={`rd-share-app is-${link.id}`} href={link.href} target="_blank" rel="noopener noreferrer"
            onClick={() => { void claimSharePoints(); }}>{link.label}</a>
        ))}
      </div>
      <div className="rd-share-row">
        <button type="button" className="rd-btn rd-btn-outline" disabled={!file} onClick={() => file && downloadFile(file)}><DownloadSimpleIcon size={18} aria-hidden="true" />Unduh gambar</button>
        <button type="button" className="rd-btn rd-btn-outline" onClick={() => void copy()}><CopyIcon size={18} aria-hidden="true" />Salin teks</button>
      </div>
      <p className="rd-hint rd-center">Instagram dan TikTok tidak menerima link langsung: unduh gambarnya, lalu unggah sebagai story atau status.</p>
      {notice && <p className="rd-notice" role="status">{notice}</p>}
    </section>
  </div>;
}
