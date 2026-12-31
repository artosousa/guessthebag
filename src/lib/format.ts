import type { Round } from './types';

const dateTime = new Intl.DateTimeFormat('en-CA', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const shortDate = new Intl.DateTimeFormat('en-CA', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

export const formatDateTime = (iso: string) => dateTime.format(new Date(iso));
export const formatShortDate = (iso: string) => shortDate.format(new Date(iso));

export function formatCountdown(ms: number): string {
  if (ms <= 0) return 'Guessing is closed';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m left`;
  if (h > 0) return `${h}h ${m}m left`;
  return `${m}m ${String(sec).padStart(2, '0')}s left`;
}

/** True while people may still reserve numbers. */
export function isAcceptingGuesses(round: Round, now = Date.now()): boolean {
  return round.status === 'open' && now < Date.parse(round.closes_at);
}

/** An ISO timestamp as a value for <input type="datetime-local">, in local time. */
export function toDateTimeLocal(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Value for <input type="datetime-local">: next Monday at 9:00 pm local time. */
export function nextMondayEvening(from = new Date()): string {
  const d = new Date(from);
  const daysAhead = ((1 - d.getDay() + 7) % 7) || 7;
  d.setDate(d.getDate() + daysAhead);
  d.setHours(21, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
// ---------- Time-zone aware helpers ----------

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sunday
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const partsFormatters = new Map<string, Intl.DateTimeFormat>();

/** The wall-clock date and time at instant `ms` in `timeZone`. */
function zonedParts(ms: number, timeZone: string): ZonedParts {
  let fmt = partsFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      weekday: 'short',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    partsFormatters.set(timeZone, fmt);
  }
  const p = Object.fromEntries(fmt.formatToParts(ms).map((x) => [x.type, x.value]));
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour),
    minute: Number(p.minute),
    second: Number(p.second),
    weekday: WEEKDAYS.indexOf(p.weekday),
  };
}

/** How far `timeZone` is ahead of UTC at instant `ms`, in milliseconds. */
function zoneOffset(ms: number, timeZone: string): number {
  const p = zonedParts(ms, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * The next instant when it is `weekday` at hour:minute in `timeZone`,
 * for example the next Monday at 9:00 a.m. in Toronto. Daylight saving safe.
 */
export function nextWeekdayAt(
  timeZone: string,
  weekday: number,
  hour: number,
  minute: number,
  now = Date.now(),
): number {
  const p = zonedParts(now, timeZone);
  let days = (weekday - p.weekday + 7) % 7;
  if (days === 0 && p.hour * 60 + p.minute >= hour * 60 + minute) days = 7;

  // The target wall-clock time, written as if it were UTC (Date.UTC rolls the month over).
  const wall = Date.UTC(p.year, p.month - 1, p.day + days, hour, minute);
  // Shift by the zone's offset; re-check once in case the target is across a DST change.
  let ms = wall - zoneOffset(wall, timeZone);
  const offsetThen = zoneOffset(ms, timeZone);
  if (wall - offsetThen !== ms) ms = wall - offsetThen;
  return ms;
}

/** Splits a duration into whole days, hours, minutes and seconds (never negative). */
export function splitDuration(ms: number): { days: number; hours: number; minutes: number; seconds: number } {
  const s = Math.max(0, Math.floor(ms / 1000));
  return {
    days: Math.floor(s / 86400),
    hours: Math.floor((s % 86400) / 3600),
    minutes: Math.floor((s % 3600) / 60),
    seconds: s % 60,
  };
}

/** e.g. "Monday, January 4 at 9:00 a.m. EST", in the given zone. */
export function formatInZone(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(ms);
}
