import { CardView } from "./CardView";

export function SplashIntro({ exiting = false }: { exiting?: boolean }) {
  return (
    <div className={`pwa-launch-splash${exiting ? " is-exiting" : ""}`} aria-hidden="true">
      <div className="pwa-launch-fan">
        <CardView card={{ instanceId: "splash-kunci", cardId: "red_flower" }} className="pwa-launch-card pwa-launch-card-left" />
        <CardView card={{ instanceId: "splash-cina", cardId: "white_flower" }} className="pwa-launch-card pwa-launch-card-right" />
        <CardView card={{ instanceId: "splash-kobar", cardId: "old_thousand" }} className="pwa-launch-card pwa-launch-card-center" />
      </div>
    </div>
  );
}
