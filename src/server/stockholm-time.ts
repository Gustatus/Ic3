/**
 * Admin types dates as Swedish wall-clock time. The server runs in UTC, so a
 * plain `new Date("2026-12-24T18:00")` there would be an hour or two off.
 */
const PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Stockholm",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Minutes Stockholm is ahead of UTC at that instant (60 in winter, 120 in summer). */
function offsetMs(at: Date): number {
  const p = Object.fromEntries(PARTS.formatToParts(at).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * "2026-12-24" or "2026-12-24T18:00" read as Stockholm time.
 * A bare date means the start of that day, or its last second with `endOfDay`.
 * Returns null for anything that is not a real date.
 */
export function parseStockholm(raw: string, endOfDay = false): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(raw.trim());
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const hasTime = m[4] !== undefined;
  const h = hasTime ? +m[4] : endOfDay ? 23 : 0;
  const mi = hasTime ? +m[5] : endOfDay ? 59 : 0;
  const s = hasTime ? +(m[6] ?? 0) : endOfDay ? 59 : 0;
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(wall);
  // Rejects 2026-02-31 and 25:00, which Date.UTC would silently roll over.
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) {
    return null;
  }
  // The offset depends on the date (summer time), so look it up at the
  // candidate instant, then once more in case that crossed a changeover.
  let at = new Date(wall - offsetMs(new Date(wall)));
  at = new Date(wall - offsetMs(at));
  return at;
}
