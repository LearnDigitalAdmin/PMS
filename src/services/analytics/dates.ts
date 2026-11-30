// Date helpers for analytics. All dates are 'YYYY-MM-DD' (or ISO) strings; everything is computed in UTC so tests are timezone-proof.
export const DAY_MS = 86_400_000;
export const toDay = (d: string): number => {
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, day || 1);
};
/** Whole days from a to b (positive when b is later). */
export const daysBetween = (a: string, b: string): number => Math.round((toDay(b) - toDay(a)) / DAY_MS);
/** 'YYYY-MM' of a date string. */
export const monthOf = (d: string): string => d.slice(0, 7);
/** Shift a 'YYYY-MM' by n months. */
export const addMonths = (ym: string, n: number): string => {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
export const monthsBetween = (fromYm: string, toYm: string): number => {
  const [a, b] = [fromYm, toYm].map((s) => { const [y, m] = s.split('-').map(Number); return y * 12 + m; });
  return b - a;
};
