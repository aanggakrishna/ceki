import { useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { XIcon } from "@phosphor-icons/react";

export function PwaUpdatePrompt() {
  const [dismissed, setDismissed] = useState(false);
  const { needRefresh: [needRefresh], offlineReady: [offlineReady], updateServiceWorker } = useRegisterSW({
    immediate: true,
  });
  if (dismissed || (!needRefresh && !offlineReady)) return null;

  return (
    <aside className="pwa-update-prompt" role="status">
      <span>{needRefresh ? "Versi baru Ceki siap digunakan." : "Ceki siap dibuka saat offline."}</span>
      {needRefresh && <button type="button" onClick={() => void updateServiceWorker(true)}>Perbarui</button>}
      <button type="button" className="pwa-prompt-close" aria-label="Tutup" title="Tutup" data-tooltip="Tutup" onClick={() => setDismissed(true)}><XIcon size={18} aria-hidden="true" /></button>
    </aside>
  );
}
