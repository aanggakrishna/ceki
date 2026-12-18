/** Bali has no daylight saving time: Asia/Makassar is always UTC+8. */
const BALI_OFFSET_MS = 8 * 60 * 60 * 1000;

export type RankPeriod = "daily" | "monthly" | "quarterly";

/** Start (inclusive) and end (exclusive) of a ranking period, as real instants. */
export function periodBounds(period: RankPeriod, now = new Date()) {
  const bali = new Date(now.getTime() + BALI_OFFSET_MS);
  const year = bali.getUTCFullYear();
  const month = bali.getUTCMonth();
  const day = bali.getUTCDate();
  const startUtc = period === "daily" ? Date.UTC(year, month, day)
    : period === "monthly" ? Date.UTC(year, month, 1)
    : Date.UTC(year, month - (month % 3), 1);
  const endUtc = period === "daily" ? Date.UTC(year, month, day + 1)
    : period === "monthly" ? Date.UTC(year, month + 1, 1)
    : Date.UTC(year, month - (month % 3) + 3, 1);
  return { start: new Date(startUtc - BALI_OFFSET_MS), end: new Date(endUtc - BALI_OFFSET_MS) };
}

export function seasonBounds(now = new Date()) {
  return periodBounds("quarterly", now);
}

/** "1 Okt 2026" in Bali time. */
export function formatBaliDate(date: Date, withYear = true) {
  return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "Asia/Makassar" }).format(date);
}

/** Last calendar day of the period (the end bound is exclusive). */
export function lastDayOf(end: Date) {
  return new Date(end.getTime() - 1);
}

/** "Berakhir dalam 13 hari" / "Berakhir dalam 5 jam". */
export function timeLeftLabel(end: Date, now = new Date()) {
  const ms = Math.max(0, end.getTime() - now.getTime());
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return `${days} hari lagi`;
  const hours = Math.max(1, Math.ceil(ms / 3_600_000));
  return `${hours} jam lagi`;
}

/** "Musim Okt–Des 2026". */
export function seasonName(now = new Date()) {
  const { start, end } = seasonBounds(now);
  const fmt = (date: Date) => new Intl.DateTimeFormat("id-ID", { month: "short", timeZone: "Asia/Makassar" }).format(date);
  const year = new Intl.DateTimeFormat("id-ID", { year: "numeric", timeZone: "Asia/Makassar" }).format(start);
  return `Musim ${fmt(start)}–${fmt(lastDayOf(end))} ${year}`;
}
