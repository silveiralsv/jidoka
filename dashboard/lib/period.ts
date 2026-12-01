// The period: the last `days` local calendar days, today included, up to `now`.
export function period(days: number, now: Date) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  return { start, end: now, has: (d: Date | null | undefined) => !!d && d >= start && d <= now };
}

const pad = (n: number) => String(n).padStart(2, "0");
// Local "YYYY-MM-DD".
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// One local day key per day of the period, oldest first.
export function periodDays(days: number, now: Date): string[] {
  const { start } = period(days, now);
  return Array.from({ length: days }, (_, i) => dayKey(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)));
}
