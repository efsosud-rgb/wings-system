// The reporting week. Weeks are named by the Friday they end on: "sexta 04/12" covers
// Saturday 28/11 00:00 (São Paulo) up to Friday 04/12 24:00 (São Paulo). The bounds are Unix
// milliseconds so every comparison is an instant, never a string or a local-time guess.
const DAY_MS = 24 * 60 * 60 * 1000;

export interface Period {
  /** First instant inside the week. */
  start: number;
  /** First instant outside the week. */
  end: number;
  /** YYYY-MM-DD of the Saturday the week starts on. */
  startDate: string;
  /** YYYY-MM-DD of the Friday the week ends on. */
  endDate: string;
  /** "dd/mm a dd/mm". */
  label: string;
}

export function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The calendar day in São Paulo of an instant ("today" for the CLI). UTC-3 all year since 2019,
 * the same offset the week bounds use; `toISOString()` would already be Saturday at 21:00 Friday.
 */
export function localDate(instant: number | Date = Date.now()): string {
  const ms = instant instanceof Date ? instant.getTime() : instant;
  return new Date(ms - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** The Friday that ends the week `date` belongs to (the window is Saturday to Friday). */
export function weekContaining(date: string): string {
  const parsed = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date) {
    throw new Error(`data inválida (use AAAA-MM-DD): ${date}`);
  }
  const weekday = new Date(parsed).getUTCDay();
  // From Saturday the next Friday is 6 days ahead; the weekday distance wraps 1–6 days.
  return weekday === 5 ? date : shiftDate(date, (5 - weekday + 7) % 7);
}

export function weekPeriod(friday: string): Period {
  if (new Date(Date.parse(`${friday}T00:00:00Z`)).getUTCDay() !== 5) {
    throw new Error(`${friday} não é uma sexta-feira (use a data de uma sexta)`);
  }
  const startDate = shiftDate(friday, -6);
  const endDate = shiftDate(friday, 1);
  return {
    start: Date.parse(`${startDate}T00:00:00-03:00`),
    end: Date.parse(`${endDate}T00:00:00-03:00`),
    startDate,
    endDate,
    label: `${startDate.slice(8, 10)}/${startDate.slice(5, 7)} a ${friday.slice(8, 10)}/${friday.slice(5, 7)}`,
  };
}

export function isInPeriod(instant: number | null | undefined, period: Period): boolean {
  return instant != null && instant >= period.start && instant < period.end;
}

/** Hours and minutes ("3 h 46 min"); a duration of two days or more reads in days. */
export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / (60 * 1000));
  if (minutes >= 2 * 24 * 60) {
    const days = Math.floor(minutes / (24 * 60));
    return `${days} dias ${Math.floor((minutes % (24 * 60)) / 60)} h`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** Mean of the values, or null when there is nothing to average (the report shows "—"). */
export function meanOf(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  if (upper === undefined) return null;
  if (sorted.length % 2 === 1) return upper;
  return (sorted[middle - 1] ?? upper) / 2 + upper / 2;
}
