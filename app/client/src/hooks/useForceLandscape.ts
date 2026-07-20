import { useCallback, useEffect, useState } from "react";

function isCoarseMobile(): boolean {
  if (typeof window === "undefined") return false;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const narrow =
    Math.min(window.innerWidth, window.innerHeight) <= 900;
  const ua = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  return (coarse || ua) && narrow;
}

function isPortrait(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia("(orientation: portrait)").matches) return true;
  return window.innerHeight > window.innerWidth;
}

/**
 * On mobile, force landscape while `enabled` (e.g. during gameplay).
 * - Applies CSS class for visual 90° layout when device is portrait
 * - Tries Screen Orientation API lock when possible (needs user gesture / fullscreen)
 */
export function useForceLandscape(enabled: boolean) {
  const [mobile, setMobile] = useState(false);
  const [portrait, setPortrait] = useState(false);
  const [lockError, setLockError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setMobile(isCoarseMobile());
    setPortrait(isPortrait());
  }, []);

  useEffect(() => {
    refresh();
    const onChange = () => refresh();
    window.addEventListener("resize", onChange);
    window.addEventListener("orientationchange", onChange);
    const mql = window.matchMedia("(orientation: portrait)");
    mql.addEventListener?.("change", onChange);
    return () => {
      window.removeEventListener("resize", onChange);
      window.removeEventListener("orientationchange", onChange);
      mql.removeEventListener?.("change", onChange);
    };
  }, [refresh]);

  const active = enabled && mobile;
  const needsCssForce = active && portrait;

  useEffect(() => {
    const root = document.documentElement;
    if (active) {
      root.classList.add("force-landscape-mode");
    } else {
      root.classList.remove("force-landscape-mode");
    }
    if (needsCssForce) {
      root.classList.add("force-landscape-portrait");
    } else {
      root.classList.remove("force-landscape-portrait");
    }
    return () => {
      root.classList.remove("force-landscape-mode");
      root.classList.remove("force-landscape-portrait");
    };
  }, [active, needsCssForce]);

  const tryLockLandscape = useCallback(async () => {
    setLockError(null);
    try {
      // Fullscreen helps orientation.lock on many Android browsers
      const el = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void> | void;
      };
      if (!document.fullscreenElement) {
        if (el.requestFullscreen) await el.requestFullscreen();
        else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
      }
      const orient = screen.orientation as ScreenOrientation & {
        lock?: (orientation: string) => Promise<void>;
      };
      if (orient?.lock) {
        await orient.lock("landscape");
      } else {
        setLockError(
          "Browser tidak mendukung kunci orientasi — gunakan layout landscape otomatis."
        );
      }
    } catch {
      // iOS Safari usually rejects lock; CSS fallback still applies
      setLockError(
        "Tidak bisa mengunci orientasi (normal di iPhone). Layar diputar otomatis."
      );
    }
  }, []);

  useEffect(() => {
    if (!active) {
      // Unlock when leaving game
      try {
        if (document.fullscreenElement) {
          void document.exitFullscreen?.();
        }
        const orient = screen.orientation as ScreenOrientation & {
          unlock?: () => void;
        };
        orient?.unlock?.();
      } catch {
        /* ignore */
      }
    }
  }, [active]);

  return {
    /** Mobile-ish device */
    mobile,
    /** Currently portrait */
    portrait,
    /** Force-landscape is on */
    active,
    /** Using CSS rotate because device is still portrait */
    cssForced: needsCssForce,
    lockError,
    tryLockLandscape,
  };
}
