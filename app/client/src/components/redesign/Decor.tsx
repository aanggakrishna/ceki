import type { ReactNode } from "react";
import { ArrowLeftIcon } from "@phosphor-icons/react";

/** Gold frangipani (bunga jepun) used as the Ceki Bali logo mark. */
export function CekiFlower({ size = 28, className = "" }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} className={`rd-flower ${className}`} aria-hidden="true">
      <g fill="currentColor">
        {[0, 72, 144, 216, 288].map((angle) => (
          <path key={angle} transform={`rotate(${angle} 24 24)`} d="M24 24C17.5 20.5 14.8 11.2 20.6 5.2c2.4-2.5 6.3-2.1 7.9.9 2.8 5.3.6 12.9-4.5 17.9Z" />
        ))}
      </g>
      <circle cx="24" cy="24" r="3.4" fill="#0d3b24" />
      <circle cx="24" cy="24" r="1.6" fill="currentColor" />
    </svg>
  );
}

const leafPath = "M0 0C26-13 70-15 112 0C70 15 26 13 0 0Z";

function LeafFan({ angles, length = 1, className }: { angles: number[]; length?: number; className: string }) {
  return (
    <svg className={className} viewBox="0 0 240 240" aria-hidden="true">
      <g transform="translate(6 234)">
        {angles.map((angle, index) => (
          <g key={angle} transform={`rotate(${angle}) scale(${length * (index % 2 ? 1.18 : 1.45)} ${index % 2 ? 0.9 : 1.05})`}>
            <path d={leafPath} />
            <path d="M4 0H108" className="rd-leaf-vein" />
          </g>
        ))}
      </g>
    </svg>
  );
}

/** Fixed jungle backdrop shared by every non-game screen. */
export function RdBackdrop() {
  return (
    <div className="rd-backdrop" aria-hidden="true">
      <LeafFan className="rd-leaves rd-leaves-tl" angles={[-80, -62, -44, -26, -8]} />
      <LeafFan className="rd-leaves rd-leaves-tr" angles={[-78, -60, -42, -24, -6]} />
      <LeafFan className="rd-leaves rd-leaves-bl" angles={[-60, -42, -24, -6]} length={0.9} />
      <LeafFan className="rd-leaves rd-leaves-br" angles={[-62, -44, -26, -8]} length={0.9} />
    </div>
  );
}

function Meru({ x, base, tiers, scale = 1 }: { x: number; base: number; tiers: number; scale?: number }) {
  const parts: ReactNode[] = [];
  let y = base - 16 * scale;
  parts.push(<rect key="base" x={x - 15 * scale} y={y} width={30 * scale} height={16 * scale} />);
  parts.push(<rect key="pole" x={x - 1.6 * scale} y={base - (tiers * 15 + 34) * scale} width={3.2 * scale} height={(tiers * 15 + 20) * scale} />);
  for (let tier = 0; tier < tiers; tier++) {
    const width = (34 - tier * (20 / tiers)) * scale;
    const top = y - 9 * scale;
    parts.push(<polygon key={tier} points={`${x - width},${y - 2 * scale} ${x + width},${y - 2 * scale} ${x + width * 0.5},${top} ${x - width * 0.5},${top}`} />);
    y = top - 5 * scale;
  }
  parts.push(<circle key="top" cx={x} cy={y - 2 * scale} r={2.6 * scale} />);
  return <g>{parts}</g>;
}

function Palm({ x, base, height, flip = false }: { x: number; base: number; height: number; flip?: boolean }) {
  const dir = flip ? -1 : 1;
  const topX = x + dir * 10;
  const topY = base - height;
  return (
    <g>
      <path d={`M${x - 2} ${base}Q${x + dir * 4} ${base - height / 2} ${topX} ${topY}l2 1Q${x + dir * 7} ${base - height / 2} ${x + 2} ${base}Z`} />
      {[-150, -120, -80, -50, -20, 15].map((angle) => (
        <path key={angle} transform={`translate(${topX} ${topY}) rotate(${angle})`} d="M0 0C10-6 26-6 38 2C26-1 12 0 0 0Z" />
      ))}
    </g>
  );
}

/** Balinese temple and palm silhouettes behind hero content. */
export function TempleScene({ className = "" }: { className?: string }) {
  return (
    <svg className={`rd-temple-scene ${className}`} viewBox="0 0 360 210" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <g className="rd-scene-far">
        <Meru x={44} base={196} tiers={5} />
        <Meru x={318} base={196} tiers={4} scale={0.92} />
        <Palm x={14} base={200} height={150} />
        <Palm x={346} base={200} height={160} flip />
      </g>
      <path className="rd-scene-ground" d="M0 210V176c30-14 58-6 84 2s54 8 80-2 56-10 86 0 70 10 110-6V210Z" />
    </svg>
  );
}

export function RdHeader({ title, subtitle, onBack, icon, action, backLabel = "Kembali" }: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  icon?: ReactNode;
  action?: ReactNode;
  backLabel?: string;
}) {
  return (
    <header className="rd-header">
      <div className="rd-header-row">
        {onBack ? (
          <button type="button" className="rd-header-back" onClick={onBack} aria-label={backLabel} title={backLabel} data-tooltip={backLabel}>
            <ArrowLeftIcon size={22} aria-hidden="true" />
          </button>
        ) : icon ? <span className="rd-header-icon" aria-hidden="true">{icon}</span> : null}
        <h1>{title}</h1>
        {action && <div className="rd-header-action">{action}</div>}
      </div>
      {subtitle && <p className="rd-header-subtitle">{subtitle}</p>}
    </header>
  );
}
