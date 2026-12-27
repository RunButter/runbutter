/**
 * How an amount is written, everywhere. No imports, so any file can use it.
 *
 * A number is meaningless without its currency, and for a long time every table
 * here printed `$` in front of whatever was stored. Pass the record's own
 * currency; without one, the amount is in the workspace's reporting currency,
 * which `getWorkspace` sets once it knows it.
 */
let base = 'USD';
export function setBaseCurrency(c?: string | null) {
  if (c && /^[A-Z]{3}$/.test(c)) base = c;
}
export const baseCurrency = () => base;

/** Offered in pickers. Everything the ECB publishes a rate for, common ones first. */
export const CURRENCIES = [
  'USD', 'EUR', 'GBP', 'PLN', 'CHF', 'CZK', 'SEK', 'NOK', 'DKK', 'HUF', 'RON', 'CAD', 'AUD', 'NZD', 'JPY',
  'CNY', 'HKD', 'SGD', 'KRW', 'INR', 'IDR', 'MYR', 'PHP', 'THB', 'BRL', 'MXN', 'TRY', 'ILS', 'ZAR', 'ISK',
];

const cache = new Map<string, Intl.NumberFormat>();
function formatter(cur: string, digits: number, compact: boolean): Intl.NumberFormat | null {
  const key = `${cur}|${digits}|${compact}`;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const f = new Intl.NumberFormat(undefined, {
      style: 'currency', currency: cur, currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: compact ? 0 : digits, maximumFractionDigits: compact ? 1 : digits,
      ...(compact ? { notation: 'compact' as const } : {}),
    });
    cache.set(key, f);
    return f;
  } catch {
    return null; // not an ISO code Intl accepts
  }
}

/**
 * `money(1200)` is "$1,200" in a dollar workspace; `money(1200.5, 'PLN')` is
 * "zł1,200.50". Cents show when there are any. `whole` is for totals and tiles,
 * `compact` for chart axes.
 */
export function money(n: unknown, currency?: string | null, opts: { whole?: boolean; compact?: boolean } = {}): string {
  const v = Number(n);
  if (n === null || n === undefined || n === '' || !Number.isFinite(v)) return '—';
  const cur = (currency || base).toUpperCase();
  const digits = opts.whole || Number.isInteger(v) ? 0 : 2;
  const f = formatter(cur, digits, !!opts.compact);
  return f ? f.format(v) : `${v.toLocaleString(undefined, { maximumFractionDigits: digits })} ${cur}`;
}

/** Totals of rows that may be in several currencies: one figure per currency, never a mixed sum. */
export function sumByCurrency(rows: { amount: number; currency?: string | null }[]): string {
  const by = new Map<string, number>();
  for (const r of rows) {
    const c = (r.currency || base).toUpperCase();
    by.set(c, (by.get(c) || 0) + (Number(r.amount) || 0));
  }
  if (by.size === 0) return money(0);
  return [...by].map(([c, v]) => money(Math.round(v * 100) / 100, c)).join(' + ');
}
