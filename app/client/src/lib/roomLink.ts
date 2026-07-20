/** Query param for deep-link join, e.g. ?room=ABCD */
export const ROOM_QUERY = "room";

export function getRoomCodeFromUrl(
  search = typeof window !== "undefined" ? window.location.search : ""
): string | null {
  try {
    const code = new URLSearchParams(search).get(ROOM_QUERY);
    if (!code) return null;
    const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    return clean.length >= 4 ? clean : null;
  } catch {
    return null;
  }
}

/** Absolute share URL for a room (works with ngrok / Render / localhost). */
export function buildRoomShareUrl(code: string): string {
  const origin = window.location.origin;
  const path = window.location.pathname || "/";
  const url = new URL(path, origin);
  url.searchParams.set(ROOM_QUERY, code.toUpperCase());
  return url.toString();
}

/** Put ?room=CODE in the address bar without reload. */
export function setRoomInUrl(code: string | null): void {
  const url = new URL(window.location.href);
  if (code) {
    url.searchParams.set(ROOM_QUERY, code.toUpperCase());
  } else {
    url.searchParams.delete(ROOM_QUERY);
  }
  window.history.replaceState({}, "", url.toString());
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallback below */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export async function shareRoomLink(code: string, roomName?: string): Promise<"shared" | "copied" | "failed"> {
  const url = buildRoomShareUrl(code);
  const title = roomName ? `Ceki: ${roomName}` : "Main Ceki bareng";
  const text = `Join room Ceki ${code}`;
  try {
    if (navigator.share) {
      await navigator.share({ title, text, url });
      return "shared";
    }
  } catch (e) {
    // user cancelled share — still try copy if AbortError? treat cancel as ok share attempt
    if (e instanceof DOMException && e.name === "AbortError") {
      return "shared";
    }
  }
  const ok = await copyText(url);
  return ok ? "copied" : "failed";
}
