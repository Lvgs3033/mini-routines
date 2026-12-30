export type Schedule =
  | { kind: "daily"; time: string; timeZone: string }
  | { kind: "weekly"; days: number[]; time: string; timeZone: string }
  | { kind: "interval"; everyMinutes: number; timeZone: string };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Computes the first firing strictly after `after` for a routine schedule.
 * Used by the scheduler for every schedule kind.
 * @param {Schedule} schedule - Schedule from the routine's plan. `time` is "HH:MM"; weekly `days` are 0 (Sun) to 6 (Sat).
 * @param {Date} after - Instant to search from (usually now, or the previous firing).
 * @returns {Date} The next firing instant.
 * @throws {Error} When the schedule is malformed (bad time, empty days, non-positive interval).
 */
export function nextRun(schedule: Schedule, after: Date): Date {
  if (schedule.kind === "interval") {
    if (!(schedule.everyMinutes > 0)) throw new Error("everyMinutes must be positive");
    return new Date(after.getTime() + schedule.everyMinutes * 60_000);
  }

  const [hh, mm] = parseTime(schedule.time);
  const allowedDays = schedule.kind === "weekly" ? schedule.days : [0, 1, 2, 3, 4, 5, 6];
  if (allowedDays.length === 0) throw new Error("weekly schedule needs at least one day");

  // Walk calendar days in the routine's zone, not UTC days (SPEC §3).
  const today = wallClock(after.getTime(), schedule.timeZone);
  for (let offset = 0; offset <= 8; offset++) {
    const day = new Date(Date.UTC(today.y, today.mo - 1, today.d + offset));
    if (!allowedDays.includes(day.getUTCDay())) continue;
    const candidate = zonedToUtc(day.getTime() + (hh * 60 + mm) * 60_000, schedule.timeZone);
    if (candidate > after) return candidate;
  }
  throw new Error("no firing found within a week");
}

/** Wall-clock fields of an instant in an IANA zone. Throws RangeError on an unknown zone. */
function wallClock(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(ms);
  const n = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { y: n("year"), mo: n("month"), d: n("day"), h: n("hour"), mi: n("minute"), s: n("second") };
}

/** Zone offset (local minus UTC) in ms at an instant. */
function offsetMs(ms: number, timeZone: string): number {
  const w = wallClock(ms, timeZone);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000;
}

/**
 * Converts a wall-clock time (encoded as if it were UTC) to the real instant.
 * A time repeated by the autumn change fires once, at the first occurrence.
 * A time skipped by the spring change fires after the gap.
 */
function zonedToUtc(wall: number, timeZone: string): Date {
  const before = offsetMs(wall - DAY_MS, timeZone);
  const later = offsetMs(wall + DAY_MS, timeZone);
  const exact = [wall - before, wall - later].filter((t) => t + offsetMs(t, timeZone) === wall);
  return new Date(exact.length ? Math.min(...exact) : wall - before);
}

/**
 * Parses "HH:MM" into hour and minute numbers.
 * @param {string} time - 24-hour clock time, e.g. "09:00".
 * @returns {[number, number]} Hour and minute.
 * @throws {Error} When the string is not a valid time.
 */
function parseTime(time: string): [number, number] {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`bad time: ${time}`);
  return [Number(m[1]), Number(m[2])];
}
