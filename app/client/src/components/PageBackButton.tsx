import { ArrowLeftIcon } from "@phosphor-icons/react";

export function PageBackButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="secondary page-back" onClick={onClick}><ArrowLeftIcon size={18} aria-hidden="true" /> Kembali ke Home</button>;
}
